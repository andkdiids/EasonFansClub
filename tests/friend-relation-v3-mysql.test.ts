import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Module from 'node:module'

/**
 * FRIEND_RELATION_V3 isolated MySQL integration test.
 *
 * Runs only when FRIEND_V3_DATABASE_URL points at an isolated database that
 * already contains the V3 migration (OpeningMessageQuota). Never touches the
 * shared fixture database.
 */
const QA_URL = process.env.FRIEND_V3_DATABASE_URL
if (QA_URL) { const u = new URL(QA_URL); if (u.protocol !== 'mysql:' || u.hostname !== '127.0.0.1' || u.pathname !== '/ecfc_relation_v3_qa') throw new Error('Friend relation acceptance requires the isolated loopback QA schema') }

async function insertUser(db: {
  $executeRawUnsafe: (sql: string) => Promise<unknown>
}, id: string) {
  await db.$executeRawUnsafe(
    `INSERT INTO \`User\` (\`id\`,\`username\`,\`usernameNormalized\`,\`passwordHash\`,\`nickname\`,\`updatedAt\`) `
    + `VALUES ('${id}','${id}','${id}','qa','qa-${id}',NOW(3)) ON DUPLICATE KEY UPDATE \`updatedAt\`=\`updatedAt\``,
  )
}

