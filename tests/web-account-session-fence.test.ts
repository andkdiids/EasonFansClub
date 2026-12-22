import assert from 'node:assert/strict'
import test from 'node:test'
import { approveWebAccountWrite, createWebAccountHandle, deriveWebAccountEnrollmentHandle, digestWebAccountHandle, parseWebAccountViewGeneration } from '../lib/web-account-session-fence'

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

test('legacy enrollment derives one opaque server-secret handle for the same verified session and exact origin',()=>{
  const secret='fixture-secret-only-0123456789-abcdefghijklmnop'
  const proof={userId:'fixture-user',authenticatedAt:new Date('2026-12-22T06:00:00Z')}
  const first=deriveWebAccountEnrollmentHandle(proof,'https://ecfc.fans',secret)
  assert.ok(first&&digestWebAccountHandle(first))
  assert.equal(deriveWebAccountEnrollmentHandle(proof,'https://ecfc.fans',secret),first)
  assert.notEqual(deriveWebAccountEnrollmentHandle(proof,'https://www.ecfc.fans',secret),first)
  assert.notEqual(deriveWebAccountEnrollmentHandle({...proof,authenticatedAt:new Date(proof.authenticatedAt.getTime()+1)},'https://ecfc.fans',secret),first)
  assert.notEqual(deriveWebAccountEnrollmentHandle({...proof,userId:'other'},'https://ecfc.fans',secret),first)
  assert.equal(deriveWebAccountEnrollmentHandle(proof,'https://ecfc.fans','dev-secret-change-before-production'),null)
  assert.equal(deriveWebAccountEnrollmentHandle(proof,'https://ecfc.fans/path',secret),null)
})

test('same millisecond nonce rotates enrollment handle without invalidating nonce-less legacy proof',()=>{
  const secret='fixture-secret-only-0123456789-abcdefghijklmnop'
  const proof={userId:'fixture-user',authenticatedAt:new Date('2026-12-22T06:00:00Z')}
  const one={...proof,sessionNonce:'00000000-0000-4000-8000-000000000001'}
  const two={...proof,sessionNonce:'00000000-0000-4000-8000-000000000002'}
  const handle=(value:typeof proof & {sessionNonce?:string})=>deriveWebAccountEnrollmentHandle(value,'https://ecfc.fans',secret)
  assert.ok(handle(proof)&&handle(one)&&handle(two))
  assert.notEqual(handle(one),handle(two));assert.notEqual(handle(one),handle(proof))
  assert.equal(handle(one),handle({...one}))
  assert.equal(handle({...proof,sessionNonce:'not-a-uuid'}),null)
})
