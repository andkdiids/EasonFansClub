import starts from './month-starts-2024-2039.json'

// Source: Hong Kong Observatory, Gregorian-Lunar Calendar Conversion Table
// https://www.hko.gov.hk/en/gts/time/conversion.htm
// Extracted first day of each lunar month, 2024-2039. A date requires
// both its containing month start and the next month boundary; no ICU fallback.
const DAY_MS = 86400000
function dayKey(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const day = Date.parse(value + 'T00:00:00Z')
  if (!Number.isFinite(day) || new Date(day).toISOString().slice(0,10) !== value) return null
  return day / DAY_MS
}
const months = starts.map(row => {
  const start = dayKey(row.date)
  if(start===null) throw Error('INVALID_LUNAR_TABLE_DATE')
  return { ...row, start }
})
type Month = typeof months[number]

export type LunarBirthdayParts = { lunarBirthMonth: number | null; lunarBirthDay: number | null; lunarBirthIsLeap: boolean | null }
const fields = ['lunarBirthMonth','lunarBirthDay','lunarBirthIsLeap'] as const
export function parseLunarBirthdayPatch(value: Record<string,unknown>): LunarBirthdayParts | undefined {
  if (!fields.some(field=>Object.prototype.hasOwnProperty.call(value,field))) return undefined
  if (!fields.every(field=>Object.prototype.hasOwnProperty.call(value,field))) throw Error('INVALID_LUNAR_BIRTHDAY')
  const {lunarBirthMonth:m,lunarBirthDay:d,lunarBirthIsLeap:leap}=value
  if(m===null && d===null && leap===null) return {lunarBirthMonth:null,lunarBirthDay:null,lunarBirthIsLeap:null}
  if(typeof m!=='number'|| !Number.isInteger(m)||m<1||m>12||typeof d!=='number'|| !Number.isInteger(d)||d<1||d>30||typeof leap!=='boolean') throw Error('INVALID_LUNAR_BIRTHDAY')
  return {lunarBirthMonth:m,lunarBirthDay:d,lunarBirthIsLeap:leap}
}
export function lunarCalendarDate(dateKey: string) {
  const date=dayKey(dateKey)
  if(date===null) return null
  let low=0, high=months.length-1
  while(low<=high){ const mid=(low+high)>>1; if(months[mid].start<=date)low=mid+1;else high=mid-1 }
  const current:Month|undefined=months[high], next:Month|undefined=months[high+1]
  if(!current||!next||date>=next.start)return null
  const length=next.start-current.start
  if(length!==29 && length!==30)throw Error('INVALID_LUNAR_TABLE_BOUNDARY')
  return {year:current.year,month:current.month,leap:current.leap,day:date-current.start+1,length,hasFollowingLeapMonth:next.year===current.year&&next.month===current.month&&next.leap}
}

// Only for aggregate birthday count. A leap birthday uses its leap month when
// present in that year and the ordinary month otherwise. Day 30 of a short
// month is observed on day 29. No birthday award code uses this predicate.
export function lunarBirthdayCountFilter(dateKey:string) {
  const date=lunarCalendarDate(dateKey)
  if(!date)return null
  const days=date.day===29&&date.length===29?[29,30]:[date.day]
  const leapFlags=date.leap?[true]:date.hasFollowingLeapMonth?[false]:[false,true]
  return { lunarBirthMonth:date.month, lunarBirthDay:{in:days}, lunarBirthIsLeap:{in:leapFlags} }
}