test('V3 relation layer and opening-message quota work against isolated MySQL', { skip: !QA_URL }, async () => {
  process.env.DATABASE_URL = QA_URL
  const { prisma } = await import('../lib/prisma')
  const relation = await import('../lib/relation')

  const runId = randomUUID().slice(0, 8)
  const userA = `qa-rel-${runId}-a`
  const userB = `qa-rel-${runId}-b`
  const userC = `qa-rel-${runId}-c`
  const suffix = runId
  const createdConversations: string[] = []

  try {
    for (const id of [userA, userB, userC]) await insertUser(prisma, id)

    // 互相关注 → MUTUAL，正常聊天开放，单条额度不参与。
    await prisma.friendFollow.createMany({
      data: [
        { followerId: userA, followedId: userB },
        { followerId: userB, followedId: userA },
      ],
      skipDuplicates: true,
    })
    const mutual = await relation.getConversationRelation(userA, userB)
    assert.equal(mutual.relation, 'MUTUAL')
    assert.equal(mutual.canSendNormalMessage, true)
    assert.equal(mutual.canSendFirstMessage, false)

    // 单向关注 → 状态 A，额度未使用；写入一次后降级为 QUOTA_USED。
    await prisma.friendFollow.create({ data: { followerId: userA, followedId: userC } })
    const first = await relation.getConversationRelation(userA, userC)
    assert.equal(first.relation, 'FOLLOWING')
    assert.equal(first.firstMessageUsed, false)
    assert.equal(first.canSendFirstMessage, true)

    await prisma.openingMessageQuota.create({
      data: { senderId: userA, recipientId: userC, conversationId: `qa-${suffix}` },
    })
    const afterQuota = await relation.getConversationRelation(userA, userC)
    assert.equal(afterQuota.firstMessageUsed, true)
    assert.equal(afterQuota.canSendFirstMessage, false)
    const permission = await relation.getMessagePermission(userA, userC)
    assert.equal(permission.mode, 'DENIED')
    assert.equal((permission as { code?: string }).code, 'QUOTA_USED')

    // The followed account can reply or proactively contact its follower without
    // implicitly becoming a friend. A real reply opens the other direction.
    const receiver = await relation.getConversationRelation(userC, userA)
    assert.equal(receiver.relation, 'FOLLOW_BACK')
    assert.equal(receiver.canSendNormalMessage, true)
    assert.equal(await prisma.$transaction(tx => relation.lockedMutualFriend(tx, userC, userA)), false)
    const group = await prisma.conversation.create({ data: {}, select: { id: true } })
    createdConversations.push(group.id)
    await prisma.conversationParticipant.createMany({ data: [userA, userB, userC].map(userId => ({ userId, conversationId: group.id })) })
    await prisma.directMessage.create({ data: { conversationId: group.id, senderId: userC, type: 'TEXT', content: 'group is not consent' } })
    assert.equal((await relation.getMessagePermission(userA, userC)).mode, 'DENIED')
    const direct = await prisma.conversation.create({ data: { pairKey: [userA, userC].sort().join(':') }, select: { id: true } })
    createdConversations.push(direct.id)
    await prisma.conversationParticipant.createMany({ data: [userA, userC].map(userId => ({ userId, conversationId: direct.id })) })
    await prisma.directMessage.create({ data: { conversationId: direct.id, senderId: userC, type: 'SYSTEM', content: 'system is not consent' } })
    assert.equal((await relation.getMessagePermission(userA, userC)).mode, 'DENIED')
    await prisma.$transaction(async tx => {
      assert.equal((await relation.lockedMessagePermission(tx, userC, userA)).mode, 'NORMAL')
      await tx.directMessage.create({ data: { conversationId: direct.id, senderId: userC, type: 'TEXT', content: 'accepted' } })
    })
    assert.equal((await relation.getConversationRelation(userA, userC)).canSendNormalMessage, true)
    assert.equal((await prisma.$transaction(tx => relation.lockedMessagePermission(tx, userA, userC))).mode, 'NORMAL')
    assert.equal(await prisma.$transaction(tx => relation.lockedMutualFriend(tx, userA, userC)), false)
    await prisma.block.create({ data: { blockerId: userC, blockedId: userA } })
    assert.equal((await relation.getMessagePermission(userA, userC)).mode, 'DENIED')
    assert.equal((await prisma.$transaction(tx => relation.lockedMessagePermission(tx, userC, userA))).mode, 'DENIED')
    await prisma.block.deleteMany({ where: { blockerId: userC, blockedId: userA } })
    await prisma.friendFollow.delete({ where: { followerId_followedId: { followerId: userA, followedId: userC } } })
    assert.equal((await relation.getMessagePermission(userA, userC)).mode, 'DENIED')

    // 唯一键兜底：并发/重复写入第二条额度必须失败。
    await assert.rejects(
      () => prisma.openingMessageQuota.create({
        data: { senderId: userA, recipientId: userC, conversationId: `qa-${suffix}` },
      }),
      (error: { code?: string }) => error.code === 'P2002',
    )
  } finally {
    await prisma.block.deleteMany({ where: { OR: [{ blockerId: { in: [userA, userB, userC] } }, { blockedId: { in: [userA, userB, userC] } }] } })
    await prisma.conversation.deleteMany({ where: { id: { in: createdConversations } } })
    await prisma.$executeRawUnsafe(`DELETE FROM \`OpeningMessageQuota\` WHERE \`senderId\` IN ('${userA}','${userB}','${userC}') OR \`recipientId\` IN ('${userA}','${userB}','${userC}')`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`FriendFollow\` WHERE \`followerId\` IN ('${userA}','${userB}','${userC}') OR \`followedId\` IN ('${userA}','${userB}','${userC}')`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`User\` WHERE \`id\` IN ('${userA}','${userB}','${userC}')`)
    await prisma.$disconnect()
  }
})

