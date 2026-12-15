import assert from 'node:assert/strict'
import test from 'node:test'
import { packetBudgetValid, packetDraw, packetState } from '../lib/redemption-packet-domain'

test('bounded packet draws spend exactly the budget only after final claimed slot', () => {
  for (const choose of [(lo: number) => lo, (_lo: number, hi: number) => hi - 1]) {
    let left = 74
    for (let n = 11; n > 0; n--) {
      const amount = packetDraw(left, n, 3, 11, choose)
      assert.ok(amount >= 3 && amount <= 11)
      left -= amount
      if (n > 1) assert.ok(left > 0)
    }
    assert.equal(left, 0)
  }
  assert.equal(packetBudgetValid(73, 10, 8, 10), false)
  assert.equal(packetBudgetValid(101, 10, 8, 10), false)
  assert.equal(packetBudgetValid(1.5, 1, 1, 2), false)
})

test('packet uses inclusive opening and exclusive expiry on server time', () => {
  const p = { status: 'ACTIVE', totalSlots: 10, claimedSlots: 0, startsAt: new Date(10), endsAt: new Date(20) }
  assert.equal(packetState(p, new Date(9)), 'SCHEDULED')
  assert.equal(packetState(p, new Date(10)), 'ACTIVE')
  assert.equal(packetState({ ...p, claimedSlots: 10 }, new Date(19)), 'SOLD_OUT')
  assert.equal(packetState(p, new Date(20)), 'ENDED')
  assert.equal(packetState({ ...p, status: 'CANCELLED' }, new Date(15)), 'CANCELLED')
  assert.equal(packetState({ ...p, status: 'DRAFT' }, new Date(15)), 'DRAFT')
})
