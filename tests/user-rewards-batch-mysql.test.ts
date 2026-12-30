import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

const database = process.env.ADMIN_USER_SEARCH_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_admin_user_search_qa')) {
  throw new Error('Reward batch QA only accepts the disposable loopback schema')
}

test('actual MySQL batch rewards conserve balances, reject conflicts and roll back the whole batch', { skip: !isolated }, async () => {
  process.env.DATABASE_URL = database!
  const { prisma } = await import('../lib/prisma')
  const { grantUserRewardBatch, grantUserReward, UserRewardError } = await import('../lib/user-rewards')
  const prefix = 'qa-reward-' + randomUUID().slice(0, 8)
  const id = (label: string) => prefix + '-' + label
  const a = id('a'), b = id('b'), c = id('c'), d = id('d'), admin = id('admin'), admin2 = id('admin2')
  const actors = [a,b,c,d,admin,admin2]
  const base = { operatorId: admin, experienceAmount: 27, registrationFeeAmount: 74, reason: 'disposable reward QA' }
  const input = (userIds: string[]) => ({ ...base, batchId: randomUUID(), userIds })
  const code = (expected: string) => (error: unknown) => error instanceof UserRewardError && error.code === expected
  const state = async (userIds: string[]) => ({
    users: await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, points: true, experience: true, exp: true }, orderBy: { id: 'asc' } }),
    rewards: await prisma.userReward.count({ where: { userId: { in: userIds } } }),
    fees: await prisma.pointLog.count({ where: { userId: { in: userIds }, action: 'USER_REWARD' } }),
    exp: await prisma.experienceLog.count({ where: { userId: { in: userIds }, sourceType: 'USER_REWARD' } }),
    audits: await prisma.adminActionLog.count({ where: { targetUserId: { in: userIds }, action: 'USER_REWARD' } }),
    notifications: await prisma.notification.count({ where: { recipientId: { in: userIds }, key: { startsWith: 'user-reward:' } } }),
  })
  try {
    for (const [i, userId] of actors.entries()) {
      await prisma.user.create({ data: {
        id: userId, uid: 70001 + i, username: userId, usernameNormalized: userId, nickname: userId, passwordHash: 'disposable-qa-only',
        points: userId === c ? 2147483647 : 100, experience: 10, exp: 10,
        ...(userId === d ? { isDeleted: true } : {}),
        ...(userId === admin || userId === admin2 ? { role: 'SUPER_ADMIN' as const } : {}),
      } })
    }
    const request = input([b,a])
    const responses = await Promise.all([grantUserRewardBatch(request), grantUserRewardBatch({ ...request, userIds: [a,b] })])
    assert.deepEqual(responses[0].map(r => r.reward.id), responses[1].map(r => r.reward.id))
    assert.equal(responses.flat().filter(r => !r.duplicate).length, 2)
    const after = await state([a,b])
    assert.deepEqual(after.users.map(r => [r.points,r.experience,r.exp]), [[174,37,37],[174,37,37]])
    assert.deepEqual([after.rewards,after.fees,after.exp,after.audits,after.notifications],[2,2,2,2,2])
    assert.ok((await grantUserRewardBatch(request)).every(r => r.duplicate))
    for (const wrong of [{ ...request, userIds: [a] }, { ...request, userIds: [a,b,c] }, { ...request, registrationFeeAmount: 75 }, { ...request, operatorId: admin2 }, { ...request, reason: 'different' }]) {
      await assert.rejects(grantUserRewardBatch(wrong), code('IDEMPOTENCY_CONFLICT'))
    }
    await assert.rejects(grantUserReward({ ...base, userId: a, transactionId: 'USER-REWARD-BATCH:' + request.batchId + ':001' }), code('INVALID_TRANSACTION_ID'))
    assert.deepEqual(await state([a,b]), after)
    // Invalid final recipient must not leave the successful earlier rows behind.
    const beforeFailures = await state([a,b,c,d])
    await assert.rejects(grantUserRewardBatch(input([a,c])), code('BALANCE_OVERFLOW'))
    await assert.rejects(grantUserRewardBatch(input([a,d])), code('USER_NOT_FOUND'))
    await assert.rejects(grantUserRewardBatch(input([a,a.toUpperCase()])), code('USER_NOT_FOUND'))
    assert.deepEqual(await state([a,b,c,d]), beforeFailures)

    // Parallel independent batches and the legacy single transaction share the
    // same recipient lock. The final balance and each ledger delta must agree.
    await Promise.all([grantUserRewardBatch(input([a,b])), grantUserRewardBatch(input([b,a])),
      grantUserReward({ ...base, userId: a, transactionId: prefix + '-single' })])
    const final = await state([a,b])
    assert.deepEqual(final.users.map(r => [r.points,r.experience,r.exp]), [[396,118,118],[322,91,91]])
    assert.deepEqual([final.rewards,final.fees,final.exp,final.audits,final.notifications], [7,7,7,7,7])
    for (const userId of [a,b]) {
      const ledger = await prisma.pointLog.findMany({ where: { userId, action: 'USER_REWARD' }, orderBy: { before: 'asc' } })
      let balance = 100
      for (const row of ledger) {
        assert.equal(row.before, balance)
        assert.equal(row.points, 74)
        balance += row.points
        assert.equal(row.after, balance)
        assert.ok(row.businessKey?.startsWith('user-reward:'))
      }
      assert.equal(balance, userId === a ? 396 : 322)
    }
    console.log('REAL_USER_REWARD_BATCH_ATOMIC_CONCURRENT_LEDGER=PASS')
  } finally {
    await prisma.$disconnect()
  }
})