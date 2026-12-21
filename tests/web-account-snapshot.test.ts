
import assert from 'node:assert/strict'
import test from 'node:test'
import { parseAccountSwitcherSnapshot } from '../lib/web-account-snapshot'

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
