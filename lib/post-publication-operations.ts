export const POST_PUBLICATION_RETRY_LIMIT = 8
// Keep the existing FAILED status, but move isolated tasks outside the due index range.
export const POST_PUBLICATION_ISOLATED_AT = new Date('9999-12-31T00:00:00.000Z')
export const POST_PUBLICATION_ADMIN_PATH = '/admin/posts/publication-events'

export const POST_PUBLICATION_STAGES = {
  DATABASE: '发布后的数据与发帖奖励',
  ACHIEVEMENTS: '成就更新',
  BADGES: '勋章检查',
  FRAMES: '头像框奖励检查',
  COMPLETE: '保存处理结果',
  UNKNOWN: '发布后任务（旧记录未标注环节）',
} as const
export type PostPublicationStage = keyof typeof POST_PUBLICATION_STAGES

export function isPublicationDatabaseBusy(message: string) {
  return /Unable to start a transaction in the given time|Timed out fetching a new connection from the connection pool|\bP2024\b/i.test(message)
}

export function readPublicationFailure(lastError: string | null) {
  const raw = lastError || ''
  const match = /^\[(DATABASE|ACHIEVEMENTS|FRAMES|BADGES|COMPLETE)\] ([\s\S]*)/.exec(raw)
  const stage = (match?.[1] || 'UNKNOWN') as PostPublicationStage
  const technical = match?.[2] || raw
  return { stage, technical, friendly: isPublicationDatabaseBusy(technical) ? '数据库繁忙，未能及时开启事务。'
    : raw ? '此环节处理失败，请查看详情。' : '' }
}

export function publicationRetryDelay(attempts: number, databaseBusy = false) {
  const exponent = Math.min(6, Math.max(0, attempts - 1))
  return Math.min(60 * 60 * 1000, (databaseBusy ? 120_000 : 60_000) * (2 ** exponent))
}

export function publicationFailureAvailableAt(now: Date, attempts: number, technical: string) {
  const brokenData = /POST_PUBLICATION_EVENT_MISSING_OR_CANCELLED|\bP2021\b|\bP2022\b|\bP2003\b/.test(technical)
  return attempts >= POST_PUBLICATION_RETRY_LIMIT || brokenData
    ? POST_PUBLICATION_ISOLATED_AT : new Date(now.getTime() + publicationRetryDelay(attempts, isPublicationDatabaseBusy(technical)))
}

export function isPublicationIsolated(availableAt: Date) {
  return availableAt.getTime() >= POST_PUBLICATION_ISOLATED_AT.getTime()
}
