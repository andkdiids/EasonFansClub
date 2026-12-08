import { createNavigationMemory } from './navigation-memory'
import { POST_RETURN_VISIT_MAX_AGE_MS } from './post-return-visit'
import type { ForumDiscoveryPost, ForumDiscoveryResponse } from './forum-discovery'

export type DiscoverySession = {
  posts: ForumDiscoveryPost[]
  boards: ForumDiscoveryResponse['boards']
  trendingTopics: ForumDiscoveryResponse['trendingTopics']
  permissions: ForumDiscoveryResponse['permissions']
  hasMore: boolean
  nextCursor: string | null
  feedSeed?: string | null
  seenPostIds: string[]
  seenAuthorIds: string[]
  recentRecommendedPostIds?: string[]
  savedAt?: number
}

export const forumNavigationMemory = createNavigationMemory<DiscoverySession>({
  ttlMs: POST_RETURN_VISIT_MAX_AGE_MS, maxEntries: 8, maxBytes: 1_000_000,
})

export function clearLegacyForumSnapshots(storage: SessionStorageLike | null = defaultSessionStorage()) {
  if (!storage) return
  try {
    const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i))
    for (const key of keys) {
      if (key?.startsWith(FORUM_DISCOVERY_SESSION_PREFIX) || key === 'forum-discovery-recent-recommendations') storage.removeItem(key)
    }
  } catch { /* optional storage */ }
}

// Client-side cache coordination for the Xiaochenshu forum discovery feed.
//
// The /forum feed (ForumDiscoveryHome) restores each board's rows from a
// sessionStorage snapshot (forum-discovery-session:<path>?<query>) for up to
// DISCOVERY_SESSION_MAX_AGE_MS and, while a snapshot is fresh, does not touch
// the network. After a post is moved to another board (分区/板块) those stale
// snapshots are exactly what keep the old board listing alive.
//
// This module is the single coordination point:
//   - notifyForumDiscoveryFeedChanged() evicts every affected snapshot and
//     notifies any mounted feed instance so it refreshes right away.
//   - The pure helpers are shared with tests.

export const FORUM_DISCOVERY_SESSION_PREFIX = 'forum-discovery-session:'
export const FORUM_DISCOVERY_FEED_CHANGED_EVENT = 'ecfc:forum-discovery-feed-changed'

export type ForumDiscoveryFeedChangeDetail = {
  postId: string
  /** Old board slug (null/undefined when unknown). */
  boardFrom?: string | null
  /** New board slug (null/undefined when unknown). */
  boardTo?: string | null
  /** A deleted post can appear in every board snapshot. */
  allBoards?: boolean
}

export type SessionStorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

/** Extract the `board` query param out of a forum discovery session key. */
export function forumFeedSessionBoardParam(sessionKey: string): string | null {
  const separator = sessionKey.indexOf('?')
  if (separator < 0) return null
  try {
    return new URLSearchParams(sessionKey.slice(separator + 1)).get('board')
  } catch {
    return null
  }
}

/**
 * Whether a stored feed session must be dropped after a post moved boards.
 * Board-less sessions (latest / 全部 / recommend) can contain the post, and
 * both the old and the new board sessions are affected.
 */
export function shouldEvictForumFeedSession(
  boardParam: string | null,
  boardFrom?: string | null,
  boardTo?: string | null,
): boolean {
  const noBoard = boardParam === null || boardParam === '' || boardParam === 'all'
  if (noBoard) return true
  if (boardFrom && boardFrom === boardParam) return true
  if (boardTo && boardTo === boardParam) return true
  return false
}

/**
 * Remove stale forum feed snapshots whose board scope may contain the moved
 * post. Runs regardless of whether a feed component is currently mounted so a
 * later back-navigation can never restore the old board row.
 */
export function evictForumDiscoveryFeedSessions(
  detail: ForumDiscoveryFeedChangeDetail,
  storage: SessionStorageLike,
): number {
  // Collect keys before deleting: sessionStorage is an indexed list and
  // deleting while iterating by index silently skips entries.
  const keys: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key) keys.push(key)
  }
  let removed = 0
  for (const key of keys) {
    if (!key.startsWith(FORUM_DISCOVERY_SESSION_PREFIX)) continue
    const boardParam = forumFeedSessionBoardParam(key)
    if (!shouldEvictForumFeedSession(boardParam, detail.boardFrom, detail.boardTo)) continue
    storage.removeItem(key)
    removed += 1
  }
  return removed
}

/** Remove one deleted post from every cached discovery page. */
export function removePostFromDiscoveryFeedSessions(postId: string, storage: SessionStorageLike): number {
  const keys: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key?.startsWith(FORUM_DISCOVERY_SESSION_PREFIX)) keys.push(key)
  }
  let removed = 0
  for (const key of keys) {
    try {
      const raw = storage.getItem(key)
      if (!raw) continue
      const session = JSON.parse(raw) as { posts?: Array<{ id?: string }>; [key: string]: unknown }
      if (!Array.isArray(session.posts)) continue
      const posts = session.posts.filter((post) => post?.id !== postId)
      if (posts.length === session.posts.length) continue
      storage.setItem(key, JSON.stringify({ ...session, posts }))
      removed += session.posts.length - posts.length
    } catch {
      // Ignore malformed snapshots; server data remains authoritative.
    }
  }
  return removed
}

export function notifyForumDiscoveryPostDeleted(postId: string): void {
  forumNavigationMemory.invalidate(() => true)
  const storage = defaultSessionStorage()
  if (storage) removePostFromDiscoveryFeedSessions(postId, storage as SessionStorageLike)
  if (typeof window === 'undefined' || !window.dispatchEvent) return
  window.dispatchEvent(new CustomEvent<ForumDiscoveryFeedChangeDetail>(FORUM_DISCOVERY_FEED_CHANGED_EVENT, { detail: { postId, allBoards: true } }))
}

function defaultSessionStorage(): SessionStorageLike | null {
  try { return typeof window === 'undefined' ? null : window.sessionStorage } catch { return null }
}

/**
 * Called by the post editor after a successful save that moved the post to
 * another board. Evicts affected feed snapshots and pings live feed instances.
 */
export function notifyForumDiscoveryFeedChanged(detail: ForumDiscoveryFeedChangeDetail): void {
  forumNavigationMemory.invalidate((key) => detail.allBoards === true || shouldEvictForumFeedSession(forumFeedSessionBoardParam(key), detail.boardFrom, detail.boardTo))
  const storage = defaultSessionStorage()
  if (storage) evictForumDiscoveryFeedSessions(detail, storage)
  if (typeof window === 'undefined' || !window.dispatchEvent) return
  window.dispatchEvent(new CustomEvent<ForumDiscoveryFeedChangeDetail>(FORUM_DISCOVERY_FEED_CHANGED_EVENT, { detail }))
}

/** Whether a currently shown feed (its URL board param) may contain the moved post. */
export function forumFeedAffectedByChange(
  currentBoardParam: string,
  detail: ForumDiscoveryFeedChangeDetail,
): boolean {
  if (detail.allBoards) return true
  const noBoard = currentBoardParam === '' || currentBoardParam === 'all'
  if (noBoard) return true
  if (detail.boardFrom && detail.boardFrom === currentBoardParam) return true
  if (detail.boardTo && detail.boardTo === currentBoardParam) return true
  return false
}
