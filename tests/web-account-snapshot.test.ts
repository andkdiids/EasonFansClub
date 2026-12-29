
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseAccountSwitcherSnapshot, snapshotForSettingsDocument } from '../lib/web-account-snapshot'

const row = {
  slotId: 'slot-a', uid: 119, nickname: 'Fixture', avatarUrl: 'https://images.example/fixture.png',
  current: true, status: 'VALID', password: 'not for UI', session: 'not for UI',
  frame: { frameId: 'frame-a', name: 'Sample frame', imageUrl: '/frame.png', avatarScale: 1, avatarOffsetX: 0, avatarOffsetY: 0, frameScale: 1 },
}
const view = { generation: '1', containerId: 'group-a' }
const response = (accounts: unknown[]) => ({ ok: true, code: 'OK', data: { maxSlots: 5, view, accounts } })

test('contracts project the exact saved-account view without unread fields', () => {
  const result = parseAccountSwitcherSnapshot(response([row]))
  assert.deepEqual(result, { view, maxSlots: 5, accounts: [{
    slotId: row.slotId, uid: row.uid, nickname: row.nickname, avatarUrl: row.avatarUrl,
    current: true, status: 'VALID', frame: row.frame,
  }] })
  assert.equal(parseAccountSwitcherSnapshot(response([row, { ...row, slotId: 'slot-b' }])), null)
  assert.equal(parseAccountSwitcherSnapshot(response([row, { ...row, slotId: 'slot-b', uid: 120 }])), null)
  assert.equal(parseAccountSwitcherSnapshot(response([{ ...row, avatarUrl: '//example.com/a', frame: { ...row.frame, imageUrl: 'data:image/svg+xml,fixture' } }]))?.accounts[0].frame, null)
  assert.deepEqual(parseAccountSwitcherSnapshot({ ok: true, code: 'NOT_ENROLLED', data: { maxSlots: 5 } }), { view: null, maxSlots: 5, accounts: [] })
})

test('settings document refuses stale actor, a different browser group, expired active identity and legacy changes', () => {
  const expected = { ownerId: 'old-user-id', uid: 119, view }
  assert.ok(snapshotForSettingsDocument(response([row]), expected))
  const recovery = { ownerId: null, uid: null, view } as const
  assert.ok(snapshotForSettingsDocument(response([{ ...row, status: 'EXPIRED' }]), recovery))
  assert.ok(snapshotForSettingsDocument(response([{ ...row, current: false }]), recovery))
  assert.equal(snapshotForSettingsDocument(response([row]), recovery), null)
  assert.equal(snapshotForSettingsDocument(response([{ ...row, current: false }]), { ...recovery, view: { ...view, generation: '2' } }), null)
  assert.equal(snapshotForSettingsDocument(response([{ ...row, uid: 120 }]), expected), null)
  assert.equal(snapshotForSettingsDocument(response([{ ...row, status: 'EXPIRED' }]), expected), null)
  assert.equal(snapshotForSettingsDocument(response([row]), { ...expected, view: { ...view, generation: '2' } }), null)
  assert.equal(snapshotForSettingsDocument(response([row]), { ...expected, view: { ...view, containerId: 'replacement' } }), null)
  const legacy = { ok: true, code: 'NOT_ENROLLED', data: { maxSlots: 5, ownerId: expected.ownerId } }
  assert.ok(snapshotForSettingsDocument(legacy, { ...expected, view: null }))
  assert.equal(snapshotForSettingsDocument(legacy, expected), null)
  assert.equal(snapshotForSettingsDocument(legacy, { ...expected, ownerId: 'other-user', view: null }), null)
  assert.equal(snapshotForSettingsDocument(response([row]), { ...expected, view: null }), null)
})
test('saved account expiry reason distinguishes real time from security while preserving old payloads', () => {
  const bad = { ...row, current: false, status: 'EXPIRED' }
  assert.equal(parseAccountSwitcherSnapshot(response([bad]))?.accounts[0].expiryReason, undefined)
  assert.equal(parseAccountSwitcherSnapshot(response([{ ...bad, expiryReason: 'TIME' }]))?.accounts[0].expiryReason, 'TIME')
  assert.equal(parseAccountSwitcherSnapshot(response([{ ...bad, expiryReason: 'SECURITY' }]))?.accounts[0].expiryReason, 'SECURITY')
  assert.equal(parseAccountSwitcherSnapshot(response([{ ...bad, expiryReason: 'PASSWORD_RESET_DETAIL' }]))?.accounts[0].expiryReason, undefined)
  assert.equal(parseAccountSwitcherSnapshot(response([{ ...row, expiryReason: 'TIME' }]))?.accounts[0].expiryReason, undefined)
  assert.equal(snapshotForSettingsDocument(response([{ ...row, status: 'EXPIRED', expiryReason: 'SECURITY' }]), { ownerId: 'old-user-id', uid: 119, view }), null)
  assert.ok(snapshotForSettingsDocument(response([{ ...row, status: 'EXPIRED', expiryReason: 'SECURITY' }]), { ownerId: null, uid: null, view }))
})
