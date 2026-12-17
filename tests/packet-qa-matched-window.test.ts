import assert from 'node:assert/strict'
import { test } from 'node:test'
import { matchedProbeSlots, matchedWaveCount, selectMatchedProbeSlots } from './fixtures/packet-qa-matched-window.mjs'

const rows = Array.from({ length: 30 }, (_, slot) => ({
  slot, startedAt: slot * 20, valid: true, status: 200,
  kind: slot % 2 === 0 ? 'notifications' : 'forum',
}))

test('each matched arm and idle block admits identical scheduled slots at the existing probe cadence', () => {
  const fast = selectMatchedProbeSlots(rows, 1, 361)
  const slow = selectMatchedProbeSlots(rows, 1, 500)
  assert.deepEqual(fast, slow)
  assert.deepEqual(fast, selectMatchedProbeSlots(rows))
  assert.deepEqual(fast.map(r => r.slot), matchedProbeSlots)
  for (const kind of ['notifications', 'forum']) {
    assert.ok(fast.filter(row => row.kind === kind).length * matchedWaveCount >= 100)
  }
})

test('missing overlap, excessive dispatch delay and invalid response cannot pass as equal work', () => {
  assert.throws(() => selectMatchedProbeSlots(rows, 0, 315), /outside settlement window/)
  assert.throws(() => selectMatchedProbeSlots(rows.map(r => r.slot === 4 ? { ...r, startedAt: 91 } : r)), /scheduled slot/)
  assert.throws(() => selectMatchedProbeSlots(rows.map(r => r.slot === 4 ? { ...r, valid: false } : r)), /invalid scheduled probe/)
  assert.throws(() => selectMatchedProbeSlots([...rows, rows[4]]), /duplicate probe slots/)
})
