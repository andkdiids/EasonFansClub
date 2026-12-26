import { forumNavigationMemory, type DiscoverySession } from './forum-discovery-session'
import {
  appendUniqueDiscoveryPosts, FORUM_DISCOVERY_PAGE_SIZE, FORUM_DISCOVERY_SEEN_LIMIT,
  FORUM_RECOMMENDATION_KEYSET, mergeRecentRecommendedPostIds, type ForumDiscoveryResponse,
} from './forum-discovery'
import { forumNextMode, idsAfterPost, normalizeNextPostIds, POST_NEXT_MAX_CANDIDATES, publicListSource } from './post-next'
import { getPostBrowsingVisit, POST_RETURN_VISIT_MAX_AGE_MS } from './post-return-visit'

type Input = { postId: string; scope: string; signal: AbortSignal }

async function requestNext({ postId, scope, signal }: Input, candidates?: string[], source?: URL, legacyFish = false) {
  const response = await fetch('/api/posts/' + encodeURIComponent(postId) + '/next', {
    method: 'POST', cache: 'no-store', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ scope, candidates, source: source ? source.pathname + source.search : undefined, legacyFish }),
  })
  if (!response.ok) throw new Error('NEXT_POST_UNAVAILABLE')
  const result = await response.json()
  if (result.nextId !== null && (normalizeNextPostIds([result.nextId]) === null || result.nextId === postId
    || (candidates !== undefined && !candidates.includes(result.nextId)))) throw new Error('INVALID_NEXT_POST')
  return result.nextId as string | null
}

async function pageForum(source: URL, legacyFish: boolean, session: DiscoverySession, signal: AbortSignal) {
  const mode = forumNextMode(source, legacyFish)
  const response = await fetch('/api/forum/discover', {
    method: 'POST', cache: 'no-store', credentials: 'same-origin', signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      mode, board: source.searchParams.get('board') || null, query: source.searchParams.get('query') || '',
      limit: FORUM_DISCOVERY_PAGE_SIZE, cursor: session.nextCursor, feedSeed: session.feedSeed,
      includeTopics: false,
      recommendationPaging: mode === 'recommend' && session.nextCursor?.startsWith('r2|') ? FORUM_RECOMMENDATION_KEYSET : undefined,
      seenPostIds: mode === 'recommend' ? session.seenPostIds.slice(-FORUM_DISCOVERY_SEEN_LIMIT) : [],
      seenAuthorIds: mode === 'recommend' ? session.seenAuthorIds.slice(-FORUM_DISCOVERY_SEEN_LIMIT) : [],
      recentRecommendedPostIds: mode === 'recommend' ? session.recentRecommendedPostIds ?? [] : [],
    }),
  })
  if (!response.ok) throw new Error('NEXT_FEED_UNAVAILABLE')
  const payload: ForumDiscoveryResponse = await response.json()
  if (!Array.isArray(payload.posts) || payload.mode !== mode
    || (mode === 'recommend' && payload.feedSeed !== session.feedSeed)
    || (payload.hasMore && (!payload.nextCursor || payload.nextCursor === session.nextCursor))) throw new Error('NEXT_FEED_NO_PROGRESS')
  const incoming = payload.posts.filter(post => !session.seenPostIds.includes(post.id))
  if (payload.hasMore && !incoming.length) throw new Error('NEXT_FEED_NO_PROGRESS')
  return {
    ...session, posts: appendUniqueDiscoveryPosts(session.posts, incoming),
    boards: payload.boards, permissions: payload.permissions,
    nextCursor: payload.nextCursor, hasMore: payload.hasMore,
    seenPostIds: [...new Set([...session.seenPostIds, ...incoming.map(post => post.id)])],
    seenAuthorIds: [...new Set([...session.seenAuthorIds, ...incoming.map(post => post.author.id)])],
    recentRecommendedPostIds: mode === 'recommend' ? mergeRecentRecommendedPostIds(session.recentRecommendedPostIds, incoming.map(post => post.id)) : session.recentRecommendedPostIds,
  }
}

/** Only a real, same-tab captured visit is allowed to choose a list. A
 * returnTo parameter on a shared URL does not grant access to old snapshots. */
export async function findNextPost(input: Input): Promise<string | null> {
  const visit = getPostBrowsingVisit(input.scope)
  const source = publicListSource(visit?.source)
  if (!visit || !source) return requestNext(input)

  if (source.pathname === '/forum') {
    const generation = forumNavigationMemory.generationFor(input.scope)
    const key = 'return:forum-discovery-session:' + source.pathname + source.search
    const matching = [key, key + ':legacy-fish'].map(key => ({
      key, session: forumNavigationMemory.get(input.scope, key),
    })).find(entry => entry.session?.posts.some(post => post.id === input.postId))
    if (matching?.session) {
      const legacyFish = matching.key.endsWith(':legacy-fish')
      let session = matching.session
      let checked = 0
      // Bounded pages and strict cursor progress prevent retry loops.
      for (let page = 0; page < 3; page++) {
        const ids = idsAfterPost(session.posts.map(post => post.id), input.postId) ?? []
        const remaining = ids.slice(checked, checked + POST_NEXT_MAX_CANDIDATES)
        if (remaining.length) {
          const next = await requestNext(input, remaining, source, legacyFish)
          if (next) return next
          checked += remaining.length
          if (checked < ids.length) {
            if (page === 2) throw new Error('NEXT_FEED_RETRY')
            continue
          }
        }
        if (!session.hasMore || !session.nextCursor) return null
        if (page === 2) throw new Error('NEXT_FEED_RETRY')
        session = await pageForum(source, legacyFish, session, input.signal)
        if (input.signal.aborted || generation !== forumNavigationMemory.generationFor(input.scope)) throw new Error('STALE_ACCOUNT_VIEW')
        forumNavigationMemory.put(input.scope, generation, matching.key, session, Date.now(), POST_RETURN_VISIT_MAX_AGE_MS)
      }
      return null
    }
  }
  const ids = idsAfterPost(visit.listPostIds, input.postId)
  if (ids) return requestNext(input, ids.slice(0, POST_NEXT_MAX_CANDIDATES), source)
  return requestNext(input)
}
