import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

/**
 * FRIEND_RELATION_V3 isolated MySQL integration test.
 *
 * Runs only when FRIEND_V3_DATABASE_URL points at an isolated database that
 * already contains the V3 migration (OpeningMessageQuota). Never touches the
 * shared fixture database.
 */
const QA_URL = process.env.FRIEND_V3_DATABASE_URL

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

    // 唯一键兜底：并发/重复写入第二条额度必须失败。
    await assert.rejects(
      () => prisma.openingMessageQuota.create({
        data: { senderId: userA, recipientId: userC, conversationId: `qa-${suffix}` },
      }),
      (error: { code?: string }) => error.code === 'P2002',
    )
  } finally {
    await prisma.$executeRawUnsafe(`DELETE FROM \`OpeningMessageQuota\` WHERE \`senderId\` IN ('${userA}','${userB}','${userC}') OR \`recipientId\` IN ('${userA}','${userB}','${userC}')`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`FriendFollow\` WHERE \`followerId\` IN ('${userA}','${userB}','${userC}') OR \`followedId\` IN ('${userA}','${userB}','${userC}')`)
    await prisma.$executeRawUnsafe(`DELETE FROM \`User\` WHERE \`id\` IN ('${userA}','${userB}','${userC}')`)
    await prisma.$disconnect()
  }
})
