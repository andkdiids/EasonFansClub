import { actionableDirectMessagesByConversation } from '../lib/direct-message-unread-policy'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Module from 'node:module'
import test from 'node:test'

const database = process.env.DIRECT_READ_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_direct_read_qa'))
  throw new Error('Direct chat read acceptance requires the isolated loopback QA schema')

test('real MySQL and private HTTP: later commit at the same millisecond stays unread after the captured message', {
  skip: !database, timeout: 90_000,
}, async () => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let session: string | null = null
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
  const previousLoad = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = previousLoad.call(this, request, parent, isMain)
    if (request !== 'next/headers') return actual
    return { ...(actual as object), cookies: async () => ({ getAll: () => session ? [{ value: session }] : [] }) }
  }
  let read: typeof import('../app/api/direct-conversations/[conversationId]/read/route')
  let messages: typeof import('../app/api/direct-conversations/[conversationId]/messages/route')
  let clear: typeof import('../app/api/direct-conversations/[conversationId]/clear/route')
  let auth: typeof import('../lib/auth')
  let notices: typeof import('../app/api/notifications/route')
  try {
    read = await import('../app/api/direct-conversations/[conversationId]/read/route')
    messages = await import('../app/api/direct-conversations/[conversationId]/messages/route')
    clear = await import('../app/api/direct-conversations/[conversationId]/clear/route')
    auth = await import('../lib/auth')
    notices = await import('../app/api/notifications/route')
  } finally {
    loader._load = previousLoad
  }
  const { prisma } = await import('../lib/prisma')
  const { allocateDirectMessageSequence, directPositionReadAt } = await import('../lib/direct-conversation-read')
  const suffix = randomUUID().slice(0, 8)
  const viewerId = 'dm-reader-' + suffix, peerId = 'dm-sender-' + suffix, outsiderId = 'dm-outsider-' + suffix
  const thread = 'qa-thread-' + suffix, otherThread = 'qa-other-thread-' + suffix
  const legacyAt = new Date('2026-12-01T01:00:00.000Z')
  const tied = new Date('2026-12-01T02:00:00.000Z')
  const routeCtx = (conversationId: string) => ({ params: Promise.resolve({ conversationId }) })
  const origin = 'https://ecfc.fans'
  const post = (route: string, body: unknown) => new Request(origin + route, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  const readFrom = (conversationId: string, messageId: string) => read.POST(
    post('/api/direct-conversations/' + conversationId + '/read', { messageId }), routeCtx(conversationId),
  )
  async function login(userId: string) {
    const user = await auth.getCurrentUserById(userId)
    assert.ok(user)
    session = await auth.createSessionToken(user)
  }
  const create = (conversationId: string, id: string, createdAt = tied) => prisma.$transaction(async (tx) => {
    const sequence = await allocateDirectMessageSequence(tx, conversationId)
    return tx.directMessage.create({ data: { id, conversationId, sequence, senderId: peerId, createdAt, content: 'isolated QA' } })
  })

  try {
    for (const id of [viewerId, peerId, outsiderId]) await prisma.user.create({ data: {
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-test-only',
      Profile: { create: { displayName: id } },
    }, select: { id: true } })
    for (const threadId of [thread, otherThread, thread + '-rollout']) {
      await prisma.$executeRaw`INSERT INTO Conversation (id, createdAt, updatedAt) VALUES (${threadId}, NOW(3), NOW(3))`
      for (const id of [viewerId, peerId]) {
        await prisma.$executeRaw`INSERT INTO ConversationParticipant (id, conversationId, userId, joinedAt) VALUES (${threadId + id}, ${threadId}, ${id}, NOW(3))`
      }
    }
    const legacyId = 'legacy-' + suffix
    await prisma.$executeRaw`INSERT INTO DirectMessage (id, conversationId, senderId, createdAt, content)
      VALUES (${legacyId}, ${thread}, ${peerId}, ${legacyAt}, 'legacy fixture')`
    const migration = readFileSync('prisma/migrations/20261209090000_add_direct_conversation_read_sequence/migration.sql', 'utf8')
      .split(/\r?\n/).filter((line) => !line.startsWith('--')).join('\n').split(';').map((statement) => statement.trim()).filter(Boolean)
    assert.equal(migration.length, 3)
    for (const ddl of migration) {
      assert.match(ddl, /^ALTER TABLE \`(?:Conversation|ConversationParticipant|DirectMessage)\`\s+ADD COLUMN /)
      await prisma.$executeRawUnsafe(ddl) // Exact additive repository DDL; opt-in isolated loopback schema only.
    }
    assert.equal((await prisma.directMessage.findUniqueOrThrow({ where: { id: legacyId } })).sequence, null)
    // Exercise the real transactional writer allocator and HTTP receipt across
    // A (legacy writes), B (start sequencing), and rollback to A (continue sequencing).
    const rollout = thread + '-rollout'
    const qaActivation = process.env.DIRECT_SEQUENCE_QA_ACTIVATED
    try {
      await login(viewerId)
      const anchor = (messageId: string, menu = false) => read.POST(
        post('/api/direct-conversations/' + rollout + '/read', { messageId, ...(menu ? { intent: 'menu' } : {}) }),
        routeCtx(rollout),
      )
      delete process.env.DIRECT_SEQUENCE_QA_ACTIVATED
      const old = await create(rollout, 'phase-a-' + suffix)
      assert.equal(old.sequence, null)
      assert.equal((await anchor(old.id, true)).status, 404)
      assert.equal((await anchor(old.id)).status, 200)
      process.env.DIRECT_SEQUENCE_QA_ACTIVATED = '1'
      const captured = await create(rollout, 'phase-b-' + suffix)
      assert.equal(captured.sequence, BigInt(1))
      const menuAcknowledged = await anchor(captured.id, true)
      assert.equal(menuAcknowledged.status, 200)
      assert.equal((await menuAcknowledged.json()).readSequence, '1')
      delete process.env.DIRECT_SEQUENCE_QA_ACTIVATED
      const latest = await create(rollout, 'phase-a-rollback-' + suffix)
      assert.equal(latest.sequence, BigInt(2))
      assert.equal(latest.createdAt.getTime(), captured.createdAt.getTime())
      assert.equal((await anchor(latest.id, true)).status, 404)
      const staleAnchor = await anchor(captured.id)
      assert.equal(staleAnchor.status, 200)
      assert.equal((await staleAnchor.json()).unreadCount, 1)
      const latestRead = await anchor(latest.id)
      assert.equal(latestRead.status, 200)
      assert.equal((await latestRead.json()).readSequence, '2')
    } finally {
      if (qaActivation === undefined) delete process.env.DIRECT_SEQUENCE_QA_ACTIVATED
      else process.env.DIRECT_SEQUENCE_QA_ACTIVATED = qaActivation
      session = null
    }
    const first = await create(thread, 'z-first-' + suffix)
    const other = await create(otherThread, 'thread2-' + suffix)
    assert.equal(first.sequence, BigInt(1))
    assert.equal(other.sequence, BigInt(1))
    assert.equal((await readFrom(thread, first.id)).status, 401)
    await login(outsiderId)
    assert.equal((await readFrom(thread, first.id)).status, 404)
    await login(viewerId)
    assert.equal((await readFrom(otherThread, first.id)).status, 404)
    assert.equal((await readFrom(thread, legacyId)).status, 200)
    assert.equal((await actionableDirectMessagesByConversation(prisma, viewerId, [thread], true)).get(thread), 1)

    let producerStarted!: () => void
    let releaseProducer!: () => void
    const produced = new Promise<void>((resolve) => { producerStarted = resolve })
    const hold = new Promise<void>((resolve) => { releaseProducer = resolve })
    const uncommitted = prisma.$transaction(async (tx) => {
      const sequence = await allocateDirectMessageSequence(tx, thread)
      const message = await tx.directMessage.create({ data: {
        id: 'a-second-' + suffix, conversationId: thread, sequence, senderId: peerId, createdAt: tied, content: 'later commit',
      } })
      producerStarted()
      await hold
      return message
    })
    await produced
    const delayedRead = readFrom(thread, first.id)
    releaseProducer()
    const second = await uncommitted
    const result = await delayedRead
    assert.equal(second.sequence, BigInt(2))
    assert.equal(second.createdAt.getTime(), first.createdAt.getTime())
    assert.ok(second.id < first.id)
    assert.equal(result.status, 200)
    assert.match(result.headers.get('cache-control') ?? '', /private.*no-store/)
    const data = await result.json()
    assert.equal(data.readSequence, '1')
    assert.equal(data.unreadCount, 1)
    assert.equal((await actionableDirectMessagesByConversation(prisma, viewerId, [otherThread], true)).get(otherThread), 1)
    const forward = await messages.GET(
      new Request(origin + '/api/direct-conversations/' + thread + '/messages?order=commit&after=s%3A1'), routeCtx(thread),
    )
    assert.equal(forward.status, 200)
    assert.deepEqual((await forward.json()).messages.map((message: { id: string }) => message.id), [second.id])
    const marker = await prisma.conversationParticipant.findUniqueOrThrow({ where: { conversationId_userId: { conversationId: thread, userId: viewerId } } })
    assert.ok(directPositionReadAt(first, marker))
    assert.equal(directPositionReadAt(second, marker), null)
    assert.equal((await readFrom(thread, first.id)).status, 200)

    const cleared = await clear.POST(post('/api/direct-conversations/' + thread + '/clear', {}), routeCtx(thread))
    assert.equal(cleared.status, 200)
    assert.equal((await cleared.json()).clearedSequence, '2')
    const afterClear = await create(thread, 'after-clear-' + suffix)
    assert.equal(afterClear.sequence, BigInt(3))
    const counts = await actionableDirectMessagesByConversation(prisma, viewerId, [thread, otherThread], true)
    assert.deepEqual([counts.get(thread), counts.get(otherThread)], [1, 1])
    assert.equal((await readFrom(thread, first.id)).status, 404)
    const stillShared = await prisma.directMessage.count({ where: { conversationId: thread } })
    assert.equal(stillShared, 4)
    assert.equal((await prisma.conversationParticipant.findUniqueOrThrow({
      where: { conversationId_userId: { conversationId: thread, userId: peerId } },
    })).clearedSequence, BigInt(0))
    await assert.rejects(prisma.$transaction(async (tx) => {
      await allocateDirectMessageSequence(tx, thread)
      throw new Error('simulated transaction rollback')
    }), /simulated transaction rollback/)
    assert.equal((await create(thread, 'after-rollback-' + suffix)).sequence, BigInt(4))

    // A stale tab's former entry acknowledgement cannot mark even visible items.
    // The current explicit endpoint remains scoped to authorized, captured IDs;
    // legacy MESSAGE mirrors, outsiders, expired system notices and later arrivals stay untouched.
    const laterNotice = 'later-notice-' + suffix
    const validNotice = 'visible-notice-' + suffix
    const legacyNotice = 'legacy-message-notice-' + suffix
    const outsiderNotice = 'other-user-notice-' + suffix
    const liveSystem = 'visible-system-' + suffix
    const expiredSystem = 'expired-system-' + suffix
    await prisma.notification.createMany({ data: [
      { id: validNotice, recipientId: viewerId, type: 'FOLLOW', title: 'Valid follow' },
      { id: legacyNotice, recipientId: viewerId, type: 'MESSAGE', title: 'Legacy mirror' },
      { id: outsiderNotice, recipientId: outsiderId, type: 'SYSTEM', title: 'Other user' },
    ] })
    await prisma.systemNotification.createMany({ data: [
      { id: liveSystem, createdById: peerId, title: 'Visible bulletin', content: 'Fixture' },
      { id: expiredSystem, createdById: peerId, title: 'Expired bulletin', content: 'Fixture', expireAt: legacyAt },
    ] })
    const patchNotifications = (body: Record<string, unknown>) => notices.PATCH(new Request(origin + '/api/notifications', {
      method: 'PATCH', headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }))
    const captured = [
      { id: validNotice, source: 'personal' }, { id: liveSystem, source: 'system' },
      { id: legacyNotice, source: 'personal' }, { id: outsiderNotice, source: 'personal' }, { id: expiredSystem, source: 'system' },
    ]
    await prisma.notification.create({ data: { id: laterNotice, recipientId: viewerId, type: 'SYSTEM', title: 'Arrived after snapshot' } })
    for (const [owner, ids] of [[outsiderId, captured], [viewerId, []], [viewerId, captured]] as const) {
      const compatibility = await patchNotifications({ mode: 'visible', viewerId: owner, ids })
      assert.equal(compatibility.status, 200)
      assert.deepEqual(await compatibility.json(), { ok: true, receipts: [] })
    }
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: validNotice } })).readAt, null)
    assert.equal(await prisma.systemNotificationRead.count({ where: { notificationId: liveSystem, userId: viewerId } }), 0)
    assert.equal((await patchNotifications({ ids: [] })).status, 400)
    const explicit = await patchNotifications({ ids: captured })
    assert.equal(explicit.status, 200)
    assert.deepEqual(await explicit.json(), { ok: true })
    const personalRead = await prisma.notification.findUniqueOrThrow({ where: { id: validNotice } })
    const systemRead = await prisma.systemNotificationRead.findUniqueOrThrow({
      where: { notificationId_userId: { notificationId: liveSystem, userId: viewerId } },
    })
    assert.ok(personalRead.readAt)
    const repeat = await patchNotifications({ ids: captured })
    assert.equal(repeat.status, 200)
    assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id: validNotice } })).readAt?.getTime(), personalRead.readAt.getTime())
    assert.equal((await prisma.systemNotificationRead.findUniqueOrThrow({
      where: { notificationId_userId: { notificationId: liveSystem, userId: viewerId } },
    })).readAt.getTime(), systemRead.readAt.getTime())
    for (const id of [laterNotice, legacyNotice, outsiderNotice]) {
      const row = await prisma.notification.findUniqueOrThrow({ where: { id } })
      assert.equal(row.readAt, null)
    }
    assert.equal(await prisma.systemNotificationRead.count({ where: { userId: viewerId, notificationId: expiredSystem } }), 0)

  } finally {
    await prisma.$disconnect()
  }
})

test('100 real mutual relationships create history but zero DM unread, preserve FOLLOW, and later real content counts', {
  skip: !database, timeout: 180_000,
}, async () => {
  process.env.DATABASE_URL = database!
  const { prisma } = await import('../lib/prisma')
  const { followUser } = await import('../lib/friends')
  const { allocateDirectMessageSequence, markDirectConversationRead } = await import('../lib/direct-conversation-read')
  const { getUnreadSummary } = await import('../lib/notifications')
  const suffix = randomUUID().slice(0, 8)
  const readerId = 'zz-unread-reader-' + suffix
  const peers = Array.from({ length: 100 }, (_, i) => 'aa-unread-peer-' + suffix + '-' + i)
  try {
    await prisma.user.createMany({ data: [readerId, ...peers].map((id) => ({
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-test-only',
    })) })
    // Follow eligibility requires an active user with a Profile in production.
    await prisma.profile.createMany({ data: [readerId, ...peers].map((userId) => ({ userId, displayName: userId })) })
    for (let i = 0; i < peers.length; i += 8) {
      await Promise.all(peers.slice(i, i + 8).map(async (peer) => {
        const first = await followUser({ id: readerId, nickname: 'Synthetic reader' }, peer)
        assert.equal(first.status, 200)
        const second = await followUser({ id: peer, nickname: 'Synthetic peer' }, readerId)
        assert.equal(second.status, 200)
        assert.equal(second.body.friendshipCreated, true)
      }))
    }
    const history = await prisma.directMessage.findMany({
      where: { senderId: { in: peers }, type: 'SYSTEM', clientMessageId: { startsWith: 'mutual-follow:' },
        Conversation: { ConversationParticipant: { some: { userId: readerId, isDeleted: false } } } },
      select: { id: true, content: true, conversationId: true, senderId: true, createdAt: true },
    })
    assert.equal(history.length, 100)
    const chosen = history[0]
    const ids = history.map(({ conversationId }) => conversationId)
    // Reproduce the V2 format (same typed source, legacy NULL sequence) as a separate historic row.
    await prisma.directMessage.create({ data: {
      conversationId: chosen.conversationId, senderId: chosen.senderId, type: 'SYSTEM', content: 'legacy fixture differs',
      clientMessageId: `mutual-follow:${chosen.senderId}:${readerId}:legacy-${suffix}`, createdAt: chosen.createdAt,
    } })
    assert.equal((await actionableDirectMessagesByConversation(prisma, readerId, ids, true)).size, 0)
    const before = await getUnreadSummary(readerId)
    assert.equal(before.directMessages, 0)
    assert.equal(before.total, before.notifications)
    assert.equal(await prisma.mobilePushDelivery.count({ where: {
      userId: readerId, dedupeKey: { startsWith: 'dm:' },
    } }), 0)
    const notices = await prisma.notification.count({ where: { recipientId: readerId, type: 'FOLLOW' } })
    assert.equal(notices, 100)
    assert.ok(before.notifications > 0, 'valid FOLLOW is a separate real notice, not a fake DM')

    const real = await prisma.$transaction(async (tx) => {
      const sequence = await allocateDirectMessageSequence(tx, chosen.conversationId)
      return tx.directMessage.create({ data: {
        conversationId: chosen.conversationId, senderId: chosen.senderId, sequence, type: 'TEXT',
        // Legitimate text matching the greeting proves the predicate is not a text heuristic.
        content: chosen.content, createdAt: chosen.createdAt,
      } })
    })
    const perThread = await actionableDirectMessagesByConversation(prisma, readerId, ids, true)
    assert.deepEqual([...perThread], [[chosen.conversationId, 1]])
    const after = await getUnreadSummary(readerId)
    assert.equal(after.directMessages, 1)
    assert.equal(after.notifications, before.notifications)
    const result = await markDirectConversationRead(readerId, chosen.conversationId, real.id)
    assert.ok(result.ok)
    assert.equal(result.unreadCount, 0)
    assert.equal((await getUnreadSummary(readerId)).directMessages, 0)
    assert.equal(await prisma.notification.count({ where: { recipientId: readerId, type: 'FOLLOW' } }), notices)
    assert.equal(await prisma.directMessage.count({ where: { id: { in: history.map(({ id }) => id) } } }), 100)
  } finally {
    await prisma.$disconnect()
  }
})
