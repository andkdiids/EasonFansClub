import assert from 'node:assert/strict'
export const matchedWaveCount = 20
// Keep existing 20 ms interleaved cadence, but compare the same 80–320 ms send slots.
// 6+ observations per route per wave, at least 120 per route across the matched run.
export const matchedProbeSlots = Object.freeze(Array.from({ length: 13 }, (_, index) => index + 4))
export function selectMatchedProbeSlots(rows, firstDispatchedAt = -Infinity, lastReturnedAt = Infinity) {
  const bySlot = new Map(rows.map(row => [row.slot, row]))
  assert.equal(bySlot.size, rows.length, 'INCONCLUSIVE: duplicate probe slots')
  return matchedProbeSlots.map(slot => {
    const row = bySlot.get(slot)
    assert.ok(row?.valid === true && row.status === 200, 'INCONCLUSIVE: invalid scheduled probe')
    assert.ok(Math.abs(row.startedAt - slot * 20) <= 10, 'INCONCLUSIVE: probe dispatch differs from its scheduled slot by more than 10 ms')
    assert.ok(row.startedAt >= firstDispatchedAt && row.startedAt < lastReturnedAt, 'INCONCLUSIVE: scheduled probe is outside settlement window')
    return row
  })
}

// Schedule against one fixed phase without awaiting network responses between launches.
export async function launchProbeSlots({ count, gapMs, phase, now = () => performance.now(), sleep, request }) {
  const pending = []
  for (let slot = 0; slot < count; slot++) {
    const due = phase + slot * gapMs
    let left
    while ((left = due - now()) > 0) await sleep(Math.ceil(left))
    pending.push(request(slot, due))
  }
  return Promise.all(pending)
}
