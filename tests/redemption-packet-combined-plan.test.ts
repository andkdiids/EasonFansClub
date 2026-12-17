import test from 'node:test'
import assert from 'node:assert/strict'
import type { Prisma } from '@prisma/client'
import { buildCombinedPacketDistribution, readCombinedPacketSlot } from '../lib/redemption-packet-combined-plan'

test('private plan stores exact running balances and group ordinals', () => {
  const rows = buildCombinedPacketDistribution({ totalSlots: 3, budget: 241, groups: [
    { key: 'regular', name: 'Regular', count: 1, points: 187, lucky: false, bonuses: [] },
    { key: 'lucky', name: 'Lucky', count: 2, points: 27, lucky: true, bonuses: [] },
  ] })
  let remaining = 241
  for (const [before, amount, ordinal] of rows) {
    assert.equal(before, remaining)
    assert.equal(amount, ordinal === 0 ? 187 : 27)
    remaining -= amount
  }
  assert.equal(remaining, 0)
})
test('slot reader fails closed for a wrong balance, missing row or invalid group ordinal', async () => {
  const forResult = (rows: unknown[]) => ({ $queryRaw: async () => rows }) as unknown as Prisma.TransactionClient
  const good = forResult([{ budget: BigInt(74), amount: BigInt(27), ordinal: BigInt(1) }])
  assert.deepEqual(await readCombinedPacketSlot(good, 'packet-1', 2, 74, 2), { amount: 27, ordinal: 1 })
  await assert.rejects(readCombinedPacketSlot(good, 'packet-1', 2, 75, 2))
  await assert.rejects(readCombinedPacketSlot(good, 'packet-1', 2, 74, 1))
  await assert.rejects(readCombinedPacketSlot(forResult([]), 'packet-1', 2, 74, 2))
})
