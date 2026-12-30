import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeUserRewardBatch, UserRewardError } from '../lib/user-rewards'
import { USER_REWARD_BATCH_LIMIT } from '../lib/user-reward-constants'

const batchId = '5f31e87a-0c50-4721-9be5-76f01ba06932'
const input = { batchId, userIds: ['z-user', 'a-user'], operatorId: 'qa-admin', experienceAmount: 27, registrationFeeAmount: 74, reason: 'QA only' }
const checkCode = (code: string) => (error: unknown) => error instanceof UserRewardError && error.code === code

test('batch identity is deterministic across selection order and has a reserved prefix', () => {
  const a = normalizeUserRewardBatch(input)
  const b = normalizeUserRewardBatch({ ...input, userIds: ['a-user', 'z-user'] })
  assert.deepEqual(a, b)
  assert.deepEqual(a.rewards.map(r => r.userId), ['a-user', 'z-user'])
  assert.deepEqual(a.rewards.map(r => r.transactionId), [`user-reward-batch:${batchId}:001`, `user-reward-batch:${batchId}:002`])
  assert.ok(a.rewards.every(r => r.operatorId === input.operatorId && r.registrationFeeAmount === 74 && r.experienceAmount === 27 && r.reason === 'QA only'))
})

test('batch rejects empty, repeated, malformed or excessive identities', () => {
  for (const userIds of [[], ['a', 'a'], [' a'], [1], [''], Array.from({ length: USER_REWARD_BATCH_LIMIT + 1 }, (_, i) => 'user-' + i)]) {
    assert.throws(() => normalizeUserRewardBatch({ ...input, userIds }), checkCode('INVALID_USER'))
  }
  assert.equal(normalizeUserRewardBatch({ ...input, userIds: Array.from({ length: USER_REWARD_BATCH_LIMIT }, (_, i) => 'user-' + i) }).rewards.length, USER_REWARD_BATCH_LIMIT)
})

test('batch requires a valid v4 key and retains all ordinary reward validation', () => {
  for (const id of ['', 'not-a-uuid', batchId.toUpperCase(), batchId.replace('-4721-', '-1721-')]) {
    assert.throws(() => normalizeUserRewardBatch({ ...input, batchId: id }), checkCode('INVALID_TRANSACTION_ID'))
  }
  assert.throws(() => normalizeUserRewardBatch({ ...input, registrationFeeAmount: -1 }), checkCode('INVALID_AMOUNT'))
  assert.throws(() => normalizeUserRewardBatch({ ...input, experienceAmount: 1.5 }), checkCode('INVALID_AMOUNT'))
  assert.throws(() => normalizeUserRewardBatch({ ...input, experienceAmount: 0, registrationFeeAmount: 0 }), checkCode('REWARD_REQUIRED'))
  assert.throws(() => normalizeUserRewardBatch({ ...input, reason: ' ' }), checkCode('REASON_REQUIRED'))
})