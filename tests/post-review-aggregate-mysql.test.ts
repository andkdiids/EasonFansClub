import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import Module from 'node:module'
import test from 'node:test'
import type { PostModerationStatus } from '@prisma/client'

const database = process.env.POST_REVIEW_AGGREGATE_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_post_review_qa')) {
  throw new Error('Post review aggregation acceptance requires its dedicated loopback QA schema')
}

test('post-review aggregation real MySQL, authenticated routes, generations, 0/1/10/100/1000 counts and archive rollback', {
  skip: !database, timeout: 180_000,
}, async () => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  process.env.POST_REVIEW_AGGREGATE_RECORD_EVENTS = 'true'
  process.env.POST_REVIEW_AGGREGATE_ENABLED = 'false'
  let session: string | null = null
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
  const previousLoad = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = previousLoad.call(this, request, parent, isMain)
    return request === 'next/headers'
      ? { ...(actual as object), cookies: async () => ({ getAll: () => session ? [{ value: session }] : [] }) }
      : actual
  }
  const auth = await import('../lib/auth').finally(() => { loader._load = previousLoad })
  const { prisma } = await import('../lib/prisma')
  const { invalidateAdminPermissionCache } = await import('../lib/admin-permissions')
  const q = await import('../lib/post-review-aggregate')
  const { getUnreadSummary, listUnifiedNotificationsPage } = await import('../lib/notifications')
  const { loadRealtimeUnreadSummary } = await import('../lib/realtime')
  const { GET, DELETE } = await import('../app/api/notifications/route')
  const { GET: summaryHttp } = await import('../app/api/notifications/unread-summary/route')
  const { POST: readHttp } = await import('../app/api/notifications/[notificationId]/read/route')
  const { POST: markAllHttp } = await import('../app/api/notifications/read-all/route')
  const { reconcileOneWebVideoSubmission } = await import('../lib/web-post-video-reconcile')
  // Next's cache invalidation requires a framework request storage. Only that
  // framework boundary is replaced; DB operations / permissions / HTTP
  // handlers run unchanged with signed sessions.
  loader._load = function (request, parent, isMain) {
    const actual = previousLoad.call(this, request, parent, isMain)
    return request === 'next/cache' ? { ...(actual as object), revalidatePath: () => {}, revalidateTag: () => {} } : actual
  }
  const [{ PATCH: visibilityHttp }, { PATCH: reviewHttp }] = await Promise.all([
    import('../app/api/posts/[postId]/visibility/route'), import('../app/api/admin/posts/review/route'),
  ]).finally(() => { loader._load = previousLoad })
  const suffix = randomUUID().slice(0, 8)
  const admin = 'admin-a-' + suffix, second = 'admin-b-' + suffix
  const other = 'music-only-' + suffix, viewer = 'viewer-' + suffix
  const users = [admin, second, other, viewer]
  const board = 'review-qa-' + suffix
  const postIds: string[] = []
  const aggregate = (recipientId: string) => prisma.notification.findUnique({
    where: { recipientId_key: { recipientId, key: q.POST_REVIEW_AGGREGATE_KEY } },
  })
  async function login(id: string) {
    const actor = await auth.getCurrentUserById(id)
    assert.ok(actor)
    session = await auth.createSessionToken(actor)
  }
  function request(path: string, method = 'GET', body?: object) {
    return new Request('https://ecfc.fans' + path, { method, headers: { 'content-type': 'application/json', origin: 'https://ecfc.fans' },
      ...(body ? { body: JSON.stringify(body) } : {}) })
  }
  async function drain() {
    for (let i = 0; i < 100; i++) {
      const r = await q.reconcilePostReviewAggregate()
      if (r.processed < 32) return
    }
    throw Error('durable event backlog did not drain')
  }
  async function addPost(moderationStatus: PostModerationStatus = 'PENDING') {
    const id = 'review-post-' + randomUUID()
    await prisma.$transaction(async tx => {
      await tx.post.create({ data: { id, authorId: viewer, boardId: board, title: 'fixture', content: 'fixture', moderationStatus } })
      await q.recordPostReviewTransition(tx, id, false)
    })
    postIds.push(id)
    return id
  }
  async function changePost(id: string, moderationStatus: PostModerationStatus, deleted = false) {
    await prisma.$transaction(async tx => {
      const before = await q.lockPostReviewMembership(tx, id)
      await tx.post.update({ where: { id }, data: { moderationStatus, isDeleted: deleted } })
      await q.recordPostReviewTransition(tx, id, before)
    })
  }
  async function addBulk(n: number) {
    const ids = Array.from({ length: n }, () => 'review-post-' + randomUUID())
    // Bulk fixture setup in short transactions. Actual single-post writing,
    // retry and racing state transitions are exercised via the production
    // membership helper separately.
    for (let i = 0; i < ids.length; i += 100) {
      const batch = ids.slice(i, i + 100)
      await prisma.$transaction(async tx => {
        await tx.post.createMany({ data: batch.map(id => ({ id, authorId: viewer, boardId: board, title: 'fixture', content: 'fixture', moderationStatus: 'PENDING' })) })
        await tx.postReviewQueueEvent.createMany({ data: batch.map(postId => ({ eventKey: randomUUID(), postId, kind: 'ENTRY' })) })
      })
    }
    postIds.push(...ids)
  }
  async function assertProjection(count: number, id = admin) {
    const row = await aggregate(id)
    assert.equal(await prisma.post.count({ where: q.pendingPostReviewWhere }), count)
    if (!count) { assert.ok(!row || row.completedAt); return }
    assert.ok(row)
    assert.equal(row.aggregateCount, count)
    assert.equal(row.completedAt, null)
    const page = await listUnifiedNotificationsPage(id, { canReview: true, category: 'review', order: 'time' })
    const notifications = page.items.filter(n => n.postReviewAggregate)
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0].pendingPostCount, count)
    assert.equal(notifications[0].id, row.id)
    assert.equal(notifications[0].targetUrl, '/admin/review?type=post')
    assert.ok(notifications[0].postReviewUpdatedAt instanceof Date)
    assert.equal((await getUnreadSummary(id, true)).pendingPostCount, count)
    return row
  }
  try {
    assert.deepEqual(await prisma.$queryRawUnsafe('SELECT DATABASE() AS db'), [{ db: 'ecfc_post_review_qa' }])
    await prisma.user.createMany({ data: users.map((id, i) => ({
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-review-qa', role: i < 3 ? 'ADMIN' as const : 'USER' as const,
    })) })
    await prisma.profile.createMany({ data: users.map(userId => ({ userId, displayName: userId })) })
    await prisma.adminPermission.createMany({ data: [
      { userId: admin, permissionKey: 'post_manage' }, { userId: admin, permissionKey: 'music_manage' }, { userId: second, permissionKey: 'post_manage' }, { userId: other, permissionKey: 'music_manage' },
    ] })
    await prisma.board.create({ data: { id: board, slug: board, name: board } })
    assert.equal(await prisma.post.count({ where: q.pendingPostReviewWhere }), 0)
    await assertProjection(0)
    const first = await addPost()
    const legacy = await prisma.notification.create({ data: { recipientId: admin, type: 'REVIEW', title: 'old pending', content: 'keep history',
      key: 'post-review:' + first, link: '/admin/review?type=post&targetId=' + first, readAt: new Date(), isRead: true } })
    const legacySecond = await prisma.notification.create({ data: { recipientId: second, type: 'ADMIN', title: 'old pending', key: 'post-review:' + first, link: '/admin/posts/review' } })
    await prisma.notification.createMany({ data: [
      { recipientId: admin, type: 'REVIEW', title: 'unrelated concert', key: 'concert-review:other', link: '/admin/review?type=concert&targetId=other' },
      { recipientId: viewer, type: 'ADMIN', title: 'personal result', key: 'post-review-result:other', link: '/posts/other' },
      { recipientId: other, type: 'REVIEW', title: 'music review', key: 'concert-review:another', link: '/admin/review?type=concert&targetId=another' },
      { recipientId: admin, type: 'SYSTEM', title: 'null key not lost' },
    ] })
    // Merely deploying/recording events does not hide legacy information.
    assert.equal(await q.isPostReviewAggregationActive(), false)
    const oldPage = await listUnifiedNotificationsPage(admin, { canReview: true, category: 'review' })
    assert.ok(oldPage.items.some(n => n.id === legacy.id))
    // Use the real dedicated migration ledger and actual Post/permission
    // rows to exercise the same SELECT-only bootstrap preflight as production.
    const gate = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/check-post-review-record-activation.ts', 'aggregate'], {
      encoding: 'utf8', timeout: 20_000, env: { ...process.env, DATABASE_URL: database! },
    })
    assert.equal(gate.status, 0, gate.stderr)
    assert.match(gate.stdout, /POST_REVIEW_AGGREGATE_ACTIVATION_UNPROCESSED=1/)
    assert.match(gate.stdout, /POST_REVIEW_AGGREGATE_ACTIVATION_PENDING=1/)
    assert.match(gate.stdout, /POST_REVIEW_AGGREGATE_ACTIVATION_REVIEWERS=2/)
    process.env.POST_REVIEW_AGGREGATE_ENABLED = 'true'
    assert.equal(await q.isPostReviewAggregationActive(), false)
    await drain()
    assert.equal(await q.isPostReviewAggregationActive(), true, 'local durable activation invalidates the negative memo immediately')
    const firstRow = await assertProjection(1)
    assert.ok(firstRow?.readAt, 'bootstrap preserves the already-read real pending item')
    assert.equal((await aggregate(second))?.readAt, null)
    assert.equal((await getUnreadSummary(admin, true)).review, 1, 'other review count is untouched')
    assert.equal((await getUnreadSummary(second, true)).review, 1, 'one aggregate regardless of post count')
    assert.equal((await getUnreadSummary(other, true)).review, 1)
    assert.ok((await listUnifiedNotificationsPage(other, { canReview: true, category: 'review' })).items.every(n => n.postReviewUpdatedAt === undefined))
    assert.equal((await getUnreadSummary(viewer, false)).pendingPostCount, undefined)
    assert.equal((await getUnreadSummary(viewer, false)).system, 1)
    assert.equal((await getUnreadSummary(admin, true)).system, 1, 'nullable key is not lost')
    assert.equal((await prisma.notification.findUnique({ where: { id: legacy.id } }))?.completedAt, null)
    const stableId = firstRow.id

    await login(admin)
    const initialHttp = await GET(request('/api/notifications?category=review&order=time&pageSize=20'))
    assert.equal(initialHttp.status, 200)
    assert.equal((await initialHttp.json()).items.filter((n: { postReviewAggregate?: boolean }) => n.postReviewAggregate).length, 1)
    const httpSummary = await summaryHttp(request('/api/notifications/unread-summary'))
    assert.equal(httpSummary.status, 200)
    assert.equal((await httpSummary.json()).pendingPostCount, 1)
    assert.deepEqual(await loadRealtimeUnreadSummary(admin), await getUnreadSummary(admin, true))

    // Same count, different real pending Post, with concurrent mutation.
    const replacement = await addPost('APPROVED')
    await Promise.all([changePost(first, 'APPROVED'), changePost(replacement, 'PENDING')])
    await drain()
    const changed = await assertProjection(1)
    assert.equal(changed?.id, stableId)
    assert.equal(changed?.readAt, null)
    assert.ok(changed?.createdAt && changed.createdAt > firstRow.createdAt)
    // Earlier read receipt cannot consume the replacement generation.
    const stale = await readHttp(request('/api/notifications/' + stableId + '/read', 'POST', { source: 'personal', createdAt: firstRow.createdAt.toISOString() }), { params: Promise.resolve({ notificationId: stableId }) })
    assert.equal(stale.status, 404)
    const businessTimeBeforeRead = (await listUnifiedNotificationsPage(admin, { canReview: true, category: 'review' })).items.find(n => n.postReviewAggregate)?.postReviewUpdatedAt
    const currentRead = await readHttp(request('/api/notifications/' + stableId + '/read', 'POST', { source: 'personal', createdAt: changed!.createdAt.toISOString() }), { params: Promise.resolve({ notificationId: stableId }) })
    assert.equal(currentRead.status, 200)
    assert.ok((await aggregate(admin))?.readAt)
    assert.deepEqual((await listUnifiedNotificationsPage(admin, { canReview: true, category: 'review' })).items.find(n => n.postReviewAggregate)?.postReviewUpdatedAt, businessTimeBeforeRead, 'explicit read does not update business time')
    assert.equal((await aggregate(second))?.readAt, null)
    const beforeReplay = await prisma.postReviewQueueEvent.count({ where: { postId: replacement } })
    await Promise.all([changePost(replacement, 'PENDING'), changePost(replacement, 'PENDING')])
    await drain()
    assert.equal(await prisma.postReviewQueueEvent.count({ where: { postId: replacement } }), beforeReplay)
    assert.ok((await aggregate(admin))?.readAt)
    // Discarded new generation cannot reopen this admin's notification.
    const withdrawn = await addPost()
    await changePost(withdrawn, 'PENDING', true)
    await drain()
    assert.equal((await aggregate(admin))?.id, stableId)
    assert.ok((await aggregate(admin))?.readAt)
    await changePost(replacement, 'PENDING', true)
    await drain()
    await assertProjection(0)
    await changePost(replacement, 'PENDING', false)
    await drain()
    assert.equal((await assertProjection(1))?.id, stableId)
    assert.equal((await aggregate(admin))?.readAt, null)

    // Real held video worker: a removed-last-video submission has no source
    // asset to transcode, but the real submission state machine must enter
    // pending moderation only after READY and not fan out legacy reminders.
    const videoId = 'review-held-' + randomUUID()
    await prisma.post.create({ data: { id: videoId, authorId: viewer, boardId: board, title: 'held', content: 'held', status: 'DRAFT',
      publicationStatus: 'WAITING_REVIEW', moderationStatus: 'APPROVED', publishedAt: null } })
    await prisma.webPostVideoSubmission.create({ data: { postId: videoId, assetIds: [], topicNames: [], requiresReview: true, state: 'PROCESSING' } })
    assert.equal(await prisma.post.count({ where: q.pendingPostReviewWhere }), 1)
    assert.equal(await reconcileOneWebVideoSubmission(), 'advanced')
    await drain()
    assert.equal((await assertProjection(2))?.id, stableId)
    assert.equal(await prisma.notification.count({ where: { key: 'post-review:' + videoId } }), 0)
    assert.equal(await prisma.postReviewQueueEvent.count({ where: { postId: videoId, kind: 'ENTRY' } }), 1)
    await login(admin)
    assert.equal((await reviewHttp(request('/api/admin/posts/review', 'PATCH', { postId: videoId, status: 'REJECTED', rejectionReason: 'QA fixture' }))).status, 200)
    await drain()
    await assertProjection(1)
    assert.equal(await prisma.postReviewQueueEvent.count({ where: { postId: videoId, kind: 'EXIT' } }), 1)
    assert.equal(await prisma.notification.count({ where: { recipientId: viewer, key: { startsWith: 'post-review-result:' + videoId } } }), 1)

    // Actual PATCH entrypoint, using the author's signed cookie and Next
    // revalidation boundary above. Private->public creates a real pending cycle.
    const privateId = 'review-private-' + randomUUID()
    await prisma.post.create({ data: { id: privateId, authorId: viewer, boardId: board, title: 'private', content: 'private', visibility: 'PRIVATE' } })
    await login(viewer)
    assert.equal((await visibilityHttp(request('/api/posts/' + privateId + '/visibility', 'PATCH', { visibility: 'PUBLIC' }), { params: Promise.resolve({ postId: privateId }) })).status, 200)
    await drain()
    await assertProjection(2)
    assert.equal(await prisma.postReviewQueueEvent.count({ where: { postId: privateId, kind: 'ENTRY' } }), 1)
    await changePost(privateId, 'APPROVED')
    await drain()
    await assertProjection(1)

    for (const [increment, expected] of [[9, 10], [90, 100], [900, 1000]]) {
      await addBulk(increment)
      if (expected >= 100) {
        // The displayed count already includes the unconsumed remainder of a
        // burst. Reading this real version must not be undone by later batches
        // of the same already-visible generations.
        assert.equal((await q.reconcilePostReviewAggregate()).processed, 32)
        const shown = await assertProjection(expected)
        assert.equal(shown?.readAt, null)
        await login(admin)
        assert.equal((await readHttp(request('/api/notifications/' + stableId + '/read', 'POST', { source: 'personal', createdAt: shown!.createdAt.toISOString() }), { params: Promise.resolve({ notificationId: stableId }) })).status, 200)
        const acknowledged = (await aggregate(admin))?.readAt
        assert.ok(acknowledged)
        await drain()
        assert.deepEqual((await aggregate(admin))?.readAt, acknowledged)
      } else await drain()
      assert.equal((await assertProjection(expected))?.id, stableId)
      assert.equal((await assertProjection(expected, second))?.readAt, null)
    }
    // A new committed member after that acknowledgement is not included in
    // its saved generation set, even when another post exits simultaneously.
    const oldPending = postIds[postIds.length - 1]
    const afterAck = await addPost('APPROVED')
    await Promise.all([changePost(oldPending, 'REJECTED'), changePost(afterAck, 'PENDING')])
    await drain()
    assert.equal((await assertProjection(1000))?.readAt, null)
    await login(admin)
    assert.equal((await markAllHttp(request('/api/notifications/read-all?category=review', 'POST'))).status, 200)
    assert.ok((await aggregate(admin))?.readAt)
    assert.equal((await aggregate(second))?.readAt, null)
    const beforeInvalidClear = await prisma.notification.count({ where: { recipientId: admin } })
    for (const body of [undefined, {}, { ids: [] }, { all: true, ids: [stableId] }, { all: 'true' }, { ids: [stableId, null] }, { ids: Array(101).fill(stableId) }, { ids: [' '] }]) {
      const denied = await DELETE(request('/api/notifications', 'DELETE', body))
      assert.equal(denied.status, 400)
      assert.equal((await denied.json()).code, 'EXPLICIT_CLEAR_INTENT_REQUIRED')
    }
    const malformed = await DELETE(new Request('https://ecfc.fans/api/notifications', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: '{' }))
    assert.equal(malformed.status, 400)
    assert.equal(await prisma.notification.count({ where: { recipientId: admin } }), beforeInvalidClear)
    const foreign = await aggregate(second)
    assert.ok(foreign)
    assert.equal((await (await DELETE(request('/api/notifications', 'DELETE', { ids: [foreign.id] }))).json()).deleted, 0)
    const clearOne = await DELETE(request('/api/notifications', 'DELETE', { ids: [stableId] }))
    assert.equal(clearOne.status, 200)
    assert.equal((await clearOne.json()).deleted, 0)
    const clearAll = await DELETE(request('/api/notifications', 'DELETE', { all: true }))
    assert.equal(clearAll.status, 200)
    assert.equal((await aggregate(admin))?.aggregateCount, 1000)
    assert.ok(await prisma.notification.findUnique({ where: { id: legacy.id } }))
    const beforeExit = await aggregate(admin)
    const beforeExitTime = (await listUnifiedNotificationsPage(admin, { canReview: true, category: 'review' })).items.find(n => n.postReviewAggregate)?.postReviewUpdatedAt
    await changePost(replacement, 'REJECTED')
    await drain()
    assert.equal((await assertProjection(999))?.id, stableId)
    const afterExit = await aggregate(admin)
    assert.deepEqual(afterExit?.readAt, beforeExit?.readAt)
    assert.deepEqual(afterExit?.createdAt, beforeExit?.createdAt, 'pure EXIT does not reorder the stable notification')
    const afterExitTime = (await listUnifiedNotificationsPage(admin, { canReview: true, category: 'review' })).items.find(n => n.postReviewAggregate)?.postReviewUpdatedAt
    assert.ok(beforeExitTime && afterExitTime && afterExitTime > beforeExitTime, 'pure EXIT updates business display timestamp')
    // Revocation hides the aggregate immediately, before the periodic worker.
    await prisma.adminPermission.updateMany({ where: { userId: second }, data: { enabled: false } })
    invalidateAdminPermissionCache(second)
    const revokedPage = await listUnifiedNotificationsPage(second, { canReview: true, category: 'all' })
    assert.ok(!revokedPage.items.some(n => n.postReviewAggregate))
    await drain()
    assert.ok((await aggregate(second))?.completedAt)
    await login(other)
    const wrongRead = await readHttp(request('/api/notifications/' + stableId + '/read', 'POST', { source: 'personal' }), { params: Promise.resolve({ notificationId: stableId }) })
    assert.equal(wrongRead.status, 404)
    // Only an explicit archive scope marks history, not the original read timestamp/content.
    process.env.POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED = 'true'
    assert.equal((await q.archiveLegacyPostReviewBatch(admin)).archived, 1)
    assert.equal((await q.archiveLegacyPostReviewBatch(admin)).complete, true)
    const archived = await prisma.notification.findUniqueOrThrow({ where: { id: legacy.id } })
    assert.ok(archived.completedAt)
    assert.deepEqual(archived.readAt, legacy.readAt)
    assert.deepEqual(archived.createdAt, legacy.createdAt)
    assert.deepEqual(archived.updatedAt, legacy.updatedAt)
    assert.equal(archived.content, legacy.content)
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: legacySecond.id } })).completedAt, null)
    process.env.POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED = 'false'
    process.env.POST_REVIEW_AGGREGATE_ENABLED = 'false'
    assert.equal((await q.rollbackLegacyPostReviewArchiveBatch(admin)).restored, 1)
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: legacy.id } })).completedAt, null)
    assert.ok(!(await listUnifiedNotificationsPage(admin, { canReview: true, category: 'all' })).items.some(n => n.postReviewAggregate))
    console.log('REAL_POST_REVIEW_AGGREGATION_HTTP_MYSQL_PASS')
  } finally {
    process.env.POST_REVIEW_AGGREGATE_ENABLED = 'false'
    process.env.POST_REVIEW_AGGREGATE_RECORD_EVENTS = 'false'
    await prisma.$disconnect()
    // The entire database exists only inside this dedicated CI service.
  }
})
