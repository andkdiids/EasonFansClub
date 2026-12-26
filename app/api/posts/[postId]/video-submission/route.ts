import {NextResponse} from 'next/server'
import {hasAdminPermission} from '@/lib/admin-permissions'
import {prisma} from '@/lib/prisma'
import {rejectInvalidRequestOrigin, resolveRequestAuth, unauthenticatedResponse} from '@/lib/security'
import {getActiveWebPostVideoPolicy} from '@/lib/web-post-video-runtime'
import {parseRequestedWebPostVideoIds} from '@/lib/web-post-video-references'
import {VideoPolicyError} from '@/lib/web-post-video-policy'
import {lockComposerOwner} from '@/lib/post-composer-lifecycle'
import {assertWebPostVideoUploadCapacity} from '@/lib/web-post-video-repository'

type Params = {params: Promise<{postId: string}>}
const headers = {'Cache-Control': 'private, no-store'}
const denied = () => NextResponse.json({message: '帖子不存在'}, {status: 404, headers})
const conflict = () => NextResponse.json({message: '视频状态已变化，请刷新后再试。'}, {status: 409, headers})

export async function GET(request: Request, {params}: Params) {
  const {postId} = await params
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  if (!auth.user) return unauthenticatedResponse()
  const record = await prisma.webPostVideoSubmission.findUnique({where: {postId}, select: {
    state: true, assetIds: true, Post: {select: {authorId: true, isDeleted: true,
      moderationStatus: true, status: true, publicationStatus: true}},
  }})
  if (!record || record.Post.isDeleted || record.state === 'CANCELLED') return denied()
  const isOwner = auth.user.id === record.Post.authorId
  if (!isOwner && !await hasAdminPermission(auth.user, 'post_manage')) return denied()
  const ids = parseRequestedWebPostVideoIds(record.assetIds)
  const rows = await prisma.webPostVideoAsset.findMany({
    where: {id: {in: ids}, ownerId: record.Post.authorId, consumedByPostId: postId},
    select: {id: true, state: true, durationMs: true},
  })
  const byId = new Map(rows.map(row => [row.id, row]))
  return NextResponse.json({
    state: record.state, moderationStatus: record.Post.moderationStatus, publicationStatus: record.Post.publicationStatus,
    canManage: isOwner, assets: ids.map(id => {
      const row = byId.get(id)
      return {id, state: row?.state === 'READY' ? 'READY' : row?.state === 'QUEUED' || row?.state === 'PROCESSING'
        ? 'PROCESSING' : 'FAILED', durationMs: row?.durationMs ?? null}
    }),
  }, {headers})
}

export async function PATCH(request: Request, {params}: Params) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const {postId} = await params
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  if (!auth.user) return unauthenticatedResponse()
  const ownerId = auth.user.id
  const body = await request.json().catch(() => null)
  const action = body?.action
  if (action !== 'retry' && action !== 'replace' && action !== 'remove') return NextResponse.json({message: '无效操作'}, {status: 400, headers})
  let assetId: string
  let replacement: string | null = null
  try {
    assetId = parseRequestedWebPostVideoIds([body.assetId])[0]!
    if (action === 'replace') replacement = parseRequestedWebPostVideoIds([body.replacementId])[0]!
    if (!assetId || (action === 'replace' && !replacement)) throw new Error('missing video')
  } catch {
    return NextResponse.json({message: '视频附件无效'}, {status: 400, headers})
  }
  const post = await prisma.post.findFirst({where: {id: postId, authorId: ownerId, isDeleted: false},
    select: {visibility: true}})
  if (!post) return denied()
  const policy = action === 'remove' ? null : await getActiveWebPostVideoPolicy({userId: ownerId, privatePost: post.visibility === 'PRIVATE'})
  if (action !== 'remove' && !policy?.enabled) return conflict()
  const now = new Date()
  try {
    await prisma.$transaction(async (tx) => {
      // Reactivating a retained failed source consumes capacity again. Serialize
      // the retry with other uploads and with the draft-aware submission worker.
      await lockComposerOwner(tx, ownerId)
      const claim = await tx.webPostVideoSubmission.updateMany({where: {postId, state: 'FAILED',
        Post: {is: {authorId: ownerId, status: 'DRAFT', publicationStatus: 'WAITING_REVIEW', isDeleted: false, visibility: post.visibility}}},
      data: {state: 'PROCESSING', nextCheckAt: now}})
      if (claim.count !== 1) throw new VideoPolicyError('stale_submission')
      const intent = await tx.webPostVideoSubmission.findUniqueOrThrow({where: {postId}, select: {assetIds: true}})
      const ids = parseRequestedWebPostVideoIds(intent.assetIds)
      if (!ids.includes(assetId) || (replacement && ids.includes(replacement))) throw new VideoPolicyError('wrong_video')
      const failedSource = {id: assetId, ownerId, consumedByPostId: postId, state: {in: ['CLEANUP', 'CLEANED', 'READY']},
        OR: [{leaseUntil: null}, {leaseUntil: {lte: now}}]}
      if (action === 'retry' && policy?.enabled) {
        const retryable = {...failedSource, state: 'CLEANUP', failureCode: 'PROCESSING_FAILED', uploadId: {not: null}}
        const source = await tx.webPostVideoAsset.findFirst({where: retryable, select: {reservedBytes: true}})
        if (!source) throw new VideoPolicyError('unavailable_asset')
        await assertWebPostVideoUploadCapacity(tx, ownerId, source.reservedBytes, policy)
        const updated = await tx.webPostVideoAsset.updateMany({where: retryable, data: {
          state: 'QUEUED', nextAttemptAt: now, attempts: 0, leaseUntil: null, leaseToken: null, failureCode: null,
        }})
        if (updated.count !== 1) throw new VideoPolicyError('unavailable_asset')
        return
      }
      if (action === 'replace' && replacement && policy?.enabled) {
        if (ids.length > policy.maxCount) throw new VideoPolicyError('count_limit')
        const added = await tx.webPostVideoAsset.updateMany({where: {id: replacement, ownerId, consumedByPostId: null,
          expiresAt: {gt: now}, reservedBytes: {gt: 0, lte: policy.maxBytes}, state: {in: ['QUEUED', 'PROCESSING', 'READY']}},
        data: {consumedByPostId: postId}})
        if (added.count !== 1) throw new VideoPolicyError('unavailable_asset')
      }
      const removed = await tx.webPostVideoAsset.updateMany({where: failedSource, data: {
        consumedByPostId: null, expiresAt: now, nextAttemptAt: now,
      }})
      if (removed.count !== 1) throw new VideoPolicyError('video_not_retryable')
      await tx.webPostVideoSubmission.update({where: {postId},
        data: {assetIds: ids.flatMap(id => id === assetId ? replacement ? [replacement] : [] : [id])}})
    })
  } catch (error) {
    if (error instanceof VideoPolicyError && error.code === 'upload_quota') {
      return NextResponse.json({message: '还有视频正在上传或处理中，请稍后重试'}, {status: 429, headers})
    }
    if (error instanceof VideoPolicyError) return conflict()
    throw error
  }
  return NextResponse.json({state: 'PROCESSING'}, {headers})
}
