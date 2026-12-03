/** Avatar-frame market arithmetic only. Sticker rules are deliberately independent. */
export const FRAME_MARKET_DEFAULTS = Object.freeze({ price30: 74, price60: 127, revenueBasisPoints: 150, monthlyCapUnits: BigInt(1874000), renewalWindowMs: 72 * 3600000 })
const DAY = 86400000
const OFFSET = 8 * 3600000
function validDate(date: Date) { if (!Number.isFinite(date.getTime())) throw new Error('INVALID_SERVER_TIME') }
function units(value: bigint) { if (value < BigInt(0)) throw new Error('NEGATIVE_REVENUE') }
export function frameRevenue(price: number, alreadyEarnedUnits: bigint, rule = { basisPoints: 150, capUnits: FRAME_MARKET_DEFAULTS.monthlyCapUnits }) {
  if (!Number.isSafeInteger(price) || price <= 0) throw new Error('INVALID_PRICE')
  units(alreadyEarnedUnits)
  if (!Number.isSafeInteger(rule.basisPoints) || rule.basisPoints < 0 || rule.basisPoints > 10000 || rule.basisPoints % 10 !== 0) throw new Error('UNSUPPORTED_REVENUE_PRECISION')
  units(rule.capUnits)
  const theoretical = BigInt(price) * BigInt(rule.basisPoints) / BigInt(10) // exact thousandths; configuration rejects sub-unit rounding
  const remaining = rule.capUnits > alreadyEarnedUnits ? rule.capUnits - alreadyEarnedUnits : BigInt(0)
  const effective = theoretical < remaining ? theoretical : remaining
  return { theoretical, effective, excluded: theoretical - effective }
}
export function frameRenewalExpiry(now: Date, current: { permanent: boolean; expiresAt: Date | null }, days: 30 | 60, renewalHours = 72) {
  validDate(now)
  if (days !== 30 && days !== 60) throw new Error('INVALID_DURATION')
  if (!Number.isSafeInteger(renewalHours) || renewalHours < 1 || renewalHours > 168) throw new Error('INVALID_RENEWAL_WINDOW')
  if (current.permanent) throw new Error('PERMANENT_OWNERSHIP')
  if (current.expiresAt) validDate(current.expiresAt)
  const expiry = current.expiresAt?.getTime() ?? 0
  if (expiry - now.getTime() > renewalHours * 3600000) throw new Error('RENEWAL_TOO_EARLY')
  return new Date(Math.max(now.getTime(), expiry) + days * DAY)
}
export function frameRevenueMonth(now: Date) { validDate(now); return new Date(now.getTime() + OFFSET).toISOString().slice(0, 7) }
export function completedFrameRevenueWeek(now: Date) {
  validDate(now)
  const shifted = new Date(now.getTime() + OFFSET)
  const monday = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) - ((shifted.getUTCDay() + 6) % 7) * DAY - OFFSET
  return { start: new Date(monday - 7 * DAY), end: new Date(monday), dueAt: new Date(monday + 10 * 60000) }
}
export function frameSettlementAmount(pendingUnits: bigint, carryUnits: bigint) {
  units(pendingUnits); units(carryUnits)
  if (carryUnits >= BigInt(1000)) throw new Error('INVALID_FRACTIONAL_CARRY')
  const total = pendingUnits + carryUnits
  return { payable: total / BigInt(1000), carry: total % BigInt(1000) }
}
