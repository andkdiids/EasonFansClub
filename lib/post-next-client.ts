import { forumNavigationMemory, type DiscoverySession } from './forum-discovery-session'
import {
  appendUniqueDiscoveryPosts, FORUM_DISCOVERY_PAGE_SIZE, FORUM_DISCOVERY_SEEN_LIMIT,
  FORUM_RECOMMENDATION_KEYSET, mergeRecentRecommendedPostIds, type ForumDiscoveryResponse,
} from './forum-discovery'
import { forumNextMode, idsAfterPost, normalizeNextPostIds, POST_NEXT_MAX_CANDIDATES, publicListSource } from './post-next'
import { getPostBrowsingVisit, recordPostNextBatch, POST_RETURN_VISIT_MAX_AGE_MS } from './post-return-visit'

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
  let lastCheckedId = visit.nextScan?.postId === input.postId ? visit.nextScan.lastCheckedId : null
  let batchBudget = 4
  let pageBudget = 2
  function remaining(ids: readonly string[]) {
    const after = idsAfterPost(ids, input.postId) ?? []
    const index = lastCheckedId ? after.indexOf(lastCheckedId) : -1
    return after.slice(index + 1)
  }
  async function checkBatch(ids: readonly string[], legacyFish = false) {
    if (batchBudget-- <= 0) throw new Error('NEXT_FEED_RETRY')
    const batch = ids.slice(0, POST_NEXT_MAX_CANDIDATES)
    const next = await requestNext(input, batch, source!, legacyFish)
    if (input.signal.aborted) throw new Error('STALE_ACCOUNT_VIEW')
    if (next === null && batch.length) {
      lastCheckedId = batch[batch.length - 1]
      recordPostNextBatch(input.scope, input.postId, lastCheckedId)
    }
    return next
  }

  if (source.pathname === '/forum') {
    const generation = forumNavigationMemory.generationFor(input.scope)
    const key = 'return:forum-discovery-session:' + source.pathname + source.search
    const matching = [key, key + ':legacy-fish'].map(key => ({
      key, session: forumNavigationMemory.get(input.scope, key),
    })).find(entry => entry.session?.posts.some(post => post.id === input.postId))
    if (matching?.session) {
      const legacyFish = matching.key.endsWith(':legacy-fish')
      let session = matching.session
      // Both candidate batches and cursor pages are bounded per click. Resume
      // from the last proven unavailable ID on a manual retry, not the start.
      for (;;) {
        const ids = remaining(session.posts.map(post => post.id))
        if (ids.length) {
          const next = await checkBatch(ids, legacyFish)
          if (next) return next
          continue
        }
        if (!session.hasMore || !session.nextCursor) return null
        if (pageBudget-- <= 0) throw new Error('NEXT_FEED_RETRY')
        session = await pageForum(source, legacyFish, session, input.signal)
        if (input.signal.aborted || generation !== forumNavigationMemory.generationFor(input.scope)) throw new Error('STALE_ACCOUNT_VIEW')
        forumNavigationMemory.put(input.scope, generation, matching.key, session, Date.now(), POST_RETURN_VISIT_MAX_AGE_MS)
      }
    }
  }
  if (visit.listPostIds.includes(input.postId)) {
    for (;;) {
      const ids = remaining(visit.listPostIds)
      if (!ids.length) return null
      const next = await checkBatch(ids)
      if (next) return next
    }
  }
  return requestNext(input)
}
