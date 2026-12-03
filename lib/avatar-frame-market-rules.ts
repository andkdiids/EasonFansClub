/** Avatar-frame market arithmetic only. Sticker rules are deliberately independent. */
export const FRAME_MARKET_DEFAULTS = Object.freeze({ price30: 74, price60: 127, revenueBasisPoints: 150, monthlyCapUnits: 1874000n, renewalWindowMs: 72 * 3600000 })
const DAY = 86400000
const OFFSET = 8 * 3600000
function validDate(date: Date) { if (!Number.isFinite(date.getTime())) throw new Error('INVALID_SERVER_TIME') }
function units(value: bigint) { if (value < 0n) throw new Error('NEGATIVE_REVENUE') }
export function frameRevenue(price: number, alreadyEarnedUnits: bigint) {
  if (!Number.isSafeInteger(price) || price <= 0) throw new Error('INVALID_PRICE')
  units(alreadyEarnedUnits)
  const theoretical = BigInt(price) * 15n // price * 1.5% * 1000; exact integer units
  const remaining = FRAME_MARKET_DEFAULTS.monthlyCapUnits > alreadyEarnedUnits ? FRAME_MARKET_DEFAULTS.monthlyCapUnits - alreadyEarnedUnits : 0n
  const effective = theoretical < remaining ? theoretical : remaining
  return { theoretical, effective, excluded: theoretical - effective }
}
export function frameRenewalExpiry(now: Date, current: { permanent: boolean; expiresAt: Date | null }, days: 30 | 60) {
  validDate(now)
  if (days !== 30 && days !== 60) throw new Error('INVALID_DURATION')
  if (current.permanent) throw new Error('PERMANENT_OWNERSHIP')
  if (current.expiresAt) validDate(current.expiresAt)
  const expiry = current.expiresAt?.getTime() ?? 0
  if (expiry - now.getTime() > FRAME_MARKET_DEFAULTS.renewalWindowMs) throw new Error('RENEWAL_TOO_EARLY')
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
  if (carryUnits >= 1000n) throw new Error('INVALID_FRACTIONAL_CARRY')
  const total = pendingUnits + carryUnits
  return { payable: total / 1000n, carry: total % 1000n }
}
