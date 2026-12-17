import test from 'node:test'
import assert from 'node:assert/strict'
import { generateCombinedPacketPool, planCombinedPacket, type CombinedPacketAllocation } from '../lib/redemption-packet-combined-allocation'

const example: CombinedPacketAllocation = {
  totalSlots: 888, budget: 77_777, random: { min: 27, max: 187, mode: 'VARIED' },
  groups: [
    { key: 'ordinary', count: 887, points: 'RANDOM', lucky: false },
    { key: 'limited', count: 1, points: 'RANDOM', lucky: true },
  ],
}

test('888-share pool preserves budget, group counts and random amount limits', () => {
  for (let repeat = 0; repeat < 12; repeat++) {
    const pool = generateCombinedPacketPool(example)
    assert.equal(pool.length, 888)
    assert.equal(pool.reduce((sum, row) => sum + row.amount, 0), 77_777)
    assert.equal(pool.filter(row => row.lucky).length, 1)
    assert.equal(pool.find(row => row.lucky)?.groupKey, 'limited')
    assert.ok(pool.every(row => row.amount >= 27 && row.amount <= 187))
  }
})

test('the lone lucky group has one path to each position under the secure shuffle', () => {
  const positions = new Set<number>()
  const input = { ...example, budget: 27 * 888, random: { min: 27, max: 27, mode: 'VARIED' as const } }
  for (let position = 0; position < 888; position++) {
    let first = true
    const pool = generateCombinedPacketPool(input, (_min, high) => {
      if (!first) return high - 1
      first = false
      return position
    })
    positions.add(pool.findIndex(row => row.lucky))
  }
  assert.equal(positions.size, 888)
})

test('group-based lucky status is independent of each amount and permits multiple winners', () => {
  const pool = generateCombinedPacketPool({ totalSlots: 3, budget: 241, groups: [
    { key: 'points', count: 1, points: 187, lucky: false },
    { key: 'lucky', count: 2, points: 27, lucky: true },
  ] })
  assert.equal(pool.filter(row => row.amount === 27 && row.lucky).length, 2)
  assert.equal(pool.find(row => row.amount === 187)?.lucky, false)
})

test('mixed fixed and random points conserve the budget; invalid configurations fail closed', () => {
  const mixed: CombinedPacketAllocation = { totalSlots: 3, budget: 60, random: { min: 15, max: 30, mode: 'VARIED' }, groups: [
    { key: 'fixed', count: 1, points: 16, lucky: false },
    { key: 'random', count: 2, points: 'RANDOM', lucky: true },
  ] }
  assert.equal(planCombinedPacket(mixed).randomBudget, 44)
  assert.equal(generateCombinedPacketPool(mixed).reduce((sum, row) => sum + row.amount, 0), 60)
  assert.throws(() => planCombinedPacket({ ...mixed, budget: 45 }), RangeError)
  assert.throws(() => planCombinedPacket({ ...mixed, random: undefined }), RangeError)
  assert.throws(() => planCombinedPacket({ ...mixed, totalSlots: 4 }), RangeError)
  assert.throws(() => planCombinedPacket({ ...mixed, groups: [mixed.groups[0], { ...mixed.groups[1], key: 'fixed' }] }), RangeError)
})
