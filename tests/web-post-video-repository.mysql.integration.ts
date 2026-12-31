import * as assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'

const localUrl = 'mysql://root@127.0.0.1:33393/ecfc_post_video_qa'
if (process.env.DATABASE_URL !== localUrl || process.env.WEB_POST_VIDEO_MYSQL_QA !== '1' || process.env.NODE_ENV !== 'test') {
  throw new Error('The Web post video database test requires the disposable CI database')
}

test('video upload reservation and background lease are atomic in disposable MySQL', async () => {
  const { prisma } = await import('../lib/prisma')
  const { reserveWebPostVideo, initializeOwnedVideoUpload, completeOwnedVideoUpload, claimWebPostVideo, deferDisabledWebPostVideo, finishWebPostVideo, listResumableVideoParts, cancelOwnedVideoUpload, cancelOwnedVideoReservation, assertWebPostVideoUploadCapacity } =
    await import('../lib/web-post-video-repository')
  const policy = {enabled: true, maxDurationSeconds: 15 as const, maxBytes: 1024, maxCount: 1, maxPixels: 2_000_000, maxFrameRate: 60, maxConcurrentUploads: 1, maxReservedUploadBytes: 1024}
  const owner = 'fixture-video-owner'
  const other = 'fixture-video-other'

  try {
    const request = {requestId: randomUUID(), bytes: 960}
    const [a, b] = await Promise.all([reserveWebPostVideo(owner, request, policy), reserveWebPostVideo(owner, request, policy)])
    assert.equal(a.id, b.id)
    await assert.rejects(reserveWebPostVideo(owner, {requestId: randomUUID(), bytes: 64}, policy), /upload_quota/)
    await assert.rejects(reserveWebPostVideo(owner, {...request, bytes: 960 - 1}, policy), /video_request_conflict/)
    const isolated = {initializePrivate: async () => 'fixture-provider-session-id', abort: async () => assert.fail('unexpected abort')}
    await assert.rejects(initializeOwnedVideoUpload(a.id, other, isolated), /video_unavailable/)
    assert.equal((await initializeOwnedVideoUpload(a.id, owner, isolated)).state, 'UPLOADING')
    const repeats = await initializeOwnedVideoUpload(a.id, owner, {...isolated, initializePrivate: async () => assert.fail('not idempotent')})
    assert.equal(repeats.uploadId, 'fixture-provider-session-id')
    const resumeFixture = {listParts: async () => [{partNumber: 1, size: 960, etag: 'not-used'}]}
    assert.deepEqual(await listResumableVideoParts(a.id, owner, policy, resumeFixture), [1])
    assert.deepEqual(await listResumableVideoParts(a.id, owner, policy, {
      listParts: async () => [{partNumber: 1, size: 959, etag: 'not-used'}],
    }), [])
    await assert.rejects(listResumableVideoParts(a.id, other, policy, {
      listParts: async () => assert.fail('unauthorized provider lookup'),
    }), /video_unavailable/)
    await assert.rejects(cancelOwnedVideoUpload(a.id, other), /video_unavailable/)
    const cancellable = await reserveWebPostVideo(other, {requestId: randomUUID(), bytes: 32}, policy)
    await initializeOwnedVideoUpload(cancellable.id, other, isolated)
    assert.equal(await cancelOwnedVideoUpload(cancellable.id, other), 'CLEANUP')
    assert.equal(await cancelOwnedVideoUpload(cancellable.id, other), 'CLEANUP')
    await assert.rejects(listResumableVideoParts(cancellable.id, other, policy, resumeFixture), /video_unavailable/)
    let completes = 0
    const trim = {startMs: 200, endMs: 2_150}
    const storage = {
      listParts: async () => [{partNumber: 1, size: 960, etag: '"0123456789abcdef0123456789abcdef"'}],
      complete: async () => { completes += 1 },
      verifiedSize: async () => 960,
    }
    await assert.rejects(completeOwnedVideoUpload(a.id, other, trim, policy, storage), /video_unavailable/)
    await assert.rejects(completeOwnedVideoUpload(a.id, owner, trim, policy, {...storage, listParts: async () => []}), /video_upload_incomplete/)
    assert.equal(completes, 0)
    await assert.rejects(completeOwnedVideoUpload(a.id, owner, trim, policy, storage, new Date(), 1950), /invalid_video_cover_selection/)
    await assert.rejects(completeOwnedVideoUpload(a.id, other, trim, policy, storage, new Date(), 500), /video_unavailable/)
    assert.equal(await completeOwnedVideoUpload(a.id, owner, trim, policy, storage, new Date(), 500), 'QUEUED')
    assert.equal(await completeOwnedVideoUpload(a.id, owner, trim, policy, storage, new Date(), 500), 'QUEUED')
    await assert.rejects(completeOwnedVideoUpload(a.id, owner, trim, policy, storage, new Date(), 501), /video_request_conflict/)
    await assert.rejects(completeOwnedVideoUpload(a.id, owner, trim, policy, storage), /video_request_conflict/)
    assert.equal(completes, 1)
    await assert.rejects(cancelOwnedVideoUpload(a.id, owner), /video_cancel_conflict/)
    await assert.rejects(completeOwnedVideoUpload(a.id, owner, {...trim, startMs: 300}, policy, storage, new Date(), 500), /video_request_conflict/)
    let now = new Date(Date.now() + 5_000)
    // A disabled public rollout with a private pilot never claims another owner's queued asset.
    assert.equal(await claimWebPostVideo(now,other),null)
    const pilotClaim = await claimWebPostVideo(now,owner)
    assert.ok(pilotClaim?.leaseToken)
    assert.equal(pilotClaim.id,a.id)
    assert.equal(pilotClaim.attempts,1)
    // Disablement after claiming defers the same lease, not a failed decode.
    assert.equal(await deferDisabledWebPostVideo(a.id,pilotClaim.leaseToken,pilotClaim.attempts,now),true)
    assert.equal(await deferDisabledWebPostVideo(a.id,pilotClaim.leaseToken,pilotClaim.attempts,now),false)
    const paused = await prisma.webPostVideoAsset.findUniqueOrThrow({where:{id:a.id}})
    assert.equal(paused.state,'QUEUED')
    assert.equal(paused.attempts,0)
    assert.equal(paused.leaseToken,null)
    assert.equal(paused.leaseUntil,null)
    assert.equal(await claimWebPostVideo(now,owner),null)
    now = paused.nextAttemptAt
    const claims = (await Promise.all([claimWebPostVideo(now), claimWebPostVideo(now)])).filter(v => v !== null)
    assert.equal(claims.length, 1)
    const [first] = claims
    assert.equal(first.attempts, 1)
    assert.equal(first.coverTimeMs, 500)
    if (!first?.leaseUntil || !first.leaseToken) throw new Error('first lease missing')
    const stale = {videoKey: 'web-post-video/ready/' + a.id + '/' + first.leaseToken + '/video.mp4',
      coverKey: 'web-post-video/ready/' + a.id + '/' + first.leaseToken + '/cover.jpg',
      durationMs: 1950, width: 160, height: 240, frameRate: 25, outputBytes: 500}
    const future = new Date(first.leaseUntil.getTime() + 10)
    const recovered = await claimWebPostVideo(future)
    if (!recovered?.leaseToken) throw new Error('recovered lease missing')
    assert.notEqual(recovered.leaseToken, first.leaseToken)
    assert.equal(recovered.coverTimeMs, 500)
    assert.equal(recovered.attempts, 2)
    assert.equal(await finishWebPostVideo(a.id, first.leaseToken, stale, future), false)
    const result = {...stale, videoKey: stale.videoKey.replace(first.leaseToken, recovered.leaseToken),
      coverKey: stale.coverKey.replace(first.leaseToken, recovered.leaseToken)}
    assert.equal(await finishWebPostVideo(a.id, recovered.leaseToken, result, future), true)
    assert.equal(await finishWebPostVideo(a.id, recovered.leaseToken, result, future), false)
    assert.equal(await claimWebPostVideo(future), null)
    const {cleanupOneWebPostVideo} = await import('../lib/web-post-video-cleanup')
    const deleted: string[] = []
    const provider = {abort: async (key: string) => { deleted.push('abort:' + key) },
      deleteRaw: async (key: string) => { deleted.push(key) },
      deleteRendition: async (key: string) => { deleted.push(key) }}
    // A failing object-store request keeps the reservation, releases the lease, and backs off.
    assert.equal(await cleanupOneWebPostVideo({...provider, abort: async () => { throw new Error('provider unavailable') }}, future), 'cleanup-retry')
    assert.equal(await cleanupOneWebPostVideo(provider, future), 'idle')
    await assert.rejects(reserveWebPostVideo(other, {requestId: randomUUID(), bytes: 32}, policy), /upload_quota/)
    const due = new Date(future.getTime() + 31 * 60_000)
    const outcomes = await Promise.all([cleanupOneWebPostVideo(provider, due), cleanupOneWebPostVideo(provider, due)])
    assert.deepEqual(outcomes.sort(), ['cleaned', 'idle'])
    assert.deepEqual(deleted, ['abort:' + cancellable.rawKey, cancellable.rawKey])
    assert.notEqual((await reserveWebPostVideo(other, {requestId: randomUUID(), bytes: 32}, policy)).id, cancellable.id)
    // A consumed post's expired asset remains untouched.
    await prisma.webPostVideoAsset.update({where: {id: a.id}, data: {consumedByPostId: 'fixture-post', expiresAt: new Date(0)}})
    assert.equal(await cleanupOneWebPostVideo(provider, due), 'idle')
    await prisma.webPostVideoAsset.update({where: {id: a.id}, data: {consumedByPostId: null, expiresAt: new Date(due.getTime() + 1000)}})
    // The later expiry models a draft pin and is not eligible.
    assert.equal(await cleanupOneWebPostVideo(provider, due), 'idle')
    assert.equal(await cleanupOneWebPostVideo(provider, new Date(due.getTime() + 1000)), 'cleaned')
    assert.deepEqual(deleted.slice(2), ['abort:' + a.rawKey, a.rawKey, result.videoKey, result.coverKey])
    assert.equal((await prisma.webPostVideoAsset.findUnique({where: {id: a.id}}))?.state, 'CLEANED')
    const publishedId = randomUUID()
    const published = await prisma.webPostVideoAsset.create({data: {...result, id: publishedId,
      ownerId: owner, requestId: randomUUID(), state: 'READY', rawKey: 'web-post-video/raw/' + publishedId,
      videoKey: result.videoKey.replace(a.id, publishedId), coverKey: result.coverKey.replace(a.id, publishedId),
      uploadId: 'completed-session-id', consumedByPostId: 'fixture-post', reservedBytes: 32, partBytes: 32, partCount: 1,
      nextAttemptAt: due, expiresAt: due}})
    assert.equal(await cleanupOneWebPostVideo(provider, due), 'source-cleaned')
    assert.equal(deleted.at(-1), published.rawKey)
    const retained = await prisma.webPostVideoAsset.findUnique({where: {id: published.id}})
    assert.equal(retained?.state, 'READY')
    assert.equal(retained?.consumedByPostId, 'fixture-post')
    assert.equal(retained?.videoKey, published.videoKey)
    assert.equal(retained?.coverKey, published.coverKey)
    assert.equal(retained?.uploadId, null)
    assert.equal(await completeOwnedVideoUpload(published.id, owner, null, policy, storage), 'READY')
    assert.equal(await cleanupOneWebPostVideo(provider, due), 'idle')

    // A permanently retained, failed submission (including a soft-deleted held post)
    // must not occupy slots or bytes forever. This reproduces both production blockers.
    const failedIds = [randomUUID(), randomUUID()]
    for (const id of failedIds) {
      await prisma.webPostVideoAsset.create({data: {
        id, ownerId: owner, requestId: randomUUID(), state: 'CLEANUP',
        rawKey: 'web-post-video/raw/' + id, reservedBytes: 512, partBytes: 512, partCount: 1,
        uploadId: 'retained-failed-source', failureCode: 'PROCESSING_FAILED', attempts: 4,
        consumedByPostId: 'fixture-deleted-held-post-' + id, expiresAt: new Date(0), nextAttemptAt: new Date(0),
      }})
    }
    const before = await prisma.webPostVideoAsset.findMany({where: {id: {in: failedIds}}, orderBy: {id: 'asc'}})
    const full = {requestId: randomUUID(), bytes: 1024}
    const newUpload = await reserveWebPostVideo(owner, full, policy)
    assert.equal((await reserveWebPostVideo(owner, full, policy)).id, newUpload.id)
    assert.equal(newUpload.state, 'INITIALIZING')
    await assert.rejects(reserveWebPostVideo(owner, {requestId: randomUUID(), bytes: 1}, policy), /upload_quota/)
    // Retrying a retained source cannot exceed the same active quota.
    const {lockComposerOwner} = await import('../lib/post-composer-lifecycle')
    await assert.rejects(prisma.$transaction(async tx => {
      await lockComposerOwner(tx, owner)
      await assertWebPostVideoUploadCapacity(tx, owner, 512, policy)
    }), /upload_quota/)
    await assert.rejects(cancelOwnedVideoUpload(failedIds[0], other), /video_unavailable/)
    assert.equal(await cancelOwnedVideoUpload(failedIds[0], owner), 'CLEANUP')
    assert.deepEqual(await prisma.webPostVideoAsset.findMany({where: {id: {in: failedIds}}, orderBy: {id: 'asc'}}), before)

    // Reserve response lost: cancel with the same request id, including when
    // cancellation races ahead of the first reserve. Never resurrect a cancelled upload.
    let releaseInitialize!: () => void
    let enteredInitialize!: () => void
    const entered = new Promise<void>(resolve => { enteredInitialize = resolve })
    let abortedSession = 0
    const initialising = initializeOwnedVideoUpload(newUpload.id, owner, {
      initializePrivate: async () => {
        enteredInitialize()
        await new Promise<void>(resolve => {releaseInitialize = resolve})
        return 'late-storage-session'
      },
      abort: async (key, uploadId) => {
        assert.equal(key, newUpload.rawKey)
        assert.equal(uploadId, 'late-storage-session')
        abortedSession++
      },
    })
    await entered
    const rejectLate = assert.rejects(initialising, /video_initialization_lease_lost/)
    try {
      assert.equal(await cancelOwnedVideoReservation(owner, full, policy), 'CLEANUP')
      assert.equal(await cancelOwnedVideoReservation(owner, full, policy), 'CLEANUP')
      const cancelling = await prisma.webPostVideoAsset.findUniqueOrThrow({where: {id: newUpload.id}})
      assert.ok(cancelling.leaseUntil && cancelling.leaseUntil > new Date())
    } finally {releaseInitialize()}
    await rejectLate
    assert.equal(abortedSession, 1)
    assert.equal((await reserveWebPostVideo(owner, full, policy)).state, 'CLEANUP')
    const late = {requestId: randomUUID(), bytes: 32}
    assert.equal(await cancelOwnedVideoReservation(owner, late, policy), 'CLEANED')
    assert.equal(await cancelOwnedVideoReservation(owner, late, policy), 'CLEANED')
    const receipt = await reserveWebPostVideo(owner, late, policy)
    assert.equal(receipt.state, 'CLEANED')
    assert.equal(receipt.uploadId, null)
    await assert.rejects(reserveWebPostVideo(owner, {...late, bytes:33}, policy), /video_request_conflict/)
    assert.equal(await cancelOwnedVideoReservation(other, late, policy), 'CLEANED')
    const independent = await reserveWebPostVideo(other, late, policy)
    assert.notEqual(independent.id, receipt.id)
    assert.equal(independent.state, 'CLEANED')
  } finally {
    await prisma.$disconnect()
  }
})