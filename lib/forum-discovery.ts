import { appendMissingDefaultForumBoards, BARD_BOARD_SLUG, getForumBoardDisplayName } from '@/lib/boards'

export const FORUM_DISCOVERY_PAGE_SIZE = 12
export const FORUM_DISCOVERY_MIN_PAGE_SIZE = 8
export const FORUM_DISCOVERY_MAX_PAGE_SIZE = 20
export const FORUM_DISCOVERY_RECENT_RECOMMENDATION_LIMIT = 60
export const FORUM_DISCOVERY_SEEN_LIMIT = 500
export const FORUM_RECOMMENDATION_KEYSET = 'keyset-v2'
export const FORUM_PRESENTATION_MODE_STORAGE_KEY = 'forum-presentation-mode'
export const FORUM_FISH_MINIMAL_STORAGE_KEY = 'forum-fish-minimal'

export type ForumDiscoveryMode = 'recommend' | 'latest' | 'hot' | 'friends'
export type ForumPresentationMode = 'xiaochenshu' | 'fish'

export type ForumDiscoveryTab = { value: string; label: string }

export function buildForumDiscoveryTabs(boards: ReadonlyArray<{ slug: string; name: string; isAnnouncement?: boolean }>): ForumDiscoveryTab[] {
  const configuredBoards = appendMissingDefaultForumBoards(boards)
  const announcement = configuredBoards.find((board) => ('isAnnouncement' in board && board.isAnnouncement) || board.slug === 'announcements')
  const bard = configuredBoards.find((board) => board.slug === BARD_BOARD_SLUG)
  const otherBoards = configuredBoards.filter((board) => board !== announcement && board !== bard)
  return [
    { value: 'all', label: '全部' },
    { value: announcement?.slug || 'announcements', label: '公告区' },
    ...(bard ? [{ value: bard.slug, label: getForumBoardDisplayName(bard) }] : []),
    { value: 'recommend', label: '推荐' },
    { value: 'latest', label: '最新' },
    { value: 'hot', label: '热门' },
    ...otherBoards.map((board) => ({ value: board.slug, label: getForumBoardDisplayName(board) })),
  ]
}

export function parseForumDiscoveryMode(value: unknown): ForumDiscoveryMode | null {
  if (value === undefined) return 'recommend'
  return value === 'recommend' || value === 'latest' || value === 'hot' || value === 'friends' ? value : null
}

export function parseForumPresentationMode(value: unknown): ForumPresentationMode {
  return value === 'fish' ? 'fish' : 'xiaochenshu'
}

export function parseForumDiscoveryLimit(value: unknown) {
  if (value === undefined) return FORUM_DISCOVERY_PAGE_SIZE
  if (typeof value !== 'number' || !Number.isInteger(value)) return null
  if (value < FORUM_DISCOVERY_MIN_PAGE_SIZE || value > FORUM_DISCOVERY_MAX_PAGE_SIZE) return null
  return value
}

export type ForumDiscoveryCover = {
  url: string
  candidates?: string[]
  width: number | null
  height: number | null
  mediaType?: 'IMAGE' | 'VIDEO' | 'LIVE_PHOTO'
  durationMs?: number
  videoUrl?: string | null
}

export type ForumDiscoveryMedia = {
  id: string
  type: 'IMAGE' | 'VIDEO' | 'LIVE_PHOTO'
  url: string
  thumbnail: string | null
  width: number | null
  height: number | null
  sortOrder: number
  videoUrl?: string | null
}

export type ForumDiscoverySticker = {
  url: string
  type: 'STATIC' | 'GIF'
}

export type ForumDiscoveryMediaSummary = {
  imageCount: number
  gifCount: number
  videoCount: number
}

export type ForumDiscoveryPost = {
  id: string
  title: string
  contentPreview: string
  contentImages: string[]
  ipRegion: string | null
  viewCount: number
  likeCount: number
  favoriteCount: number
  replyCount: number
  isPinned: boolean
  activityPinned?: boolean
  isFeatured: boolean
  activity?: {
    id: string
    type: string
    title: string
    startsAt: string | null
    endsAt: string | null
    rewardGrantMode: 'IMMEDIATE' | 'SCHEDULED'
    rewardGrantAt: string | null
    rewardPoints: number | null
    rewardBadgeCount: number
    coverUrl?: string | null
  } | null
  createdAt: string
  publishedAt?: string | null
  isArtisticTextCover?: boolean
  updatedAt: string
  expiresAt: string | null
  topics: Array<{ id: string; name: string }>
  likedByMe: boolean
  favoritedByMe: boolean
  media: ForumDiscoveryMedia[]
  sticker: ForumDiscoverySticker | null
  mediaSummary: ForumDiscoveryMediaSummary
  board: { name: string; slug: string }
  author: {
    id: string
    uid: number
    nickname: string
    displayName: string
    avatarUrl: string | null
    level: number
    equippedBadges?: import('@/lib/badge-types').EquippedBadgeView[]
    equippedBadge?: import('@/lib/badge-types').EquippedBadgeView | null
  }
  cover: ForumDiscoveryCover | null
}

