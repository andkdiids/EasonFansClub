import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { settledShunOpponentId, shunOpponentNicknames } from '../lib/shun-settled-opponent'

test('only a final, actually settled match can reveal the other participant', () => {
  const seats = { actorId: 'actor', targetId: 'target' }
  for (const status of ['WAITING', 'CANCELLED']) {
    for (const viewer of ['actor', 'target', 'outsider']) assert.equal(settledShunOpponentId({ ...seats, status }, viewer), null)
  }
  for (const status of ['SETTLED', 'TIMED_OUT']) {
    assert.equal(settledShunOpponentId({ ...seats, status }, 'actor'), 'target')
    assert.equal(settledShunOpponentId({ ...seats, status }, 'target'), 'actor')
    assert.equal(settledShunOpponentId({ ...seats, status }, 'outsider'), null)
  }
})

test('name projection skips anonymous states and batches only active public nicknames', async () => {
  const calls: unknown[] = []
  const db = { user: { findMany: async (args: unknown) => { calls.push(args); return [{ id: 'a', nickname: '测试院友' }] } } } as unknown as Parameters<typeof shunOpponentNicknames>[0]
  assert.equal((await shunOpponentNicknames(db, [null])).size, 0)
  assert.equal(calls.length, 0)
  assert.deepEqual(await shunOpponentNicknames(db, ['a', null, 'a', 'b']), new Map([['a', '测试院友']]))
  assert.deepEqual(calls, [{ where: { id: { in: ['a', 'b'] }, status: 'ACTIVE', isDeleted: false }, select: { id: true, nickname: true } }])
})

test('inventory guards extra chance; revenge neither needs a pending-item reset nor mutates quota', () => {
  const source = readFileSync('lib/shun-master.ts', 'utf8')
  const extra = source.slice(source.indexOf('export async function applyShunExtraAttempt'), source.indexOf('export async function shunItemBox'))
  assert.match(extra, /postShunItemMovement[\s\S]*moveShunExtraAttempts\(tx, userId, day, 1, 0\)/)
  assert.doesNotMatch(extra, /\.count\(|达到顺手牵羊使用上限/)
  const revenge = source.slice(source.indexOf('export async function settleShunRevenge'), source.indexOf('export async function shunTargetFriends'))
  assert.match(revenge, /postShunItemMovement[\s\S]*shunItemRoundEffect\.create/)
  assert.doesNotMatch(revenge, /moveShunExtraAttempts|currentShunPending/)
})
