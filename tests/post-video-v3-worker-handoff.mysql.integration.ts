import './fixtures/next-request-test-bootstrap'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Readable} from 'node:stream'
import {promisify} from 'node:util'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {prisma} from '@/lib/prisma'
import {buildPublicPostWhere} from '@/lib/post-moderation'
import {runScheduledPostPublicationJob} from '@/lib/post-publication'
import {parseVideoPolicy} from '@/lib/web-post-video-policy'
import {expediteReadyWebVideoSubmission, reconcileOneWebVideoSubmission} from '@/lib/web-post-video-reconcile'
import {claimWebPostVideo, finishWebPostVideo} from '@/lib/web-post-video-repository'
import {processClaimedPostVideo} from '@/lib/web-post-video-worker'
import {saveHeldVideoPostText} from '@/lib/web-post-video-held-edit'
import {reserveSubmittedPostVideos} from '@/lib/web-post-video-submission'

const enabled = process.env.WEB_POST_VIDEO_HANDOFF_MYSQL_QA === '1'
function assertIsolated() {
  const url = new URL(process.env.DATABASE_URL || 'invalid')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '33393')
  assert.equal(url.pathname, '/ecfc_post_video_handoff_qa')
}
const ownerId = 'fixture-handoff-owner'
const reviewerId = 'fixture-handoff-reviewer'
const boardId = 'fixture-handoff-board'
const policy = parseVideoPolicy({enabled: true, maxDurationSeconds: 15, maxBytes: 100_000,
  maxCount: 3, maxPixels: 2_100_000, maxFrameRate: 30, maxConcurrentUploads: 4, maxReservedUploadBytes: 300_000})
const start = new Date('2026-12-13T10:00:00.000Z')
function after(ms: number) { return new Date(start.getTime() + ms) }

