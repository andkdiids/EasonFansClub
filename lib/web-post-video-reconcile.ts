import { lockPostReviewMembership, recordPostReviewTransition, isPostReviewAggregationActive } from '@/lib/post-review-aggregate'
import {lockComposerOwner} from './post-composer-lifecycle'
import {settleSubmittedDraft} from './post-draft-lifecycle-v2'
import {reconcileComposerMediaPositions} from './composer-media-order'
import {prisma} from '@/lib/prisma'
import {createPostModerationHistory} from '@/lib/admin-audit'
import {resolvePostExpiry} from '@/lib/post-lifecycle'
import {syncPostTopics} from '@/lib/post-topics'
import {buildReviewCenterUrl} from '@/lib/review-center'
import {getActiveWebPostVideoPolicy} from './web-post-video-runtime'
import {VideoPolicyError} from './web-post-video-policy'
import {writeReadySubmittedVideoCovers} from './web-post-video-submission'
import {parseRequestedWebPostVideoIds} from './web-post-video-references'
import {planMediaReadyPost, resolveSubmittedVideos} from './web-post-video-submission-state'

const recheckMs = 15_000

/** Ready renditions need not wait out the last polling delay. A missed signal is
 * harmless: the existing indexed scan remains the durable fallback. */
export async function expediteReadyWebVideoSubmission(assetId: string, now = new Date()) {
  const ready = await prisma.webPostVideoAsset.findUnique({where: {id: assetId},
    select: {state: true, consumedByPostId: true}})
  if (ready?.state !== 'READY' || !ready.consumedByPostId) return false
  const {count} = await prisma.webPostVideoSubmission.updateMany({
    where: {postId: ready.consumedByPostId, state: 'PROCESSING', nextCheckAt: {gt: now}},
    data: {nextCheckAt: now},
  })
  return count === 1
}

