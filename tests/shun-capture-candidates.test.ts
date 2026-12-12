import assert from 'node:assert/strict'
import test from 'node:test'
import { buildShunCaptureSnapshot, completeShunCaptureSlots, prepareShunCaptureSlots, visibleShunCaptureIds } from '../lib/shun-capture-candidates'
import { pickDecoys } from '../lib/shun-decoys'

function rng() {
  let seed = 0x913ac
  return (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor(seed / 2 ** 32 * max)
  }
}
const row = (id: string) => ({ id, tier: 2, hasAvatar: true, lastActiveAt: 12 })
const actor = { id: 'actor', tier: 2, hasAvatar: true }
const pools = { friends: ['actor', 'victim', 'a', 'a', 'b'].map(row), active: ['a', 'b', 'c', 'c', 'd'].map(row), fallback: ['c', 'd', 'e'].map(row) }

test('30,000 seeded rolls: distinct visible choices and balanced real-actor position in all modes', () => {
  const draw = rng()
  for (const size of [2, 3, 4]) {
    const positions = Array<number>(size).fill(0)
    for (let i = 0; i < 10_000; i += 1) {
      const golden = size < 4
      const wantedDecoys = golden ? size : size - 1
      const decoys = pickDecoys(pools, actor, wantedDecoys, draw, ['victim'])
      const full = buildShunCaptureSnapshot(actor.id, 'victim', decoys, draw)
      const choices = visibleShunCaptureIds(full, actor.id, decoys[0], golden)
      assert.equal(choices.length, size)
      assert.equal(new Set(choices).size, size)
      assert.ok(!choices.includes('victim'))
      assert.equal(choices.filter((id) => id === actor.id).length, 1)
      positions[choices.indexOf(actor.id)] += 1
    }
    for (const n of positions) assert.ok(Math.abs(n / 10_000 - 1 / size) < 0.035, JSON.stringify(positions))
  }
})
test('deduplication does not waste draws or pad a shortage', () => {
  const decoys = pickDecoys({ friends: ['a', 'a', 'b'].map(row), active: [], fallback: [] }, actor, 3, () => 0, ['victim'])
  assert.deepEqual(decoys, ['a', 'b'])
  assert.deepEqual(visibleShunCaptureIds(['a', 'actor'], 'actor', 'a', true), ['a', 'actor'])
})
test('repair preserves valid slots, is idempotent, and never exposes the victim', () => {
  const eligible = new Set(['actor', 'golden', 'other', 'replacement', 'victim'])
  const raw = ['actor', 'golden', 'golden', 'other']
  assert.deepEqual(visibleShunCaptureIds(raw, 'actor', 'golden', true), ['actor', 'golden', 'golden'])
  const slots = prepareShunCaptureSlots(raw, 'actor', 'victim', eligible)
  assert.deepEqual(slots, ['actor', 'golden', null, 'other'])
  const repaired = completeShunCaptureSlots(slots!, ['victim', 'golden', 'replacement'], 'victim')
  assert.deepEqual(repaired, ['actor', 'golden', 'replacement', 'other'])
  assert.deepEqual(prepareShunCaptureSlots(repaired, 'actor', 'victim', eligible), repaired)
  assert.deepEqual(completeShunCaptureSlots(slots!, [], 'victim'), ['actor', 'golden', 'other'])
})
