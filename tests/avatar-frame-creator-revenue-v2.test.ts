import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FRAME_CREATOR_COMMISSION_V2_BASIS_POINTS, frameCreatorCommission, frameCreatorSalaryMonth, frameCreatorWeeklySalary,
} from '../lib/avatar-frame-creator-revenue-v2'

const cap = BigInt(1874000)
test('0/27/74/127 tiers use distinct counts, including zero exchanges', () => {
  for (const [count, points] of [[0,0],[1,27],[2,27],[3,74],[6,74],[7,127],[13,127]]) {
    const result = frameCreatorWeeklySalary(count, BigInt(0))
    assert.equal(result.effectivePoints, BigInt(points))
    assert.equal(result.effectiveUnits, BigInt(points) * BigInt(1000))
  }
})
test('existing shared monthly usage exhausts salary without borrowing fractional commission', () => {
  assert.deepEqual(frameCreatorWeeklySalary(7, BigInt(1870123)), {
    theoreticalPoints: BigInt(127), effectivePoints: BigInt(3), effectiveUnits: BigInt(3000), excludedPoints: BigInt(124),
  })
  assert.equal(frameCreatorWeeklySalary(7, cap - BigInt(1)).effectivePoints, BigInt(0))
  assert.equal(frameCreatorWeeklySalary(7, cap + BigInt(1)).effectivePoints, BigInt(0))
})
test('new paid exchange uses candidate 10% rule; historical 1.5% and unpaid stays intact', () => {
  const v2 = { basisPoints: FRAME_CREATOR_COMMISSION_V2_BASIS_POINTS, capUnits: cap }
  assert.deepEqual(frameCreatorCommission(74, BigInt(0), v2), { theoretical: BigInt(7400), effective: BigInt(7400), excluded: BigInt(0) })
  assert.deepEqual(frameCreatorCommission(74, BigInt(0), { ...v2, basisPoints: 150 }), { theoretical: BigInt(1110), effective: BigInt(1110), excluded: BigInt(0) })
  assert.deepEqual(frameCreatorCommission(0, BigInt(0), v2), { theoretical: BigInt(0), effective: BigInt(0), excluded: BigInt(0) })
  const salary = frameCreatorWeeklySalary(1, BigInt(1845999))
  assert.deepEqual(frameCreatorCommission(74, BigInt(1845999) + salary.effectiveUnits, v2), {
    theoretical: BigInt(7400), effective: BigInt(1001), excluded: BigInt(6399),
  })
})
test('rejects invalid counts, cap state and paid amounts', () => {
  assert.throws(() => frameCreatorWeeklySalary(1.1, BigInt(0)))
  assert.throws(() => frameCreatorWeeklySalary(1, -BigInt(1)))
  assert.throws(() => frameCreatorCommission(-1, BigInt(0), { basisPoints: 1000, capUnits: cap }))
})

test('salary is attributed to the month of the exclusive Shanghai week boundary', () => {
  assert.equal(frameCreatorSalaryMonth(new Date('2027-01-31T16:00:00Z')), '2027-02')
  assert.equal(frameCreatorSalaryMonth(new Date('2027-01-31T15:59:59.999Z')), '2027-01')
})
test('tiers may be configured, but thresholds and payout strictly increase and cap at 127', () => {
  assert.equal(frameCreatorWeeklySalary(4, BigInt(0), cap, [[2,25],[4,70],[8,120]]).effectivePoints, BigInt(70))
  assert.throws(() => frameCreatorWeeklySalary(1, BigInt(0), cap, [[1,27],[1,74],[7,127]]))
  assert.throws(() => frameCreatorWeeklySalary(7, BigInt(0), cap, [[1,27],[3,74],[7,128]]))
})
