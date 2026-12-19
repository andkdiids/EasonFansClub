import { FRAME_MARKET_DEFAULTS, frameRevenueMonth, frameRevenue } from './avatar-frame-market-rules'

/** Candidate setting for new persisted rules only; never used to recalculate old exchanges. */
export const FRAME_CREATOR_COMMISSION_V2_BASIS_POINTS = 1_000
const UNITS_PER_POINT = BigInt(1000)
const DEFAULT_TIERS = [[1, 27], [3, 74], [7, 127]] as const

export function frameCreatorSalaryMonth(exclusiveWeekEnd: Date) {
  return frameRevenueMonth(exclusiveWeekEnd)
}

export function frameCreatorCommission(
  paidPoints: number,
  earnedUnits: bigint,
  persistedRule: { basisPoints: number; capUnits: bigint },
) {
  if (!Number.isSafeInteger(paidPoints) || paidPoints < 0 || earnedUnits < BigInt(0) || persistedRule.capUnits < BigInt(0)) {
    throw new Error('INVALID_CREATOR_COMMISSION_STATE')
  }
  if (paidPoints === 0) return { theoretical: BigInt(0), effective: BigInt(0), excluded: BigInt(0) }
  return frameRevenue(paidPoints, earnedUnits, persistedRule)
}

/** Count must be deduped by valid approved project ID at the persisted period cut. */
export function frameCreatorWeeklySalary(
  distinctApprovedCount: number,
  alreadyEarnedUnits: bigint,
  capUnits = FRAME_MARKET_DEFAULTS.monthlyCapUnits,
  tiers: readonly (readonly [minimumCount: number, salaryPoints: number])[] = DEFAULT_TIERS,
) {
  if (!Number.isSafeInteger(distinctApprovedCount) || distinctApprovedCount < 0 ||
      alreadyEarnedUnits < BigInt(0) || capUnits < BigInt(0)) throw new Error('INVALID_CREATOR_SALARY_STATE')

  if (tiers.length !== 3) throw new Error('INVALID_CREATOR_SALARY_TIERS')
  let priorCount = 0, priorPoints = -1, selectedPoints = 0
  for (const [count, points] of tiers) {
    if (!Number.isSafeInteger(count) || count <= priorCount ||
        !Number.isSafeInteger(points) || points <= priorPoints || points > 127) {
      throw new Error('INVALID_CREATOR_SALARY_TIERS')
    }
    if (distinctApprovedCount >= count) selectedPoints = points
    priorCount = count
    priorPoints = points
  }
  const theoreticalPoints = BigInt(selectedPoints)
  const remainingUnits = capUnits > alreadyEarnedUnits ? capUnits - alreadyEarnedUnits : BigInt(0)
  // Salary is a whole-point source. Never borrow or roll commission fractions into it.
  const remainingPoints = remainingUnits / UNITS_PER_POINT
  const effectivePoints = remainingPoints < theoreticalPoints ? remainingPoints : theoreticalPoints
  return {
    theoreticalPoints,
    effectivePoints,
    effectiveUnits: effectivePoints * UNITS_PER_POINT,
    excludedPoints: theoreticalPoints - effectivePoints,
  }
}