export type ForumDiscoveryResponse = {
  posts: ForumDiscoveryPost[]
  boards: Array<{
    id: string
    name: string
    slug: string
    description: string | null
    postCount: number
    isAnnouncement: boolean
  }>
  selectedBoard: { id: string; name: string; slug: string; isAnnouncement: boolean } | null
  nextCursor: string | null
  feedSeed: string | null
  hasMore: boolean
  permissions: { canCreatePost: boolean; canCreateAnnouncement: boolean }
  mode: ForumDiscoveryMode
  trendingTopics: Array<{ id: string; name: string; isOfficial: boolean; participantCount: number; postCount: number; score: number; coverImage: string | null }>
}

/**
 * Append discovery results without changing the identity or position of an
 * already-rendered post. A later page may repeat an id because of a cursor
 * boundary or a recommendation exclusion fallback; that duplicate must not
 * replace the object currently backing the visible card.
 */
export function appendUniqueDiscoveryPosts<T extends { id: string }>(
  current: ReadonlyArray<T>,
  incoming: ReadonlyArray<T>,
  reset = false,
) {
  const next = reset ? [] : [...current]
  const knownIds = new Set(next.map((post) => post.id))
  for (const post of incoming) {
    if (knownIds.has(post.id)) continue
    knownIds.add(post.id)
    next.push(post)
  }
  return next
}

export function normalizeDiscoveryIds(values: unknown, max = FORUM_DISCOVERY_SEEN_LIMIT) {
  if (!Array.isArray(values)) return []
  return [...new Set(values
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter((value) => value.length > 0 && value.length <= 80)
    .slice(0, max))]
}

export function mergeRecentRecommendedPostIds(
  current: ReadonlyArray<string> = [],
  incoming: ReadonlyArray<string> = [],
  max = FORUM_DISCOVERY_RECENT_RECOMMENDATION_LIMIT,
) {
  return [...new Set([...incoming, ...current])]
    .filter((value) => typeof value === 'string' && value.length > 0)
    .slice(0, max)
}

export function stableRecommendationWeight(feedSeed: string, postId: string) {
  let hash = 2166136261
  const value = `${feedSeed}:${postId}`
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0) / 4_294_967_296
}

/**
 * The list is always a 4:3 box. Tall images are cropped, while images that
 * are materially wider than 4:3 are contained so the original is not cut.
 */
/** List-only aspect; known dimensions reserve height before the image loads.
 * Do not use for the post detail or rewrite the original source URL. */
export function getForumDiscoveryCoverRatio(width?: number | null, height?: number | null) {
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0) return 4 / 3
  return Math.min(16 / 9, Math.max(2 / 3, width / height))
}

export function getForumDiscoveryCoverFit(width: number | null | undefined, height: number | null | undefined): 'cover' | 'contain' {
  if (!width || !height || width <= 0 || height <= 0) return 'cover'
  return width / height > 1.45 ? 'contain' : 'cover'
}

export function selectRecommendationRows<T extends { id: string; author: { id: string } }>(
  rows: readonly T[],
  seenPostIds: ReadonlySet<string> = new Set(),
  seenAuthorIds: ReadonlySet<string> = new Set(),
  limit = FORUM_DISCOVERY_PAGE_SIZE,
  excludedPostIds: ReadonlySet<string> = new Set(),
) {
  const nextPosts = new Set(seenPostIds)
  const nextAuthors = new Set(seenAuthorIds)
  const selected: T[] = []
  for (const row of rows) {
    if (nextPosts.has(row.id) || excludedPostIds.has(row.id) || nextAuthors.has(row.author.id)) continue
    selected.push(row)
    nextPosts.add(row.id)
    nextAuthors.add(row.author.id)
    if (selected.length >= limit) break
  }
  return { rows: selected, seenPostIds: nextPosts, seenAuthorIds: nextAuthors }
}
