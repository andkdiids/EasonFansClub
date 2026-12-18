import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FRAME_CREATOR_COMMISSION_V2_BASIS_POINTS, frameCreatorCommission, frameCreatorSalaryMonth, frameCreatorWeeklySalary,
} from '../lib/avatar-frame-creator-revenue-v2'

const cap = 1_874_000n
test('0/27/74/127 tiers use distinct counts, including zero exchanges', () => {
  for (const [count, points] of [[0,0],[1,27],[2,27],[3,74],[6,74],[7,127],[13,127]]) {
    const result = frameCreatorWeeklySalary(count, 0n)
    assert.equal(result.effectivePoints, BigInt(points))
    assert.equal(result.effectiveUnits, BigInt(points) * 1_000n)
  }
})
test('existing shared monthly usage exhausts salary without borrowing fractional commission', () => {
  assert.deepEqual(frameCreatorWeeklySalary(7, 1_870_123n), {
    theoreticalPoints: 127n, effectivePoints: 3n, effectiveUnits: 3_000n, excludedPoints: 124n,
  })
  assert.equal(frameCreatorWeeklySalary(7, cap - 1n).effectivePoints, 0n)
  assert.equal(frameCreatorWeeklySalary(7, cap + 1n).effectivePoints, 0n)
})
test('new paid exchange uses candidate 10% rule; historical 1.5% and unpaid stays intact', () => {
  const v2 = { basisPoints: FRAME_CREATOR_COMMISSION_V2_BASIS_POINTS, capUnits: cap }
  assert.deepEqual(frameCreatorCommission(74, 0n, v2), { theoretical: 7400n, effective: 7400n, excluded: 0n })
  assert.deepEqual(frameCreatorCommission(74, 0n, { ...v2, basisPoints: 150 }), { theoretical: 1110n, effective: 1110n, excluded: 0n })
  assert.deepEqual(frameCreatorCommission(0, 0n, v2), { theoretical: 0n, effective: 0n, excluded: 0n })
  const salary = frameCreatorWeeklySalary(1, 1_845_999n)
  assert.deepEqual(frameCreatorCommission(74, 1_845_999n + salary.effectiveUnits, v2), {
    theoretical: 7400n, effective: 1001n, excluded: 6399n,
  })
})
test('rejects invalid counts, cap state and paid amounts', () => {
  assert.throws(() => frameCreatorWeeklySalary(1.1, 0n))
  assert.throws(() => frameCreatorWeeklySalary(1, -1n))
  assert.throws(() => frameCreatorCommission(-1, 0n, { basisPoints: 1000, capUnits: cap }))
})

test('salary is attributed to the month of the exclusive Shanghai week boundary', () => {
  assert.equal(frameCreatorSalaryMonth(new Date('2027-01-31T16:00:00Z')), '2027-02')
  assert.equal(frameCreatorSalaryMonth(new Date('2027-01-31T15:59:59.999Z')), '2027-01')
})
test('tiers may be configured, but thresholds and payout strictly increase and cap at 127', () => {
  assert.equal(frameCreatorWeeklySalary(4, 0n, cap, [[2,25],[4,70],[8,120]]).effectivePoints, 70n)
  assert.throws(() => frameCreatorWeeklySalary(1, 0n, cap, [[1,27],[1,74],[7,127]]))
  assert.throws(() => frameCreatorWeeklySalary(7, 0n, cap, [[1,27],[3,74],[7,128]]))
})
