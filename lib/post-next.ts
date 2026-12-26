import { normalizePostReturnTo } from './post-navigation'

export const POST_NEXT_MAX_CANDIDATES = 48
export const POST_NEXT_MAX_CAPTURED_IDS = 500

export function publicListSource(source: string | null | undefined) {
  const normalized = normalizePostReturnTo(source)
  if (!normalized) return null
  const url = new URL(normalized, 'https://ecfc.internal')
  return ['/', '/forum', '/search', '/trending'].includes(url.pathname) ? url : null
}

export function normalizeNextPostIds(value: unknown, max = POST_NEXT_MAX_CANDIDATES): string[] | null {
  if (!Array.isArray(value) || value.length > max
    || value.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(id))) return null
  return [...new Set(value as string[])]
}

export function idsAfterPost(ids: readonly string[], current: string) {
  const index = ids.indexOf(current)
  return index < 0 ? null : ids.slice(index + 1)
}

/** Preserve source order, regardless of how the database returns the matching IDs. */
export function firstVisibleNextId(ids: readonly string[], visibleIds: readonly string[]) {
  const visible = new Set(visibleIds)
  return ids.find(id => visible.has(id)) ?? null
}

export function forumNextMode(source: URL, legacyFish: boolean) {
  const board = source.searchParams.get('board') || ''
  const query = source.searchParams.get('query') || ''
  const sort = source.searchParams.get('sort')
  if (sort === 'friends' && !legacyFish) return 'friends'
  if (board || query) return 'latest'
  return sort === 'latest' ? 'latest' : sort === 'hot' ? 'hot' : 'recommend'
}
