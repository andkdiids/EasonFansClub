import { getShanghaiWeekKey } from './community-rewards'
import { parseBeijingDate } from './checkin'

export type ShunPackQuota = { weekKey: string; weeklyLimit: number; purchased: number; remaining: number }

export function shunPackWeek(now: Date) {
  const weekKey = getShanghaiWeekKey(now)
  const start = parseBeijingDate(weekKey)
  if (!start) throw new RangeError('INVALID_SHUN_PACK_WEEK')
  return { weekKey, start, end: new Date(start.getTime() + 7 * 86_400_000) }
}
