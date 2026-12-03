export const PROFILE_POST_GROUP_UNGROUPED = '__ungrouped__'
export const MAX_PROFILE_POST_GROUPS = 20
export const MAX_PROFILE_POST_GROUP_NAME_LENGTH = 20
export const MAX_PROFILE_POST_GROUP_BATCH = 100

export type ProfilePostGroupView = {
  id: string
  name: string
  sortOrder: number
  /** 服务端按访问者可见性解析后的封面地址；无权查看首图时为 null。 */
  coverUrl?: string | null
  /** 当前访问者有权查看的合集帖子数；不暴露全量数量。 */
  postCount?: number
}

export function normalizeProfilePostGroupName(value: unknown) {
  if (typeof value !== 'string') return null
  const name = value.trim()
  if (!name || name.length > MAX_PROFILE_POST_GROUP_NAME_LENGTH) return null
  return name
}

export function isProfilePostGroupDirection(value: unknown): value is 'up' | 'down' {
  return value === 'up' || value === 'down'
}

export function normalizeBatchPostIds(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PROFILE_POST_GROUP_BATCH) return null
  const ids = value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
  if (ids.length !== value.length || new Set(ids).size !== ids.length) return null
  return ids
}
