import { compareCheckInMonths, parseCheckInDateKey } from '@/lib/checkin-history'

export type RegistrationPrescriptionStatus = 'available' | 'claimed' | 'unavailable' | 'unknown'

export function registrationDateLabel(dateKey: string) {
  const date = parseCheckInDateKey(dateKey)
  if (!date) return { label: dateKey, weekday: '' }
  const day = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay()
  return { label: date.year + '年' + date.month + '月' + date.day + '日', weekday: '星期' + '日一二三四五六'[day] }
}

export function countRegistrationMonth(dateKeys: readonly string[], todayKey: string) {
  const month = parseCheckInDateKey(todayKey)
  if (!month) return null
  return new Set(dateKeys.filter((key) => {
    const date = parseCheckInDateKey(key)
    return !!date && key <= todayKey && compareCheckInMonths(date, month) === 0
  })).size
}

export function registrationPrescriptionStatus(data?: { hasDrawn?: unknown; remainingCount?: unknown } | null): RegistrationPrescriptionStatus {
  if (!data) return 'unknown'
  if (data.hasDrawn === true) return 'claimed'
  if (typeof data.remainingCount !== 'number') return 'unknown'
  return data.remainingCount > 0 ? 'available' : 'unavailable'
}
