import { createNavigationMemory } from './navigation-memory'
import { POST_RETURN_VISIT_MAX_AGE_MS } from './post-return-visit'

export type ActivityType = '' | 'CHECKIN' | 'POST' | 'BADGE'
export type TimeFilter = 'today' | 'yesterday' | '7days' | 'custom'
export type FriendActivityFilters = {
  timeFilter: TimeFilter
  activityType: ActivityType
  customStart: string
  customEnd: string
  page: number
}

export type FriendActivity = {
  id: string
  mood: string | null
  moodType?: string | null
  moodEmoji?: string | null
  moodText?: string | null
  content: string | null
  type: 'CHECKIN' | 'POST' | 'BADGE'
  targetUrl: string | null
  createdAt: string
  actor: {
    id: string
    uid: number
    nickname: string
    displayName?: string | null
    friendRemark?: string | null
    equippedBadges?: import('./badge-types').EquippedBadgeView[]
    equippedBadge?: import('./badge-types').EquippedBadgeView | null
    avatarUrl: string | null
    profile: { displayName: string | null; avatarUrl: string | null } | null
  }
}
export type FriendActivityPagination = { page: number; limit: number; total: number; totalPages: number; hasPrevious: boolean; hasNext: boolean }

export const defaultFriendActivityFilters: FriendActivityFilters = {
  timeFilter: '7days', activityType: '', customStart: '', customEnd: '', page: 1,
}

export const friendActivityReturnMemory = createNavigationMemory<{
  activities: FriendActivity[]
  capturedAt?: number
  pagination: FriendActivityPagination
  filters: FriendActivityFilters
}>({ ttlMs: POST_RETURN_VISIT_MAX_AGE_MS, maxEntries: 4, maxBytes: 400_000 })

export function readFriendActivityFilters(params: Pick<URLSearchParams, 'get'>): FriendActivityFilters {
  const time = params.get('activityTime')
  const type = params.get('activityType')
  const date = (value: string | null) => value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : ''
  const page = Number(params.get('activityPage'))
  return {
    timeFilter: time === 'today' || time === 'yesterday' || time === 'custom' ? time : '7days',
    activityType: type === 'CHECKIN' || type === 'POST' || type === 'BADGE' ? type : '',
    customStart: date(params.get('activityFrom')),
    customEnd: date(params.get('activityTo')),
    page: Number.isSafeInteger(page) && page > 0 && page <= 100000 ? page : 1,
  }
}

export function friendActivityPostHref(target: string, location: string, filters?: FriendActivityFilters) {
  const origin = 'https://ecfc.internal'
  const detail = new URL(target, origin)
  if (detail.origin !== origin || !/^\/posts\/(?!new(?:\/|$))[^/]+\/?$/.test(detail.pathname)) return target
  const source = new URL(location, origin)
  if (source.origin !== origin || !['/friends', '/friends/activity'].includes(source.pathname)) return target
  if (filters) {
    const fields: Record<string, string> = {
      activityTime: filters.timeFilter === '7days' ? '' : filters.timeFilter,
      activityType: filters.activityType,
      activityFrom: filters.timeFilter === 'custom' ? filters.customStart : '',
      activityTo: filters.timeFilter === 'custom' ? filters.customEnd : '',
      activityPage: filters.page > 1 ? String(filters.page) : '',
    }
    for (const [key, value] of Object.entries(fields)) {
      if (value) source.searchParams.set(key, value)
      else source.searchParams.delete(key)
    }
  }
  detail.searchParams.set('returnTo', source.pathname + source.search + source.hash)
  return detail.pathname + detail.search + detail.hash
}
