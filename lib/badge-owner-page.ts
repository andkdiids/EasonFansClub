export class BadgeOwnerFilterError extends Error {}

function dateBoundary(value: string | null, afterDay: boolean) {
  if (!value) return undefined
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new BadgeOwnerFilterError('日期格式无效')
  const day = new Date(value + 'T00:00:00.000Z')
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value) throw new BadgeOwnerFilterError('日期无效')
  return new Date(day.getTime() + ((afterDay ? 24 : 0) - 8) * 60 * 60 * 1000)
}

export function parseBadgeOwnerPage(query: URLSearchParams) {
  const start = dateBoundary(query.get('from'), false)
  const end = dateBoundary(query.get('through'), true)
  if (start && end && start >= end) throw new BadgeOwnerFilterError('开始日期不能晚于结束日期')
  const keyword = query.get('q')?.trim().slice(0, 80) || ''
  const candidateUid = /^\d+$/.test(keyword) ? Number(keyword) : Number.NaN
  const uid = Number.isSafeInteger(candidateUid) && candidateUid <= 2147483647 ? candidateUid : undefined
  const numericPage = Number(query.get('page'))
  return { start, end, keyword, uid, page: Number.isSafeInteger(numericPage) && numericPage > 0 ? Math.min(10_000, numericPage) : 1 }
}