/** One due job per wake. The Post and notification/outbox effects commit with the state transition. */
export async function reconcileOneWebVideoSubmission(now = new Date()) {
  const due = {state: 'PROCESSING', nextCheckAt: {lte: now}}
  const job = await prisma.webPostVideoSubmission.findFirst({
    where: due, orderBy: [{nextCheckAt: 'asc'}, {postId: 'asc'}],
    select: {postId: true, Post: {select: {authorId: true, visibility: true}}},
  })
  if (!job) return 'idle'
  const policy = await getActiveWebPostVideoPolicy({userId: job.Post.authorId, privatePost: job.Post.visibility === 'PRIVATE'})
  const draftBound = Boolean(await prisma.postDraftLifecycle.findUnique({where:{postId:job.postId},select:{id:true}}))
  return prisma.$transaction(async (tx) => {
    if (draftBound) await lockComposerOwner(tx,job.Post.authorId)
    const claim = await tx.webPostVideoSubmission.updateMany({
      where: {postId: job.postId, ...due},
      data: {nextCheckAt: new Date(now.getTime() + recheckMs)},
    })
    if (claim.count !== 1) return 'raced'
    const intent = await tx.webPostVideoSubmission.findUniqueOrThrow({
      where: {postId: job.postId},
      include: {Post: {select: {id: true, authorId: true, visibility: true, title: true, status: true,
        publicationStatus: true, moderationStatus: true, isDeleted: true, publishedAt: true,
        scheduledPublishAt: true, expiryType: true}}},
    })
    const post = intent.Post
    const reviewBefore = await lockPostReviewMembership(tx, post.id)
    const finish = async (state: 'READY' | 'FAILED' | 'CANCELLED') => {
      await tx.webPostVideoSubmission.update({where: {postId: post.id}, data: {state}})
      if (draftBound) {
        if (state === 'FAILED') {
          // Only reusable, uncommitted healthy assets are returned to their owner.
          // If any rendition already has a formal media reference, fail closed.
          const ready = await tx.webPostVideoAsset.findMany({where:{ownerId:post.authorId,consumedByPostId:post.id,state:'READY'},select:{id:true}})
          if (ready.length && !await tx.postMedia.count({where:{url:{in:ready.map(a=>'/api/media/post-video/'+a.id+'/cover')},Post:{isDeleted:false}}})) {
            await tx.webPostVideoAsset.updateMany({where:{ownerId:post.authorId,consumedByPostId:post.id,state:'READY',
              id:{in:ready.map(a=>a.id)}},data:{consumedByPostId:null,expiresAt:new Date(now.getTime()+7*24*60*60_000)}})
          }
        }
        await settleSubmittedDraft(tx, post.authorId, post.id, state === 'READY')
      }
      await recordPostReviewTransition(tx, post.id, reviewBefore)
    }
    if (post.isDeleted || post.status !== 'DRAFT' || post.publicationStatus !== 'WAITING_REVIEW' || post.publishedAt) {
      await finish('CANCELLED')
      return 'cancelled'
    }
    if (post.authorId !== job.Post.authorId || post.visibility !== job.Post.visibility) return 'waiting'
    const fail = async () => {
      await finish('FAILED')
      await tx.notification.createMany({data: [{recipientId: post.authorId, type: 'SYSTEM',
        key: 'post-video-failed:' + post.id, link: '/posts/' + post.id,
        title: '视频处理失败', content: '你发布的帖子视频处理失败，请重新处理或更换视频。'}],
      skipDuplicates: true})
      return 'failed' as const
    }
    let ids: string[]
    try { ids = parseRequestedWebPostVideoIds(intent.assetIds) } catch { return fail() }
    // A final-attempt process crash still terminates: ordinary cleanup cannot reap claimed assets.
    await tx.webPostVideoAsset.updateMany({where: {id: {in: ids}, ownerId: post.authorId, consumedByPostId: post.id,
      state: 'PROCESSING', attempts: {gte: 4}, leaseUntil: {lte: now}},
    data: {state: 'CLEANUP', nextAttemptAt: now, leaseToken: null, leaseUntil: null, failureCode: 'PROCESSING_FAILED'}})
    const rows = await tx.webPostVideoAsset.findMany({
      where: {id: {in: ids}, ownerId: post.authorId, consumedByPostId: post.id}, select: {state: true},
    })
    const state = ids.length === 0 ? 'READY' : resolveSubmittedVideos(rows.map(row => row.state === 'READY' || row.state === 'QUEUED'
      || row.state === 'PROCESSING' ? row.state : 'FAILED'), ids.length)
    if (state === 'FAILED') return fail()
    if (state !== 'READY' || (ids.length > 0 && !policy?.enabled)) return 'waiting'

    let positions: readonly number[] | undefined
    if (intent.mediaOrder !== null) {
      await tx.$queryRaw`SELECT id FROM Post WHERE id = ${post.id} FOR UPDATE`
      const occupied = await tx.postMedia.findMany({where: {postId: post.id}, select: {sortOrder: true}})
      try { positions = reconcileComposerMediaPositions(intent.mediaOrder, occupied.map(row => row.sortOrder), ids.length) }
      catch { return fail() }
    }
    const maxMedia = positions ? null : await tx.postMedia.aggregate({where: {postId: post.id}, _max: {sortOrder: true}})
    try {
      if (ids.length && policy) await writeReadySubmittedVideoCovers(tx, {ownerId: post.authorId, postId: post.id, requested: ids,
        policy, positions, startingOrder: (maxMedia?._max.sortOrder ?? -1) + 1})
    } catch (error) {
      if (error instanceof VideoPolicyError) return fail()
      throw error
    }
    const plan = planMediaReadyPost(intent.requiresReview, post.scheduledPublishAt)
    const updated = await tx.post.updateMany({
      where: {id: post.id, authorId: post.authorId, visibility: post.visibility,
        status: 'DRAFT', publicationStatus: 'WAITING_REVIEW', moderationStatus: 'APPROVED', publishedAt: null, isDeleted: false},
      data: {status: plan.status, publicationStatus: plan.publicationStatus, moderationStatus: plan.moderationStatus,
        ...(plan.publishImmediately ? {...resolvePostExpiry(post.expiryType, now), publishedAt: now} : {})},
    })
    if (updated.count !== 1) throw new Error('web_video_post_changed_during_handoff')
    if (Array.isArray(intent.topicNames)) {
      await syncPostTopics(tx, post.id, intent.topicNames.filter((x): x is string => typeof x === 'string'), post.authorId)
    }
    await tx.postPublicationEvent.create({data: {postId: post.id,
      triggerType: intent.requiresReview ? 'POST_APPROVED' : 'POST_CREATED',
      status: plan.publishImmediately ? 'PENDING' : 'WAITING', availableAt: now}})
    await createPostModerationHistory(tx, {postId: post.id, actorId: post.authorId,
      action: 'SUBMITTED', status: plan.moderationStatus, titleSnapshot: post.title})
    if (intent.requiresReview && !await isPostReviewAggregationActive(tx)) {
      const reviewers = await tx.user.findMany({where: {status: 'ACTIVE', isDeleted: false, OR: [
        {role: 'SUPER_ADMIN'}, {role: 'ADMIN', AdminPermission: {some: {permissionKey: 'post_manage', enabled: true}}},
      ]}, select: {id: true}})
      if (reviewers.length) await tx.notification.createMany({data: reviewers.map(({id}) => ({recipientId: id,
        type: 'REVIEW' as const, title: '新帖子待审核', content: post.title,
        link: buildReviewCenterUrl('POST', post.id), key: 'post-review:' + post.id})), skipDuplicates: true})
    }
    await finish('READY')
    return 'advanced'
  }).catch(async (error: unknown) => {
    // A single broken job must not monopolize the indexed queue after transaction rollback.
    await prisma.webPostVideoSubmission.updateMany({where: {postId: job.postId, ...due},
      data: {nextCheckAt: new Date(now.getTime() + 60_000)}})
    throw error
  })
}