// Actual Next HTTP handlers and actual isolated MySQL. Users and session are
// synthetic; no operational account, site or production database is involved.
test('real private HTTP/MySQL follower opening, recipient reply, concurrency, block and per-participant pin', { skip: !QA_URL, timeout: 120_000 }, async () => {
  process.env.DATABASE_URL = QA_URL
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let session: string | null = null
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
  const previous = loader._load
  loader._load = function(request, parent, isMain) {
    const actual = previous.call(this, request, parent, isMain)
    if (request !== 'next/headers') return actual
    return { ...(actual as object), cookies: async () => ({ getAll: () => session ? [{ value: session }] : [] }) }
  }
  let conversations: typeof import('../app/api/direct-conversations/route')
  let messages: typeof import('../app/api/direct-conversations/[conversationId]/messages/route')
  let pin: typeof import('../app/api/direct-conversations/[conversationId]/pin/route')
  let auth: typeof import('../lib/auth')
  try {
    conversations = await import('../app/api/direct-conversations/route')
    messages = await import('../app/api/direct-conversations/[conversationId]/messages/route')
    pin = await import('../app/api/direct-conversations/[conversationId]/pin/route')
    auth = await import('../lib/auth')
  } finally { loader._load = previous }
  const { prisma } = await import('../lib/prisma')
  const ids = ['fan', 'receiver', 'outsider'].map(label => 'dm-v4-' + label + '-' + randomUUID().slice(0, 8))
  const [fan, receiver, outsider] = ids
  const created: string[] = []
  const origin = 'https://ecfc.fans'
  const request = (url: string, body: unknown) => new Request(origin + url, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const ctx = (conversationId: string) => ({ params: Promise.resolve({ conversationId }) })
  const login = async (id: string) => { const user = await auth.getCurrentUserById(id); assert.ok(user); session = await auth.createSessionToken(user) }
  try {
    const users = await Promise.all(ids.map(id => prisma.user.create({ data: { id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-only', Profile: { create: { displayName: id } } }, select: { id: true, uid: true } })))
    const receiverUid = users[1].uid
    await prisma.friendFollow.create({ data: { followerId: fan, followedId: receiver } })
    await login(fan)
    const creation = await conversations.POST(request('/api/direct-conversations', { targetUid: receiverUid }))
    assert.equal(creation.status, 200)
    const thread = (await creation.json()).conversation.id as string
    created.push(thread)
    const send = (content: string, key = randomUUID()) => messages.POST(request(`/api/direct-conversations/${thread}/messages`, { content, clientMessageId: key }), ctx(thread))
    const opening = await Promise.all([send('Opening A'), send('Opening B')])
    assert.deepEqual(opening.map(res => res.status).sort(), [201,403])
    assert.equal(await prisma.openingMessageQuota.count({ where: { senderId: fan, recipientId: receiver } }), 1)
    assert.equal(await prisma.directMessage.count({ where: { conversationId: thread } }), 1)
    await login(receiver)
    const responseKey = randomUUID()
    assert.equal((await send('Reply without follow back', responseKey)).status, 201)
    assert.equal((await send('Reply without follow back', responseKey)).status, 200)
    assert.equal(await prisma.friendFollow.count({ where: { followerId: receiver, followedId: fan } }), 0)
    assert.equal((await pin.POST(request(`/api/direct-conversations/${thread}/pin`, { pinned: true }), ctx(thread))).status, 200)
    assert.ok((await prisma.conversationParticipant.findUnique({ where: { conversationId_userId: { conversationId: thread, userId: receiver } } }))?.pinnedAt)
    assert.equal((await prisma.conversationParticipant.findUnique({ where: { conversationId_userId: { conversationId: thread, userId: fan } } }))?.pinnedAt, null)
    await login(fan)
    assert.equal((await send('Accepted, no follow required')).status, 201)
    assert.equal((await send('Second normal message')).status, 201)
    await login(outsider)
    assert.equal((await send('Outsider cannot send')).status, 404)
    assert.equal((await pin.POST(request(`/api/direct-conversations/${thread}/pin`, { pinned: true }), ctx(thread))).status, 404)
    await prisma.block.create({ data: { blockerId: receiver, blockedId: fan } })
    await login(fan)
    assert.equal((await send('Blocked')).status, 403)
    assert.equal(await prisma.directMessage.count({ where: { conversationId: thread } }), 4)
  } finally {
    await prisma.block.deleteMany({ where: { OR: [{ blockerId: { in: ids } }, { blockedId: { in: ids } }] } })
    await prisma.openingMessageQuota.deleteMany({ where: { OR: [{ senderId: { in: ids } }, { recipientId: { in: ids } }] } })
    await prisma.conversation.deleteMany({ where: { id: { in: created } } })
    await prisma.user.deleteMany({ where: { id: { in: ids } } })
    await prisma.$disconnect()
  }
})
