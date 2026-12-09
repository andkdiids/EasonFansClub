import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Module from 'node:module'
import test from 'node:test'

const database = process.env.GLOBAL_UNREAD_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_unread_qa'))
  throw new Error('Unread acceptance requires the isolated loopback QA schema')

test('legacy schema: real mutual follows stay in history without DM unread; private list/read/clear and visible notification receipts remain exact', {
  skip: !database, timeout: 180_000,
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
  const auth = await import('../lib/auth').finally(() => { loader._load = previousLoad })
  const { prisma } = await import('../lib/prisma')
  const { followUser } = await import('../lib/friends')
  const { getUnreadSummary } = await import('../lib/notifications')
  const [{ GET: list }, { POST: read }, { POST: clear }, { PATCH: notify }] = await Promise.all([
    import('../app/api/direct-conversations/route'),
    import('../app/api/direct-conversations/[conversationId]/read/route'),
    import('../app/api/direct-conversations/[conversationId]/clear/route'),
    import('../app/api/notifications/route'),
  ])
  const suffix = randomUUID().slice(0, 8)
  const viewer = 'zz-unread-reader-' + suffix
  const peers = Array.from({ length: 100 }, (_, i) => 'aa-unread-peer-' + suffix + '-' + i)
  const origin = 'https://ecfc.fans'
  const request = (path: string, method = 'GET', body?: unknown) => new Request(origin + path, {
    method, headers: { origin, 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const login = async (id: string) => {
    const user = await auth.getCurrentUserById(id)
    assert.ok(user)
    session = await auth.createSessionToken(user)
  }
  const rows = async () => {
    const response = await list(request('/api/direct-conversations'))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control') || '', /private.*no-store/)
    return (await response.json()).conversations as { id: string; unreadCount: number; latestMessage: { type: string } }[]
  }
  const notice = (viewerId: string, ids: { id: string; source: 'personal' | 'system' }[]) => notify(
    request('/api/notifications', 'PATCH', { mode: 'visible', viewerId, ids }),
  )
  try {
    await prisma.user.createMany({ data: [viewer, ...peers].map(id => ({
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-test-only',
    })) })
    await prisma.profile.createMany({ data: [viewer, ...peers].map(userId => ({ userId, displayName: userId })) })
    for (let i = 0; i < peers.length; i += 8) {
      await Promise.all(peers.slice(i, i + 8).map(async (peer) => {
        assert.equal((await followUser({ id: viewer, nickname: 'Synthetic reader' }, peer)).status, 200)
        const reciprocal = await followUser({ id: peer, nickname: 'Synthetic peer' }, viewer)
        assert.equal(reciprocal.status, 200)
        assert.equal(reciprocal.body.friendshipCreated, true)
      }))
    }
    const history = await prisma.directMessage.findMany({
      where: {
        senderId: { in: peers }, type: 'SYSTEM', clientMessageId: { startsWith: 'mutual-follow:' },
        Conversation: { ConversationParticipant: { some: { userId: viewer, isDeleted: false } } },
      },
      select: { id: true, content: true, conversationId: true, senderId: true },
    })
    assert.equal(history.length, 100)
    // Choose an actual visible thread, not the arbitrary ordering of findMany.
    // Sequenced fixture greetings win over later NULL positions inside that thread.
    await login(viewer)
    const firstVisibleThread = (await rows())[0]?.id
    const chosen = history.find(row => row.conversationId === firstVisibleThread)
    assert.ok(chosen, 'an actual listed thread contains one of the seeded historical greetings')
    const at = Date.now()
    const base = { conversationId: chosen.conversationId, senderId: chosen.senderId }
    await prisma.directMessage.create({ data: {
      ...base, type: 'SYSTEM', content: 'fixture with the historic alternate message',
      clientMessageId: ['mutual-follow', chosen.senderId, viewer, suffix].join(':'),
      createdAt: new Date(at + 100),
    } })
    const initial = await rows()
    assert.equal(initial.length, 30, 'unchanged list presentation limit')
    assert.ok(initial.every(row => row.unreadCount === 0))
    assert.equal(initial.find(row => row.id === chosen.conversationId)?.latestMessage.type, 'SYSTEM')
    const before = await getUnreadSummary(viewer)
    assert.equal(before.directMessages, 0)
    assert.equal(before.total, before.notifications)
    assert.ok(before.notifications > 0)
    assert.equal(await prisma.notification.count({ where: { recipientId: viewer, type: 'FOLLOW' } }), 100)
    assert.equal(await prisma.mobilePushDelivery.count({ where: { userId: viewer, dedupeKey: { startsWith: 'dm:' } } }), 0)

    // An unrelated SYSTEM with a NULL key and a real TEXT copied verbatim
    // from the greeting are each real unread; a deleted message is not.
    await prisma.directMessage.create({ data: { ...base, type: 'SYSTEM', content: 'unrelated system fixture', createdAt: new Date(at + 200) } })
    await prisma.directMessage.create({ data: { ...base, type: 'TEXT', isDeleted: true, content: 'recalled fixture', createdAt: new Date(at + 300) } })
    const real = await prisma.directMessage.create({ data: { ...base, type: 'TEXT', content: chosen.content, createdAt: new Date(at + 400) } })
    assert.deepEqual((await rows()).filter(row => row.unreadCount).map(row => [row.id, row.unreadCount]), [[chosen.conversationId, 2]])
    const after = await getUnreadSummary(viewer)
    assert.deepEqual([after.directMessages, after.notifications], [2, before.notifications])
    const ctx = { params: Promise.resolve({ conversationId: chosen.conversationId }) }
    const path = '/api/direct-conversations/' + chosen.conversationId
    assert.equal((await read(request(path + '/read', 'POST', { messageId: real.id }), ctx)).status, 200)
    assert.equal((await getUnreadSummary(viewer)).directMessages, 0)
    await prisma.directMessage.create({ data: { ...base, type: 'TEXT', content: 'before clear', createdAt: new Date(at + 500) } })
    assert.equal((await getUnreadSummary(viewer)).directMessages, 1)
    // Seed all synthetic messages before the real clear timestamp.
    const waitForClock = at + 510 - Date.now()
    if (waitForClock > 0) await new Promise(resolve => setTimeout(resolve, waitForClock))
    assert.equal((await clear(request(path + '/clear', 'POST', {}), ctx)).status, 200)
    assert.equal((await getUnreadSummary(viewer)).directMessages, 0)
    assert.ok(!(await rows()).some(row => row.id === chosen.conversationId))
    assert.equal(await prisma.directMessage.count({ where: { id: { in: history.map(row => row.id) } } }), 100)

    const [valid, mirror, other, later, live, expiry] = ['valid', 'mirror', 'other', 'later', 'live', 'expiry'].map(id => id + suffix)
    await prisma.notification.createMany({ data: [
      { id: valid, recipientId: viewer, type: 'FOLLOW', title: 'Valid follow' },
      { id: mirror, recipientId: viewer, type: 'MESSAGE', title: 'Legacy mirror' },
      { id: other, recipientId: peers[0], type: 'SYSTEM', title: 'Other account' },
    ] })
    await prisma.systemNotification.createMany({ data: [
      { id: live, createdById: peers[0], title: 'Visible', content: 'Fixture' },
      { id: expiry, createdById: peers[0], title: 'Expired', content: 'Fixture', expireAt: new Date('2020-01-01') },
    ] })
    const captured = [
      { id: valid, source: 'personal' }, { id: mirror, source: 'personal' }, { id: other, source: 'personal' },
      { id: live, source: 'system' }, { id: expiry, source: 'system' },
    ] as const
    await prisma.notification.create({ data: { id: later, recipientId: viewer, type: 'SYSTEM', title: 'Arrived later' } })
    assert.equal((await notice(peers[0], [...captured])).status, 409)
    assert.equal((await notice(viewer, [])).status, 400)
    const ack = await notice(viewer, [...captured])
    assert.equal(ack.status, 200)
    const receipt = (await ack.json()).receipts
    assert.deepEqual(receipt.map((row: { id: string }) => row.id).sort(), [valid, live].sort())
    assert.deepEqual((await (await notice(viewer, [...captured])).json()).receipts, receipt)
    for (const id of [mirror, other, later]) {
      assert.equal((await prisma.notification.findUniqueOrThrow({ where: { id } })).readAt, null)
    }
    assert.equal(await prisma.systemNotificationRead.count({ where: { userId: viewer, notificationId: expiry } }), 0)
  } finally {
    await prisma.$disconnect()
  }
})