test('worker commits real video handoff, keeps invisible states hidden, and replays safely', {skip: !enabled}, async t => {
  assertIsolated()
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const {path: probe} = require('@ffprobe-installer/ffprobe') as {path: string}
  process.env.WEB_POST_VIDEO_PROCESSOR_READY = '1'
  process.env.WEB_POST_VIDEO_FFPROBE_PATH = probe
  const rows: string[] = []
  try {
    await prisma.user.createMany({data: [
      {id: ownerId, username: ownerId, usernameNormalized: ownerId, passwordHash: 'unused-fixture', nickname: '作者'},
      {id: reviewerId, username: reviewerId, usernameNormalized: reviewerId, passwordHash: 'unused-fixture', nickname: '审核员', role: 'SUPER_ADMIN'},
    ]})
    await prisma.board.create({data: {id: boardId, name: '异步视频测试', slug: boardId}})
    await prisma.siteSetting.create({data: {key: 'media.webPostVideo', label: '测试设置', valueType: 'JSON',
      group: 'media', value: JSON.stringify({enabled: true, maxDurationSeconds: 15, maxBytes: null, maxCount: null})}})
    async function fixture(name: string, requiresReview: boolean, scheduledPublishAt: Date | null = null) {
      const postId = 'fixture-handoff-post-' + name
      const assetId = randomUUID()
      const rendition = 'web-post-video/ready/' + assetId + '/' + randomUUID()
      rows.push(postId)
      await prisma.$transaction(async tx => {
        await tx.post.create({data: {id: postId, authorId: ownerId, boardId, title: name, content: '真实测试夹具',
          status: 'DRAFT', publicationStatus: 'WAITING_REVIEW', moderationStatus: 'APPROVED', publishedAt: null, scheduledPublishAt}})
        await tx.webPostVideoAsset.create({data: {id: assetId, requestId: assetId, ownerId, rawKey: 'web-post-video/raw/' + assetId,
          reservedBytes: 1024, partBytes: 1024, partCount: 1, state: 'QUEUED', expiresAt: after(3_600_000), nextAttemptAt: start}})
        await reserveSubmittedPostVideos(tx, {ownerId, postId, requested: [assetId], policy, requiresReview, topicNames: [], now: start})
      })
      const ready = () => prisma.webPostVideoAsset.update({where: {id: assetId}, data: {state: 'READY',
        durationMs: 4000, width: 640, height: 360, frameRate: 30, outputBytes: 1000,
        videoKey: rendition + '/video.mp4', coverKey: rendition + '/cover.webp'}})
      const getPost = () => prisma.post.findUniqueOrThrow({where: {id: postId}})
      const intent = () => prisma.webPostVideoSubmission.findUniqueOrThrow({where: {postId}})
      const publicCount = (when: Date) => prisma.post.count({where: {id: postId, ...buildPublicPostWhere(when)}})
      const media = () => prisma.postMedia.findMany({where: {postId}})
      const outbox = () => prisma.postPublicationEvent.findUnique({where: {postId}})
      const reviews = () => prisma.notification.findMany({where: {recipientId: reviewerId, type: 'REVIEW', key: 'post-review:' + postId}})
      const history = () => prisma.postModerationHistory.count({where: {postId, action: 'SUBMITTED'}})
      async function noPublicEffects(at: Date) {
        assert.equal(await publicCount(at), 0)
        assert.equal((await media()).length, 0)
        assert.equal(await outbox(), null)
        assert.equal((await reviews()).length, 0)
        assert.equal(await history(), 0)
      }
      return {postId, assetId, ready, getPost, intent, publicCount, media, outbox, reviews, history, noPublicEffects}
    }

    await t.test('still processing, one concurrent reviewer handoff, no public visibility until approval', async () => {
      const post = await fixture('review', true)
      assert.equal(await reconcileOneWebVideoSubmission(start), 'waiting')
      assert.equal((await post.intent()).nextCheckAt.getTime(), after(15_000).getTime())
      assert.equal((await post.intent()).state, 'PROCESSING')
      await post.noPublicEffects(start)
      await post.ready()
      assert.equal(await reconcileOneWebVideoSubmission(after(14_999)), 'idle')
      const claims = await Promise.all([reconcileOneWebVideoSubmission(after(15_000)), reconcileOneWebVideoSubmission(after(15_000))])
      assert.equal(claims.filter(result => result === 'advanced').length, 1)
      assert.equal(await reconcileOneWebVideoSubmission(after(75_000)), 'idle')
      assert.equal((await post.intent()).state, 'READY')
      assert.equal((await post.getPost()).moderationStatus, 'PENDING')
      assert.equal((await post.getPost()).publishedAt, null)
      assert.equal(await post.publicCount(after(75_000)), 0)
      assert.deepEqual((await post.media()).map(row => row.url), ['/api/media/post-video/' + post.assetId + '/cover'])
      assert.equal((await post.outbox())?.status, 'WAITING')
      assert.equal((await post.outbox())?.triggerType, 'POST_APPROVED')
      assert.equal((await post.reviews()).length, 1)
      assert.equal(await post.history(), 1)
    })

    await t.test('ordered handoff writes absolute positions exactly once under contention', async () => {
      const post = await fixture('mixed-order', true)
      const second = randomUUID()
      const image = '/qa-image.png'
      await prisma.$transaction(async tx => {
        await tx.postMedia.create({data:{postId:post.postId,type:'IMAGE',url:image,sortOrder:1}})
        await tx.webPostVideoAsset.create({data: {
          id:second,requestId:second,ownerId,rawKey:'web-post-video/raw/'+second,
          reservedBytes:1024,partBytes:1024,partCount:1,state:'PROCESSING',expiresAt:after(3_600_000),
          consumedByPostId:post.postId,nextAttemptAt:start,
        }})
        await tx.webPostVideoSubmission.update({where:{postId:post.postId},data:{
          assetIds:[post.assetId,second],mediaOrder:{version:1,kinds:'VIV'},
        }})
      })
      await prisma.webPostVideoAsset.update({where:{id:second},data:{
        state:'READY',durationMs:4000,width:640,height:360,frameRate:30,outputBytes:1000,
        videoKey:'web-post-video/ready/'+second+'/x/video.mp4',coverKey:'web-post-video/ready/'+second+'/x/cover.webp',
      }})
      assert.equal(await reconcileOneWebVideoSubmission(start), 'waiting')
      assert.equal((await post.media()).length,1)
      await post.ready()
      const results=await Promise.all([reconcileOneWebVideoSubmission(after(15_000)),reconcileOneWebVideoSubmission(after(15_000))])
      assert.equal(results.filter(status=>status==='advanced').length,1)
      const media=await prisma.postMedia.findMany({where:{postId:post.postId},orderBy:{sortOrder:'asc'}})
      assert.deepEqual(media.map(row=>[row.sortOrder,row.url]),[
        [0,'/api/media/post-video/'+post.assetId+'/cover'],[1,image],[2,'/api/media/post-video/'+second+'/cover'],
      ])
      assert.equal(await post.publicCount(after(16_000)),0)
      assert.equal(await reconcileOneWebVideoSubmission(after(30_000)), 'idle')
      assert.equal((await post.reviews()).length,1)
    })

    await t.test('scheduled ready posts preserve timing and do not publish or awaken outbox early', async () => {
      const schedule = after(1_800_000)
      for (const needsReview of [false, true]) {
        const post = await fixture(needsReview ? 'scheduled-review' : 'scheduled-approved', needsReview, schedule)
        await post.ready()
        assert.equal(await reconcileOneWebVideoSubmission(start), 'advanced')
        const persisted = await post.getPost()
        assert.equal(persisted.status, 'DRAFT')
        assert.equal(persisted.publicationStatus, 'SCHEDULED')
        assert.equal(persisted.scheduledPublishAt?.getTime(), schedule.getTime())
        assert.equal(persisted.publishedAt, null)
        assert.equal(persisted.moderationStatus, needsReview ? 'PENDING' : 'APPROVED')
        assert.equal((await post.outbox())?.status, 'WAITING')
        assert.equal((await post.reviews()).length, Number(needsReview))
        assert.equal(await post.publicCount(after(20_000)), 0)
      }
    })

    await t.test('terminal failed media remains hidden and only notifies its owner once', async () => {
      const post = await fixture('failed', true)
      await prisma.webPostVideoAsset.update({where: {id: post.assetId}, data: {
        state: 'PROCESSING', attempts: 4, leaseToken: 'crashed-last-worker', leaseUntil: after(-1),
      }})
      assert.equal(await reconcileOneWebVideoSubmission(start), 'failed')
      assert.equal((await post.intent()).state, 'FAILED')
      assert.equal(await reconcileOneWebVideoSubmission(after(75_000)), 'idle')
      assert.equal((await post.getPost()).publishedAt, null)
      await post.noPublicEffects(after(75_000))
      assert.equal(await prisma.notification.count({where: {recipientId: ownerId, key: 'post-video-failed:' + post.postId}}), 1)
    })

    await t.test('transaction failure rolls back every ready effect, then a later wake commits once', async () => {
      const post = await fixture('restart', false)
      await post.ready()
      // Deliberately occupy the unique outbox key so a later write fails after covers and Post updates.
      await prisma.postPublicationEvent.create({data: {postId: post.postId, triggerType: 'POST_CREATED', status: 'WAITING'}})
      await assert.rejects(reconcileOneWebVideoSubmission(start), {code: 'P2002'})
      assert.equal((await post.intent()).state, 'PROCESSING')
      assert.equal((await post.intent()).nextCheckAt.getTime(), after(60_000).getTime())
      assert.equal((await post.getPost()).publishedAt, null)
      assert.equal((await post.media()).length, 0)
      assert.equal(await post.history(), 0)
      assert.equal((await post.reviews()).length, 0)
      assert.equal(await post.publicCount(after(59_999)), 0)
      await prisma.postPublicationEvent.delete({where: {postId: post.postId}})
      assert.equal(await reconcileOneWebVideoSubmission(after(59_999)), 'idle')
      // Start a fresh process with no inherited worker module state or Prisma pool.
      const restartScript = [
        "const { reconcileOneWebVideoSubmission } = require('./lib/web-post-video-reconcile.ts')",
        "const { prisma } = require('./lib/prisma.ts')",
        "reconcileOneWebVideoSubmission(new Date(process.argv[1]))" +
          ".then(result => console.log('RESTART_RESULT=' + result))" +
          ".catch(error => { console.error(error); process.exitCode = 1 })" +
          ".finally(() => prisma.$disconnect())",
      ].join('\n')
      const child = await promisify(execFile)(process.execPath, ['--import', 'tsx', '-e', restartScript, after(60_000).toISOString()], {timeout: 30_000})
      assert.match(child.stdout, /^RESTART_RESULT=advanced$/m)
      assert.equal(await reconcileOneWebVideoSubmission(after(75_000)), 'idle')
      assert.equal((await post.intent()).state, 'READY')
      assert.equal(await post.publicCount(after(75_000)), 1)
      assert.equal((await post.media()).length, 1)
      assert.equal((await post.outbox())?.status, 'PENDING')
      assert.equal((await post.outbox())?.triggerType, 'POST_CREATED')
      assert.equal(await post.history(), 1)
    })

    await t.test('due scheduled video runs the publication job and grants its reward only once', async () => {
      const schedule = after(45_000)
      const post = await fixture('due-schedule', false, schedule)
      const rewardCount = () => prisma.pointLog.count({where: {userId: ownerId, sourceEventId: 'post:' + post.postId,
        growthTaskCode: 'PUBLISH_POST_ACTIVE', points: {gt: 0}}})
      const noticeCount = () => prisma.notification.count({where: {recipientId: ownerId, key: 'post-published:' + post.postId}})
      const activityCount = () => prisma.friendActivity.count({where: {actorId: ownerId, type: 'POST', targetUrl: '/posts/' + post.postId}})
      await runScheduledPostPublicationJob(schedule)
      await post.noPublicEffects(schedule)
      assert.equal(await rewardCount(), 0)
      await post.ready()
      assert.equal(await reconcileOneWebVideoSubmission(after(45_000)), 'advanced')
      assert.equal((await post.outbox())?.status, 'WAITING')
      assert.equal((await runScheduledPostPublicationJob(after(44_999))).postsPublished, 0)
      assert.equal(await post.publicCount(after(44_999)), 0)
      assert.equal(await rewardCount(), 0)
      assert.equal(await noticeCount(), 0)

      const result = await runScheduledPostPublicationJob(schedule)
      assert.equal(result.postsPublished, 1)
      assert.equal(result.eventsFailed, 0)
      assert.equal(await post.publicCount(schedule), 1)
      assert.equal((await post.getPost()).publishedAt?.getTime(), schedule.getTime())
      assert.equal((await post.outbox())?.status, 'COMPLETED')
      assert.equal((await post.media()).length, 1)
      assert.equal(await rewardCount(), 1)
      assert.equal(await noticeCount(), 1)
      assert.equal(await activityCount(), 1)
      assert.equal((await runScheduledPostPublicationJob(after(45_001))).postsPublished, 0)
      assert.equal((await post.outbox())?.attempts, 1)
      assert.equal(await rewardCount(), 1)
      assert.equal(await noticeCount(), 1)
      assert.equal(await activityCount(), 1)
    })

    await t.test('real worker trims video and writes cover before private review and exactly-once approval', async () => {
      const fixtureReviewer = await prisma.user.findUniqueOrThrow({where: {id: reviewerId}})
      await prisma.profile.create({data: {userId: fixtureReviewer.id, displayName: 'Video reviewer'}})
      process.env.MOBILE_ACCESS_TOKEN_SECRET = randomUUID() + randomUUID()
      const {getMobileUserById, issueMobileSession} = await import('@/lib/mobile-auth')
      const {PATCH} = await import('@/app/api/admin/posts/review/route')
      const reviewer = await getMobileUserById(reviewerId)
      assert.ok(reviewer)
      const {accessToken} = await issueMobileSession(reviewer)
      const post = await fixture('ordinary-approval', true)
      assert.equal(await reconcileOneWebVideoSubmission(start), 'waiting')
      assert.equal((await post.intent()).nextCheckAt.getTime(), after(15_000).getTime())
      assert.equal(await expediteReadyWebVideoSubmission(post.assetId, start), false)
      const revision = (await post.getPost()).updatedAt
      const edit = {postId: post.postId, ownerId, revision, title: '已编辑的视频标题', content: '已编辑的视频正文',
        summary: '已编辑的视频正文', richContent: null}
      assert.equal(await saveHeldVideoPostText({...edit, ownerId: reviewerId}), 'stale')
      assert.equal(await saveHeldVideoPostText({...edit, revision: after(1)}), 'stale')
      assert.equal(await saveHeldVideoPostText(edit), 'saved')
      assert.equal((await post.getPost()).title, edit.title)
      assert.equal((await post.intent()).state, 'PROCESSING')
      assert.deepEqual((await post.intent()).assetIds, [post.assetId])
      await post.noPublicEffects(new Date())
      const origin = 'http://127.0.0.1:3126'
      const approve = () => PATCH(new Request(origin + '/api/admin/posts/review', {
        method: 'PATCH', headers: {Origin: origin, Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/json'},
        body: JSON.stringify({postId: post.postId, status: 'APPROVED'}),
      }))

      // Exercise the real profile handler and its database/auth path, not a mocked snapshot.
      const fixtureOwner = await prisma.user.findUniqueOrThrow({where: {id: ownerId}})
      await prisma.profile.create({data: {userId: fixtureOwner.id, displayName: 'Video owner'}})
      const owner = await getMobileUserById(ownerId)
      assert.ok(owner)
      const ownerToken = (await issueMobileSession(owner)).accessToken
      const {GET: getProfileModule} = await import('@/app/api/users/[userId]/public-modules/route')
      const profileStatus = (token: string, ids = post.postId, userId = String(fixtureOwner.uid)) =>
        getProfileModule(new Request(origin + '/api/users/' + userId + '/public-modules?' +
          new URLSearchParams({module: 'video-status', ids}), {headers: {Authorization: 'Bearer ' + token}}),
        {params: Promise.resolve({userId})})
      const denied = await profileStatus(accessToken)
      assert.equal(denied.status, 404)
      assert.match(denied.headers.get('cache-control') ?? '', /private.*no-store/)
      assert.equal((await profileStatus(ownerToken, new Array(21).fill(post.postId).join(','))).status, 400)
      const first = await profileStatus(ownerToken, post.postId + ',unknown-post')
      assert.equal(first.status, 200, await first.clone().text())
      assert.match(first.headers.get('cache-control') ?? '', /private.*no-store/)
      assert.deepEqual((await first.json()).items, [{
        id: post.postId, publicationStatus: 'WAITING_REVIEW', publishedAt: null,
        videoProcessingStatus: 'PROCESSING', media: [], mediaCount: 0, hasLivePhoto: false,
      }])

      const {GET: getReviewCenter} = await import('@/app/api/admin/review/route')
      const reviewCenter = (token: string) => getReviewCenter(new Request(origin + '/api/admin/review?' +
        new URLSearchParams({type: 'post', status: 'pending', targetId: post.postId}),
        {headers: {Authorization: 'Bearer ' + token}}))
      assert.equal((await reviewCenter(ownerToken)).status, 403)
      const hidden = await reviewCenter(accessToken)
      assert.equal(hidden.status, 200, await hidden.clone().text())
      assert.ok(!(await hidden.json()).items.some((entry: {sourceId: string}) => entry.sourceId === post.postId))

      const {listAdminVideoReviewJobs} = await import('@/lib/web-post-video-admin-queue')
      const findJob = async (tab: Parameters<typeof listAdminVideoReviewJobs>[0]) =>
        (await listAdminVideoReviewJobs(tab, undefined, start)).items.find(entry=>entry.postId===post.postId)
      assert.equal((await findJob('active'))?.stage, '等待视频处理')
      assert.equal(await findJob('pending'), undefined)
      const ffmpeg = (await import('@ffmpeg-installer/ffmpeg')).default.path
      const dir = await mkdtemp(join(tmpdir(), 'ecfc-v3-worker-handoff-'))
      try {
        const source = join(dir, 'raw.mov')
        await promisify(execFile)(ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i',
          'testsrc2=duration=5:size=160x90:rate=25', '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', source],
        {timeout: 15_000})
        const raw = await readFile(source)
        assert.ok(raw.length > 0 && raw.length < policy.maxBytes)
        await prisma.webPostVideoAsset.update({where: {id: post.assetId}, data: {
          reservedBytes: raw.length, trimStartMs: 1000, trimEndMs: 5000,
        }})
        const claimed = await claimWebPostVideo(start)
        assert.equal(claimed?.id, post.assetId)
        assert.ok(claimed?.leaseUntil && claimed.leaseToken)
        assert.equal((await findJob('active'))?.stage, '视频处理中')
        const blocked = await approve()
        assert.equal(blocked.status, 409)
        assert.equal((await blocked.json()).code, 'VIDEO_SUBMISSION_HELD')
        await post.noPublicEffects(new Date())

        const objects = new Map<string, Buffer>()
        const stages: string[] = []
        const ok = await processClaimedPostVideo(
          {...claimed, leaseUntil: claimed.leaseUntil, leaseToken: claimed.leaseToken}, policy,
          {ffmpeg, ffprobe: probe, timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 60_000},
          {
            openSource: async (key, bytes) => {
              assert.equal(key, 'web-post-video/raw/' + post.assetId)
              assert.equal(bytes, raw.byteLength)
              return Readable.from([raw])
            },
            writePrivate: async (key, file, bytes) => {
              assert.ok(!objects.has(key))
              const data = await readFile(file)
              assert.equal(data.byteLength, bytes)
              objects.set(key, data)
            },
          },
          async (job, output) => {
            assert.equal(objects.get(output.videoKey)?.toString('ascii', 4, 8), 'ftyp')
            assert.equal(objects.get(output.coverKey)?.toString('ascii', 8, 12), 'WEBP')
            return finishWebPostVideo(job.id, job.leaseToken, output, start)
          }, () => start.getTime(), stage => {stages.push(stage)},
        )
        assert.equal(ok, true)
        assert.equal(objects.size, 2)
        assert.equal(stages.filter(stage => stage === 'encode').length, 1)
        assert.equal(stages.at(-1), 'commit')
        const persisted = await prisma.webPostVideoAsset.findUniqueOrThrow({where: {id: post.assetId}})
        assert.equal(persisted.state, 'READY')
        assert.equal(persisted.durationMs, 4000)
        assert.equal(persisted.width, 160)
        assert.equal(persisted.height, 90)
      } finally {
        await rm(dir, {recursive: true, force: true})
      }
      assert.equal(await reconcileOneWebVideoSubmission(start), 'idle')
      assert.equal(await expediteReadyWebVideoSubmission(post.assetId, start), true)
      assert.equal(await expediteReadyWebVideoSubmission(post.assetId, start), false)
      assert.equal(await reconcileOneWebVideoSubmission(start), 'advanced')
      assert.equal(await expediteReadyWebVideoSubmission(post.assetId, start), false)
      assert.equal(await post.publicCount(new Date()), 0)

      const pending = await profileStatus(ownerToken)
      assert.equal(pending.status, 200, await pending.clone().text())
      const [card] = (await pending.json()).items
      assert.equal(card.videoProcessingStatus, 'WAITING_REVIEW')
      assert.equal(card.mediaCount, 1)
      assert.equal(card.media[0].coverUrl, '/api/media/post-video/' + post.assetId + '/cover')

      assert.equal(await findJob('active'), undefined)
      assert.equal((await findJob('pending'))?.status, 'PENDING')
      const queue = await reviewCenter(accessToken)
      assert.equal(queue.status, 200, await queue.clone().text())
      const item = (await queue.json()).items.find((entry: {sourceId: string}) => entry.sourceId === post.postId)
      assert.ok(item)
      assert.equal(item.body, edit.content)
      assert.equal(await saveHeldVideoPostText({...edit, revision: (await post.getPost()).updatedAt}), 'stale')
      assert.deepEqual(item.media[0].video, {
        videoUrl: '/api/media/post-video/' + post.assetId + '/video', durationMs: 4000,
      })
      assert.equal(item.media[0].src, '/api/media/post-video/' + post.assetId + '/cover')
      assert.doesNotMatch(JSON.stringify(item.media), /web-post-video\/(?:raw|ready)\//)
      const approved = await approve()
      assert.equal(approved.status, 200, await approved.clone().text())
      assert.equal((await approved.json()).publishesNow, true)

      assert.equal(await findJob('pending'), undefined)
      assert.equal((await findJob('reviewed'))?.status, 'APPROVED')
      const done = await profileStatus(ownerToken)
      assert.equal(done.status, 200)
      const [publishedCard] = (await done.json()).items
      assert.equal(publishedCard.videoProcessingStatus, null)
      assert.ok(publishedCard.publishedAt)
      assert.equal(publishedCard.publicationStatus, 'PUBLISHED')

      assert.equal(await post.publicCount(new Date()), 1)
      assert.equal((await post.outbox())?.status, 'COMPLETED')
      assert.equal((await approve()).status, 409)
      assert.equal((await post.outbox())?.attempts, 1)
      assert.equal(await prisma.notification.count({where: {recipientId: ownerId, key: 'post-published:' + post.postId}}), 1)
    })
    await t.test('authenticated existing-post PATCH preserves mix and atomically rejects stale or foreign edits', async () => {
      process.env.POST_COMPOSER_MEDIA_ORDER = '1'
      const {NextRequest} = await import('next/server')
      const {workUnitAsyncStorage} = await import('next/dist/server/app-render/work-unit-async-storage.external')
      const {workAsyncStorage} = await import('next/dist/server/app-render/work-async-storage.external')
      const {createRequestStoreForAPI} = await import('next/dist/server/async-storage/request-store')
      const {createSessionToken,authCookieName} = await import('@/lib/auth')
      const {postAttachmentRevision} = await import('@/lib/post-attachment-edit-order')
      const {PATCH} = await import('@/app/api/posts/[postId]/route')
      const postId = 'fixture-edit-order'
      rows.push(postId)
      const post = await prisma.post.create({data:{id:postId,authorId:ownerId,boardId,title:'Fixture mixed attachment edit',content:'Fixture body before edit'}})
      const va='fixture-media-video-a',vb='fixture-media-video-b',image='fixture-media-image'
      await prisma.postMedia.createMany({data:[
        {id:va,postId,type:'IMAGE',sortOrder:0,url:'/api/media/post-video/'+randomUUID()+'/cover'},
        {id:image,postId,type:'IMAGE',sortOrder:1,url:'https://example.test/ordered-image.png'},
        {id:vb,postId,type:'IMAGE',sortOrder:2,url:'/api/media/post-video/'+randomUUID()+'/cover'},
      ]})
      const media=()=>prisma.postMedia.findMany({where:{postId},orderBy:{sortOrder:'asc'}})
      const user=await prisma.user.findUniqueOrThrow({where:{id:ownerId},select:{id:true,uid:true,username:true,nickname:true,role:true}})
      const reviewer=await prisma.user.findUniqueOrThrow({where:{id:reviewerId},select:{id:true,uid:true,username:true,nickname:true,role:true}})
      const ownerToken=await createSessionToken(user), foreignToken=await createSessionToken(reviewer)
      const initialRevision=postAttachmentRevision(postId,await media(),post)
      const route='/api/posts/'+postId
      const call=(token:string,body:object)=>{
        const request=new NextRequest('http://127.0.0.1:3126'+route,{method:'PATCH',headers:{Cookie:authCookieName+'='+token,'Content-Type':'application/json'},body:JSON.stringify(body)})
        const context=createRequestStoreForAPI(request,request.nextUrl,{tags:[],expirationsByCacheKind:new Map()},undefined,undefined)
        return workAsyncStorage.run({route,isStaticGeneration:false} as Parameters<typeof workAsyncStorage.run>[0],()=>
          workUnitAsyncStorage.run(context,()=>PATCH(request,{params:Promise.resolve({postId})})))
      }
      const body=(ids:string[], title=post.title)=>({title,keepMediaIds:[image],
        attachmentOrder:{version:1,revision:initialRevision,kinds:'EEE',existingIds:ids}})
      assert.equal((await call(foreignToken,body([vb,image,va]))).status,403,'admin is not the owner')
      assert.equal((await call(ownerToken,body([va,image,'foreign-row']))).status,400)
      const [a,b]=await Promise.all([call(ownerToken,body([vb,va,image],'First valid editor')),
        call(ownerToken,body([image,va,vb],'Second valid editor'))])
      assert.deepEqual([a.status,b.status].sort(),[200,409],await a.clone().text()+' '+await b.clone().text())
      const winner=a.status===200?[vb,va,image]:[image,va,vb]
      assert.deepEqual((await media()).map(row=>row.id),winner)
      const stale=await call(ownerToken,body([va,image,vb],'Stale title must never persist'))
      assert.equal(stale.status,409)
      assert.equal((await stale.json()).code,'POST_ATTACHMENT_CONFLICT')
      assert.notEqual((await prisma.post.findUniqueOrThrow({where:{id:postId}})).title,'Stale title must never persist')
      const legacy=await call(ownerToken,{keepMediaIds:[image],addImageUrls:['https://example.test/new-legacy.png']})
      assert.equal(legacy.status,200,await legacy.clone().text())
      assert.deepEqual((await media()).slice(0,3).map(row=>row.id),winner,'legacy clients must not regroup retained videos')
    })
  } finally {
    // A disposable CI schema is the only permitted target.
    await prisma.post.deleteMany({where: {id: {in: rows}}})
    await prisma.$disconnect()
  }
})
