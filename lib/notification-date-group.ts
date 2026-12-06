const notificationDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function notificationDateGroup(createdAt: Date | string, now: number): 'today' | 'yesterday' | 'older' {
  const created = new Date(createdAt)
  if (!Number.isFinite(created.getTime())) return 'older'
  const day = notificationDay.format(created)
  if (day === notificationDay.format(now)) return 'today'
  if (day === notificationDay.format(now - 86_400_000)) return 'yesterday'
  return 'older'
}
