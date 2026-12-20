import assert from 'node:assert/strict'
import test from 'node:test'
import { approveWebAccountWrite, createWebAccountHandle, digestWebAccountHandle, parseWebAccountViewGeneration } from '../lib/web-account-session-fence'

test('browser account containers use independent opaque handles and store only a digest', () => {
  const one = createWebAccountHandle()
  const two = createWebAccountHandle()
  assert.notEqual(one.handle, two.handle)
  assert.equal(one.handle.length, 43)
  assert.equal(one.digest.length, 64)
  assert.equal(digestWebAccountHandle(one.handle), one.digest)
  assert.equal(digestWebAccountHandle(one.digest), null)
})

test('view generation is canonical and must match the authoritative account at write admission', () => {
  for (const invalid of [null, undefined, '', '0', '01', '1e2', ' 2', '2, 3', '-3', '2147483648']) {
    assert.equal(parseWebAccountViewGeneration(invalid), null)
  }
  assert.equal(parseWebAccountViewGeneration('2147483647'), 2_147_483_647)
  assert.deepEqual(approveWebAccountWrite(null, '1'), { code: 'AUTH_REQUIRED' })
  const current = { containerId: 'browser', slotId: 'person-a', generation: 1 }
  const accepted = approveWebAccountWrite(current, '1')
  assert.equal(accepted.code, 'ADMITTED')
  current.slotId = 'person-b'
  current.generation++
  assert.equal(approveWebAccountWrite(current, '1').code, 'STALE_ACCOUNT_VIEW')
  assert.equal(approveWebAccountWrite(current).code, 'STALE_ACCOUNT_VIEW')
  assert.equal(approveWebAccountWrite(current, '2').code, 'ADMITTED')
  if (accepted.code === 'ADMITTED') assert.equal(accepted.actor.slotId, 'person-a')
})
