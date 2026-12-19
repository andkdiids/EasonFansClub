import assert from 'node:assert/strict'
import test from 'node:test'
import { frameCommissionPaidForMonth } from '../lib/avatar-frame-creator-income-actual'

test('actual weekly commission is not counted twice over a New Year month boundary', () => {
  const base = { carryBefore: BigInt(375), allUnits: BigInt(2050), ledgerPoints: BigInt(2) }
  const december = frameCommissionPaidForMonth({ ...base, earlierUnits: BigInt(0), monthUnits: BigInt(700) })
  const january = frameCommissionPaidForMonth({ ...base, earlierUnits: BigInt(700), monthUnits: BigInt(1350) })
  assert.equal(december, BigInt(1))
  assert.equal(january, BigInt(1))
  assert.equal(december + january, base.ledgerPoints)
})

test('a fraction alone is not treated as paid and mismatched settlement receipts fail closed', () => {
  const settled = { carryBefore: BigInt(0), earlierUnits: BigInt(0), monthUnits: BigInt(990), allUnits: BigInt(990), ledgerPoints: BigInt(0) }
  assert.equal(frameCommissionPaidForMonth(settled), BigInt(0))
  assert.throws(() => frameCommissionPaidForMonth({ ...settled, ledgerPoints: BigInt(1) }), /FRAME_CREATOR_SETTLEMENT_LEDGER_MISMATCH/)
})
