export const badgeReviewTimeZone = 'Asia/Shanghai'
const monthFormat = new Intl.DateTimeFormat('en', { timeZone: badgeReviewTimeZone, month: 'numeric' })

export function badgeReviewMonth(date: Date) {
  return Number(monthFormat.format(date))
}

export function summarizeBadgeReviewMonths(dates: readonly Date[], now: Date) {
  const months = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, count: 0 }))
  for (const date of dates) months[badgeReviewMonth(date) - 1].count += 1
  return {
    months,
    calendarMonth: months[badgeReviewMonth(now) - 1],
    mostActiveMonth: months.reduce((best, row) => row.count > best.count ? row : best),
  }
}