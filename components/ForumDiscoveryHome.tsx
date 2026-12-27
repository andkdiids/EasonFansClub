'use client'

import Link from 'next/link'
import { observeFreshPublicBadgeEquipment, restoreWarmPublicBadgeEquipment } from '@/lib/public-badge-equipment-memory'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { bindForumPullRefresh, FORUM_PULL_REFRESH_THRESHOLD } from '@/lib/forum-pull-refresh'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ForumDesktopTrendingSearch } from '@/components/ForumDesktopTrendingSearch'
import desktopHeaderStyles from '@/components/ForumDesktopDiscoveryHeader.module.css'
import { ForumDiscoveryCard } from '@/components/ForumDiscoveryCard'
import { ForumDiscoveryMasonry } from '@/components/ForumDiscoveryMasonry'
import { isMobileForumTab, MOBILE_FORUM_TABS, type MobileForumTab, useForumDiscoverySwipe } from '@/components/ForumDiscoverySwipe'
import swipeStyles from '@/components/ForumDiscoverySwipe.module.css'
import { ForumFishModePostRow, type FishModeOpenOptions } from '@/components/ForumFishModePostRow'
import { ForumFishModePreview } from '@/components/ForumFishModePreview'
import { getPostProfileFishSource,getPostProfileReturn } from '@/lib/post-profile-return'
import {
  FORUM_DISCOVERY_FEED_CHANGED_EVENT,
  clearLegacyForumSnapshots,
  forumNavigationMemory,
  type DiscoverySession,
  forumFeedAffectedByChange,
  type ForumDiscoveryFeedChangeDetail,
} from '@/lib/forum-discovery-session'
import { useIsDesktopMediaQuery } from '@/lib/use-desktop-media-query'
import {
  buildForumDiscoveryTabs,
  appendUniqueDiscoveryPosts,
  FORUM_DISCOVERY_PAGE_SIZE,
  FORUM_DISCOVERY_SEEN_LIMIT,
  FORUM_RECOMMENDATION_KEYSET,
  FORUM_FISH_MINIMAL_STORAGE_KEY,
  FORUM_PRESENTATION_MODE_STORAGE_KEY,
  mergeRecentRecommendedPostIds,
  type ForumDiscoveryMode,
  type ForumDiscoveryPost,
  type ForumDiscoveryResponse,
  parseForumPresentationMode,
  type ForumPresentationMode,
} from '@/lib/forum-discovery'
import { postCreateHref, postDetailHref } from '@/lib/post-navigation'
import { getPostReturnVisit, POST_RETURN_VISIT_MAX_AGE_MS } from '@/lib/post-return-visit'
import { consumeSavedDraftForumReturn, markForumComposerSource } from '@/lib/post-draft-forum-return'

type DiscoveryRequest = {
  key: string
  controller: AbortController
  promise: Promise<void>
}

type WarmFeed = { scope: string; generation: number; controller: AbortController; promise: Promise<ForumDiscoveryResponse | null> }
type MobilePreviewData = { url: string; session: DiscoverySession; generation: number }

type HeaderTopics = ForumDiscoveryResponse['trendingTopics']
const EMPTY_HEADER_TOPICS: HeaderTopics = []
const PUBLIC_HEADER_TOPIC_TTL_MS = 30_000
// These viewer-independent topics never come from a feed snapshot.
const publicHeaderTopics = new Map<ForumPresentationMode, { topics: HeaderTopics; savedAt: number }>()

const ignorePreviewOpen = () => {}
const DISCOVERY_SKELETON_KEYS = ['one', 'two', 'three', 'four', 'five', 'six'] as const

function readFishPreviewId(hash: string) {
  const prefix = '#fish-post='
  if (!hash.startsWith(prefix)) return null
  try {
    const value = decodeURIComponent(hash.slice(prefix.length)).trim()
    return value || null
  } catch {
    return null
  }
}

function currentUrlWithoutFishPreview() {
  const url = new URL(window.location.href)
  url.hash = ''
  return `${url.pathname}${url.search}`
}

function requestForumDiscovery(init: RequestInit) {
  return fetch('/api/forum/discover', init)
}

export function ForumDiscoveryHome({ showDesktopRefresh = false, viewerScope, initialBoards = [] }: Readonly<{ showDesktopRefresh?: boolean; viewerScope: string; initialBoards?: ForumDiscoveryResponse['boards'] }>) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const isDesktop = useIsDesktopMediaQuery()
  const queryString = searchParams.toString()
  const discoveryReturnTo = `${pathname}${queryString ? `?${queryString}` : ''}`
  const boardValue = searchParams.get('board') || ''
  const query = searchParams.get('query') || ''
  const activeBoard = boardValue && boardValue !== 'all' ? boardValue : ''
  const requestedSort = searchParams.get('sort')
  const [presentationPreference, setPresentationPreference] = useState<ForumPresentationMode>('xiaochenshu')
  const presentationMode: ForumPresentationMode = isDesktop && presentationPreference === 'fish' ? 'fish' : 'xiaochenshu'
  const friendsActive = requestedSort === 'friends' && presentationMode !== 'fish'
  const [searchOpen, setSearchOpen] = useState(Boolean(searchParams.get('query')))
  const searchInputRef = useRef<HTMLInputElement>(null)
  const tabScroll = useRef(new Map<string, number>())
  const pendingTabScroll = useRef<{ url: string; y: number } | null>(null)
  const mode: ForumDiscoveryMode = friendsActive ? 'friends' : !boardValue && !query
    ? requestedSort === 'hot' ? 'hot' : requestedSort === 'latest' ? 'latest' : 'recommend'
    : 'latest'
  const sessionKey = `forum-discovery-session:${pathname}${queryString ? `?${queryString}` : ''}${presentationMode === 'fish' && requestedSort === 'friends' ? ':legacy-fish' : ''}`
  const mobilePrimaryTab = !isDesktop && presentationMode === 'xiaochenshu' && !boardValue && !query && isMobileForumTab(mode) ? mode : null
  const warmFeeds = useRef(new Map<string, WarmFeed>())
  const warmAttempts = useRef(new Map<string, number>())
  const pendingMobilePreview = useRef<MobilePreviewData | null>(null)
  const [searchValue, setSearchValue] = useState(query)
  const [posts, setPosts] = useState<ForumDiscoveryPost[]>([])
  const [boards, setBoards] = useState<ForumDiscoveryResponse['boards']>(initialBoards)
  const [topicsByPresentation, setTopicsByPresentation] = useState<Partial<Record<ForumPresentationMode, HeaderTopics>>>({})
  const trendingTopics = topicsByPresentation[presentationMode] ?? EMPTY_HEADER_TOPICS
  const [permissions, setPermissions] = useState<ForumDiscoveryResponse['permissions']>({ canCreatePost: false, canCreateAnnouncement: false })
  const categoryBarRef = useRef<HTMLElement>(null)
  const [draftCount, setDraftCount] = useState(0)
  const [savedDraftNotice, setSavedDraftNotice] = useState(false)
  const [videoSubmissionNotice, setVideoSubmissionNotice] = useState<'PROCESSING' | 'FAILED' | null>(null)
  useEffect(() => {
    if (!viewerScope.startsWith('viewer:')) return
    const key = 'forum-video-submission:' + viewerScope.slice(7)
    try {
      const storage = window.sessionStorage
      const status = storage.getItem(key)
      if (status === 'PROCESSING' || status === 'FAILED') {
        storage.removeItem(key)
        setVideoSubmissionNotice(status)
      }
    } catch { /* optional storage */ }
  }, [viewerScope])
  useEffect(() => {
    if (!videoSubmissionNotice) return
    const timer = window.setTimeout(() => setVideoSubmissionNotice(null), 5000)
    return () => window.clearTimeout(timer)
  }, [videoSubmissionNotice])
  const draftReturnScroll = useRef<number | null>(null)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [hasMore, setHasMore] = useState(true)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [showBackTop, setShowBackTop] = useState(false)
  const [pullDistance, setPullDistance] = useState(0)
  const [minimalMode, setMinimalMode] = useState(false)
  const [fishActivePostId, setFishActivePostId] = useState<string | null>(null)
  const [fishPreviewPostId, setFishPreviewPostId] = useState<string | null>(null)
  const [fishPreviewFocusComments, setFishPreviewFocusComments] = useState(false)
  const seenPostIdsRef = useRef(new Set<string>())
  const seenAuthorIdsRef = useRef(new Set<string>())
  const loadingMoreRef = useRef(false)
  const hasMoreRef = useRef(true)
  const postsRef = useRef<ForumDiscoveryPost[]>([])
  const nextCursorRef = useRef<string | null>(null)
  const feedSeedRef = useRef<string | null>(null)
  const recentRecommendedPostIdsRef = useRef<string[]>([])
  const requestSequence = useRef(0)
  const requestRef = useRef<DiscoveryRequest | null>(null)
  const failedResetRef = useRef(false)
  const refreshingRef = useRef(false)
  const autoLoadBlockedRef = useRef(false)
  const initializedSessionKeyRef = useRef('')
  const memoryGeneration = useRef(-1)
  const sentinelRef = useRef<HTMLDivElement>(null)
  const pullSurfaceRef = useRef<HTMLElement>(null)
  const fishPreviewHistoryRef = useRef(false)
  const initializedFishHashRef = useRef(false)
  const previousDiscoveryQueryStringRef = useRef(queryString)

  const activeTab = query ? '' : boardValue || mode
  const createHref = postCreateHref(activeBoard, discoveryReturnTo)

  const persistSession = useCallback((session: DiscoverySession, expected = memoryGeneration.current) => {
    // Never renew payload freshness just because a visitor clicked a row.
    forumNavigationMemory.put(viewerScope, expected, sessionKey, session, session.savedAt)
  }, [sessionKey, viewerScope])

  const openFishPreview = useCallback((postId: string, options?: FishModeOpenOptions) => {
    if (!isDesktop || presentationMode !== 'fish') return
    const url = new URL(window.location.href)
    url.hash = `fish-post=${encodeURIComponent(postId)}`
    setFishActivePostId(postId)
    setFishPreviewPostId(postId)
    setFishPreviewFocusComments(Boolean(options?.focusComments))
    if (fishPreviewPostId) {
      window.history.replaceState({ ...window.history.state, fishPreviewPostId: postId }, '', `${url.pathname}${url.search}${url.hash}`)
    } else {
      fishPreviewHistoryRef.current = true
      window.history.pushState({ ...window.history.state, fishPreviewPostId: postId }, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [fishPreviewPostId, isDesktop, presentationMode])

  const closeFishPreview = useCallback(() => {
    if (!fishPreviewPostId) return
    setFishPreviewPostId(null)
    setFishPreviewFocusComments(false)
    if (fishPreviewHistoryRef.current) {
      fishPreviewHistoryRef.current = false
      window.history.back()
      return
    }
    window.history.replaceState(window.history.state, '', currentUrlWithoutFishPreview())
  }, [fishPreviewPostId])

  const loadPage = useCallback(async (reset: boolean, manual = false) => {
    if (!reset && autoLoadBlockedRef.current && !manual) return
    if (!reset && requestRef.current) return requestRef.current.promise

    const requestCursor = reset ? null : nextCursorRef.current
    const requestFeedSeed = reset ? null : feedSeedRef.current
    const requestRecentRecommendedPostIds = reset && mode === 'recommend' ? [...recentRecommendedPostIdsRef.current] : []
    const requestKey = `${sessionKey}:${reset ? 'reset' : `more:${requestCursor || 'start'}`}`
    if (requestRef.current?.key === requestKey) return requestRef.current.promise
    requestRef.current?.controller.abort()
    if (reset || manual) autoLoadBlockedRef.current = false

    if (reset) {
      loadingMoreRef.current = false
      setLoading(true)
      setLoadingMore(false)
    } else {
      if (!requestCursor || !hasMoreRef.current || loadingMoreRef.current) return
      loadingMoreRef.current = true
      setLoadingMore(true)
    }

    const requestedAt = Date.now()
    const sequence = ++requestSequence.current
    const expectedMemoryGeneration = forumNavigationMemory.generationFor(viewerScope)
    const controller = new AbortController()
    let timedOut = false
    const timeout = window.setTimeout(() => {
      timedOut = true
      controller.abort()
    }, 12_000)
    setError('')
    const request = (async () => {
      try {
        const warming = reset && !manual ? warmFeeds.current.get(sessionKey) : undefined
        let payload = warming?.scope === viewerScope && warming.generation === expectedMemoryGeneration ? await warming.promise : null
        if (controller.signal.aborted) return
        if (!payload) {
          const response = await requestForumDiscovery({
        method: 'POST',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          mode,
          board: boardValue || null,
          query,
          limit: FORUM_DISCOVERY_PAGE_SIZE,
          cursor: requestCursor,
          feedSeed: requestFeedSeed,
          includeTopics: false,
          recommendationPaging: mode === 'recommend' && presentationMode !== 'fish' ? FORUM_RECOMMENDATION_KEYSET : undefined,
          seenPostIds: !reset && mode === 'recommend' ? [...seenPostIdsRef.current].slice(-FORUM_DISCOVERY_SEEN_LIMIT) : [],
          seenAuthorIds: !reset && mode === 'recommend' ? [...seenAuthorIdsRef.current].slice(-FORUM_DISCOVERY_SEEN_LIMIT) : [],
          recentRecommendedPostIds: requestRecentRecommendedPostIds,
        }),
        })
          const body = await response.json().catch(() => null) as ForumDiscoveryResponse | { message?: string } | null
          if (!response.ok || !body || !('posts' in body)) throw new Error(body && 'message' in body ? body.message : '内容加载失败')
          payload = body
        }
        if (sequence !== requestSequence.current) return

        if (viewerScope.startsWith('viewer:')) observeFreshPublicBadgeEquipment(viewerScope.slice(7), payload.posts.map((post) => post.author.uid), requestedAt)
        const incoming = appendUniqueDiscoveryPosts([], payload.posts, true)
        const currentPosts = postsRef.current
        const newIncoming = reset ? incoming : incoming.filter((post) => !seenPostIdsRef.current.has(post.id))
        if (!reset && payload.hasMore && (newIncoming.length === 0 || payload.nextCursor === requestCursor)) {
          failedResetRef.current = false
          autoLoadBlockedRef.current = true
          setError('加载更多没有返回新内容，请重试')
          return
        }
        const merged = appendUniqueDiscoveryPosts(currentPosts, incoming, reset)
        const nextSeenPostIds = reset ? new Set<string>() : new Set(seenPostIdsRef.current)
        const nextSeenAuthorIds = reset ? new Set<string>() : new Set(seenAuthorIdsRef.current)
        incoming.forEach((post) => {
          nextSeenPostIds.add(post.id)
          if (mode === 'recommend') nextSeenAuthorIds.add(post.author.id)
        })
        postsRef.current = merged
        nextCursorRef.current = payload.nextCursor
        feedSeedRef.current = payload.feedSeed
        seenPostIdsRef.current = nextSeenPostIds
        seenAuthorIdsRef.current = nextSeenAuthorIds
        const nextRecentRecommendedPostIds = mode === 'recommend'
          ? mergeRecentRecommendedPostIds(recentRecommendedPostIdsRef.current, incoming.map((post) => post.id))
          : recentRecommendedPostIdsRef.current
        recentRecommendedPostIdsRef.current = nextRecentRecommendedPostIds
        hasMoreRef.current = payload.hasMore
        setPosts(merged)
        setBoards(payload.boards)
        setPermissions(payload.permissions)
        setNextCursor(payload.nextCursor)
        setHasMore(payload.hasMore)
        memoryGeneration.current = expectedMemoryGeneration
        persistSession({
          posts: merged,
          boards: payload.boards,
          trendingTopics: EMPTY_HEADER_TOPICS,
          permissions: payload.permissions,
          hasMore: payload.hasMore,
          nextCursor: payload.nextCursor,
          feedSeed: payload.feedSeed,
          seenPostIds: [...nextSeenPostIds],
          seenAuthorIds: [...nextSeenAuthorIds],
          recentRecommendedPostIds: nextRecentRecommendedPostIds,
                savedAt: Date.now(),
        }, expectedMemoryGeneration)
      } catch (reason) {
        if (controller.signal.aborted && !timedOut) return
        if (sequence === requestSequence.current) {
          failedResetRef.current = reset
          autoLoadBlockedRef.current = true
          setError(timedOut ? '加载超时，请重试' : reason instanceof Error ? reason.message : '内容加载失败')
        }
      } finally {
        window.clearTimeout(timeout)
        if (sequence === requestSequence.current) {
          setLoading(false)
          setLoadingMore(false)
          loadingMoreRef.current = false
        }
      }
    })()
    requestRef.current = { key: requestKey, controller, promise: request }
    void request.then(() => {
      if (requestRef.current?.promise === request) requestRef.current = null
    }, () => {
      if (requestRef.current?.promise === request) requestRef.current = null
    })
    return request
  }, [boardValue, mode, persistSession, presentationMode, query, sessionKey, viewerScope])

  useEffect(() => setSearchValue(query), [query])

  useEffect(() => {
    if (!isDesktop || !permissions.canCreatePost) {
      setDraftCount(0)
      return
    }
    let cancelled = false
    async function loadDraftCount() {
      try {
        const response = await fetch('/api/posts/draft?summary=1', { cache: 'no-store', credentials: 'same-origin' })
        if (!response.ok) return
        const data = await response.json().catch(() => null) as { draftCount?: unknown; draft?: unknown } | null
        if (cancelled) return
        if (typeof data?.draftCount === 'number') setDraftCount(Math.max(0, Math.trunc(data.draftCount)))
        else setDraftCount(data?.draft ? 1 : 0)
      } catch {
        // The entry remains useful even when its optional count is unavailable.
      }
    }
    void loadDraftCount()
    return () => {
      cancelled = true
    }
  }, [isDesktop, permissions.canCreatePost])

  useEffect(() => {
    try {
      setPresentationPreference(parseForumPresentationMode(window.localStorage.getItem(FORUM_PRESENTATION_MODE_STORAGE_KEY)))
      setMinimalMode(window.localStorage.getItem(FORUM_FISH_MINIMAL_STORAGE_KEY) === 'true')
    } catch {
      // Presentation preferences are optional; the default view remains usable without storage.
    }
  }, [])

  useEffect(() => {
    if (!isDesktop || presentationMode !== 'fish') {
      initializedFishHashRef.current = false
      setFishActivePostId(null)
      setFishPreviewPostId(null)
      setFishPreviewFocusComments(false)
      if (readFishPreviewId(window.location.hash)) {
        // The client first hydrates with the default presentation. Do not
        // erase a verified same-tab fish preview before its preference loads.
        if(getPostProfileFishSource() && window.matchMedia('(min-width: 768px)').matches){setPresentationPreference('fish');return}
        fishPreviewHistoryRef.current = false
        window.history.replaceState(window.history.state, '', currentUrlWithoutFishPreview())
      }
      return
    }
    const syncFromHash = () => {
      const postId = readFishPreviewId(window.location.hash)
      if (!postId) {
        fishPreviewHistoryRef.current = false
        setFishPreviewPostId(null)
        setFishPreviewFocusComments(false)
      } else if (postsRef.current.length && postsRef.current.some((post) => post.id === postId)) {
        fishPreviewHistoryRef.current = Boolean(getPostProfileFishSource()?.fishHistory)
        setFishActivePostId(postId)
        setFishPreviewPostId(postId)
        setFishPreviewFocusComments(false)
      }
    }
    window.addEventListener('popstate', syncFromHash)
    syncFromHash()
    return () => window.removeEventListener('popstate', syncFromHash)
  }, [isDesktop, presentationMode])

  useEffect(() => {
    if (!isDesktop || presentationMode !== 'fish' || !posts.length || initializedFishHashRef.current) return
    initializedFishHashRef.current = true
    const postId = readFishPreviewId(window.location.hash)
    if (postId && posts.some((post) => post.id === postId)) {
      fishPreviewHistoryRef.current = Boolean(getPostProfileFishSource()?.fishHistory)
      setFishActivePostId(postId)
      setFishPreviewPostId(postId)
    }
  }, [isDesktop, posts, presentationMode])

  useEffect(() => {
    if (!isDesktop || presentationMode !== 'fish' || !fishActivePostId) return
    const row = Array.from(document.querySelectorAll<HTMLElement>('[data-fish-mode-post-row]')).find((item) => item.dataset.postId === fishActivePostId)
    row?.scrollIntoView({ block: 'nearest' })
  }, [fishActivePostId, isDesktop, presentationMode])

  useEffect(() => {
    if (!isDesktop || presentationMode !== 'fish') return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || document.querySelector('.friend-profile-card-layer')) return
      const target = event.target
      if (target instanceof HTMLElement) {
        const tagName = target.tagName.toLowerCase()
        if (tagName === 'input' || tagName === 'textarea' || tagName === 'select' || target.isContentEditable || target.closest('[contenteditable="true"],.ecfc-post-profile-avatar-trigger,.ecfc-post-profile-name-trigger')) return
      }
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return

      if (event.key === 'Escape') {
        if (!fishPreviewPostId) return
        event.preventDefault()
        closeFishPreview()
        return
      }
      if (!posts.length) return

      const key = event.key.toLowerCase()
      const currentIndex = posts.findIndex((post) => post.id === fishActivePostId)
      if (key === 'j' || key === 'k') {
        const startIndex = currentIndex >= 0 ? currentIndex : key === 'j' ? -1 : 1
        const nextIndex = key === 'j' ? startIndex + 1 : startIndex - 1
        const nextPost = posts[nextIndex]
        if (!nextPost) return
        event.preventDefault()
        setFishActivePostId(nextPost.id)
        if (fishPreviewPostId) openFishPreview(nextPost.id)
        return
      }
      if (event.key === 'Enter') {
        const currentPost = posts[currentIndex >= 0 ? currentIndex : 0]
        if (!currentPost) return
        event.preventDefault()
        openFishPreview(currentPost.id)
        return
      }
      if (key === 'l') {
        const currentPost = posts[currentIndex >= 0 ? currentIndex : 0]
        if (!currentPost) return
        const row = Array.from(document.querySelectorAll<HTMLElement>('[data-fish-mode-post-row]')).find((item) => item.dataset.postId === currentPost.id)
        const likeButton = row?.querySelector<HTMLButtonElement>('.fish-mode-like-button')
        if (!likeButton) return
        event.preventDefault()
        likeButton.click()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeFishPreview, fishActivePostId, fishPreviewPostId, isDesktop, openFishPreview, posts, presentationMode])

  useEffect(() => {
    if (previousDiscoveryQueryStringRef.current === queryString) return
    previousDiscoveryQueryStringRef.current = queryString
    setFishActivePostId(null)
    setFishPreviewPostId(null)
    setFishPreviewFocusComments(false)
    fishPreviewHistoryRef.current = false
    if (readFishPreviewId(window.location.hash)) window.history.replaceState(window.history.state, '', currentUrlWithoutFishPreview())
  }, [queryString])

  useEffect(() => {
    const syncPostInteraction = (event: Event) => {
      const detail = (event as CustomEvent<{
        postId?: string
        isLiked?: boolean
        likeCount?: number
        isFavorited?: boolean
        favoriteCount?: number
      }>).detail
      if (!detail?.postId) return
      setPosts((current) => {
        let changed = false
        const next = current.map((post) => {
          if (post.id !== detail.postId) return post
          changed = true
          return {
            ...post,
            ...(typeof detail.isLiked === 'boolean' ? { likedByMe: detail.isLiked } : {}),
            ...(typeof detail.likeCount === 'number' ? { likeCount: Math.max(detail.likeCount, 0) } : {}),
            ...(typeof detail.isFavorited === 'boolean' ? { favoritedByMe: detail.isFavorited } : {}),
            ...(typeof detail.favoriteCount === 'number' ? { favoriteCount: Math.max(detail.favoriteCount, 0) } : {}),
          }
        })
        if (changed) postsRef.current = next
        return changed ? next : current
      })
    }
    window.addEventListener('ecfc:post-interaction', syncPostInteraction)
    return () => window.removeEventListener('ecfc:post-interaction', syncPostInteraction)
  }, [])

  useEffect(() => {
    const syncReplyCount = (event: Event) => {
      const detail = (event as CustomEvent<{ postId?: string; count?: number }>).detail
      if (!detail?.postId || typeof detail.count !== 'number') return
      const count = Math.max(detail.count, 0)
      setPosts((current) => {
        const next = current.map((post) => post.id === detail.postId
          ? { ...post, replyCount: count }
          : post)
        if (next.some((post, index) => post !== current[index])) postsRef.current = next
        return next
      })
    }
    window.addEventListener('ecfc:post-reply-count', syncReplyCount)
    return () => window.removeEventListener('ecfc:post-reply-count', syncReplyCount)
  }, [])

  useLayoutEffect(() => {
    if (initializedSessionKeyRef.current === sessionKey) return
    initializedSessionKeyRef.current = sessionKey
    const cleanupRequest = () => {
      if (initializedSessionKeyRef.current === sessionKey) initializedSessionKeyRef.current = ''
      requestSequence.current += 1
      const request = requestRef.current
      request?.controller.abort()
      if (requestRef.current === request) requestRef.current = null
    }
    clearLegacyForumSnapshots()
    memoryGeneration.current = forumNavigationMemory.open(viewerScope)
    let draftReturn = null
    try { draftReturn = consumeSavedDraftForumReturn(window.sessionStorage, viewerScope, discoveryReturnTo) } catch { /* restricted storage */ }
    if (draftReturn) { setSavedDraftNotice(true); draftReturnScroll.current = draftReturn.y }
    if (pendingTabScroll.current?.url === discoveryReturnTo) {
      draftReturnScroll.current = pendingTabScroll.current.y
      pendingTabScroll.current = null
    }
    const returningFromPostOrProfile = Boolean(getPostReturnVisit() || getPostProfileReturn())
    const bookmarked = returningFromPostOrProfile ? forumNavigationMemory.get(viewerScope, 'return:' + sessionKey) : undefined
    const preview = pendingMobilePreview.current
    const moved = preview?.url === discoveryReturnTo && preview.generation === memoryGeneration.current ? preview.session : undefined
    pendingMobilePreview.current = null
    const stored = bookmarked ?? moved ?? forumNavigationMemory.get(viewerScope, sessionKey)
    recentRecommendedPostIdsRef.current = stored?.recentRecommendedPostIds || []
    const canRestoreStoredFeed = stored && (Boolean(moved) || returningFromPostOrProfile || Boolean(draftReturn) || Date.now() - (stored.savedAt ?? 0) <= 20_000) && (mode !== 'recommend' || typeof stored.feedSeed === 'string')
    if (canRestoreStoredFeed) {
      const restoredPosts = viewerScope.startsWith('viewer:') ? stored.posts.map((post) => {
        const projection = restoreWarmPublicBadgeEquipment(viewerScope.slice(7), post.author.uid, stored.savedAt)
        return projection ? { ...post, author: { ...post.author, equippedBadges: projection, equippedBadge: projection[0] || null } } : post
      }) : stored.posts
      setPosts(restoredPosts)
      setBoards(stored.boards)
      setPermissions(stored.permissions)
      setNextCursor(stored.nextCursor)
      setHasMore(stored.hasMore)
      postsRef.current = restoredPosts
      nextCursorRef.current = stored.nextCursor
      feedSeedRef.current = stored.feedSeed || null
      hasMoreRef.current = stored.hasMore
      seenPostIdsRef.current = new Set(stored.seenPostIds || stored.posts.map((post) => post.id))
      seenAuthorIdsRef.current = new Set(stored.seenAuthorIds || stored.posts.map((post) => post.author.id))
      recentRecommendedPostIdsRef.current = mergeRecentRecommendedPostIds(
        stored.recentRecommendedPostIds || [],
        recentRecommendedPostIdsRef.current,
      )
      setLoading(false)
      return cleanupRequest
    }
    // A cold tab must not briefly pass off another tab's posts as its own.
    // Same-tab refreshes keep the committed snapshot until the request succeeds.
    postsRef.current = []
    setPosts([])
    setLoadingMore(false)
    setError('')
    nextCursorRef.current = null
    feedSeedRef.current = null
    seenPostIdsRef.current = new Set()
    seenAuthorIdsRef.current = new Set()
    setNextCursor(null)
    hasMoreRef.current = true
    setHasMore(true)
    void loadPage(true)
    return cleanupRequest
  }, [discoveryReturnTo, loadPage, mode, sessionKey, viewerScope])


  useLayoutEffect(() => {
    if (loading || draftReturnScroll.current === null || postsRef.current !== posts) return
    const destination = draftReturnScroll.current
    draftReturnScroll.current = null
    const restore = () => window.scrollTo({ top: destination, behavior: 'instant' })
    restore()
    const frame = window.requestAnimationFrame(restore)
    return () => window.cancelAnimationFrame(frame)
  }, [discoveryReturnTo, loading, posts])

  useEffect(() => {
    if (!savedDraftNotice) return
    const timer = window.setTimeout(() => setSavedDraftNotice(false), 4000)
    return () => window.clearTimeout(timer)
  }, [savedDraftNotice])

  useEffect(() => {
    if (!error) return
    const recover = () => {
      if (requestRef.current) return
      const resume = postsRef.current.length > 0
      if (resume && !failedResetRef.current && !hasMoreRef.current) return
      void loadPage(!resume || failedResetRef.current, true)
    }
    window.addEventListener('online', recover)
    return () => window.removeEventListener('online', recover)
  }, [error, loadPage])

  useEffect(() => {
    const sentinel = sentinelRef.current
    if (!sentinel || loading || loadingMore || !hasMore || error) return
    const distance = Math.max(560, Math.min(960, window.innerHeight))
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void loadPage(false)
    }, { rootMargin: '0px 0px ' + distance + 'px 0px' })
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [error, hasMore, loadPage, loading, loadingMore, posts.length])

  useEffect(() => {
    let frame = 0
    const onScroll = () => {
      if (frame) return
      frame = window.requestAnimationFrame(() => {
        frame = 0
        setShowBackTop(window.scrollY > 560)
      })
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
    }
  }, [])

  const refresh = useCallback(async (scrollToTop = false) => {
    if (refreshingRef.current) return
    refreshingRef.current = true
    setIsRefreshing(true)
    setPullDistance(0)
    try {
      await loadPage(true, true)
      if (scrollToTop) window.scrollTo({ top: 0, behavior: 'auto' })
    } finally {
      refreshingRef.current = false
      setIsRefreshing(false)
    }
  }, [loadPage])

  // 帖子改分区后：当前列表可能包含被移动的帖子时，先立即移除该行再整页刷新，
  // 保证「旧分区列表移除、新分区列表出现」不依赖下一次挂载。快照清理在事件
  // 分发端（PostEditForm → lib/forum-discovery-session）已完成，此处只管实时 UI。
  useEffect(() => {
    const onFeedChanged = (event: Event) => {
      const detail = (event as CustomEvent<ForumDiscoveryFeedChangeDetail>).detail
      if (!detail || typeof detail.postId !== 'string') return
      if (!forumFeedAffectedByChange(boardValue, detail)) return
      setPosts((current) => {
        const next = current.filter((post) => post.id !== detail.postId)
        if (next.length !== current.length) postsRef.current = next
        return next
      })
      void refresh(false)
    }
    window.addEventListener(FORUM_DISCOVERY_FEED_CHANGED_EVENT, onFeedChanged)
    return () => window.removeEventListener(FORUM_DISCOVERY_FEED_CHANGED_EVENT, onFeedChanged)
  }, [boardValue, refresh])

  useEffect(() => {
    const surface = pullSurfaceRef.current
    if (!surface) return
    return bindForumPullRefresh(surface, {
      updateDistance: setPullDistance,
      refresh: () => void refresh(),
    })
  }, [refresh])

  const tabUrl = useCallback((value: string) => {
    const next = new URLSearchParams(queryString)
    next.delete('sort')
    next.delete('page')
    next.delete('query')
    if (value === 'recommend') next.delete('board')
    else if (value === 'latest' || value === 'hot' || value === 'friends') {
      next.delete('board')
      next.set('sort', value)
    }
    else next.set('board', value)
    return pathname + (next.toString() ? '?' + next.toString() : '')
  }, [pathname, queryString])

  function updateTab(value: string) {
    const url = tabUrl(value)
    if (url === discoveryReturnTo) return
    if (presentationMode !== 'fish') {
      tabScroll.current.set(discoveryReturnTo, window.scrollY)
      const restore = tabScroll.current.get(url)
      const mobileTab = mobilePrimaryTab && isMobileForumTab(value)
      pendingTabScroll.current = restore === undefined && !mobileTab ? null : { url, y: restore ?? 0 }
    }
    router.push(url, { scroll: pendingTabScroll.current == null })
  }

  useEffect(() => {
    const feeds = warmFeeds.current, attempts = warmAttempts.current
    return () => {
      feeds.forEach(feed => feed.controller.abort())
      feeds.clear()
      attempts.clear()
    }
  }, [viewerScope])

  useEffect(() => {
    if (!mobilePrimaryTab || loading || error) return
    const trigger = window.setTimeout(() => {
      const generation = forumNavigationMemory.generationFor(viewerScope)
      if (generation < 0) return
      for (const target of MOBILE_FORUM_TABS) {
        if (target === mobilePrimaryTab) continue
        const key = 'forum-discovery-session:' + tabUrl(target)
        if (warmFeeds.current.has(key) || forumNavigationMemory.get(viewerScope, key)
          || Date.now() - (warmAttempts.current.get(key) ?? 0) < 30_000) continue
        warmAttempts.current.set(key, Date.now())
        const controller = new AbortController()
        const requestedAt = Date.now()
        const timeout = window.setTimeout(() => controller.abort(), 12_000)
        const promise = (async () => {
          try {
            const response = await requestForumDiscovery({
              method: 'POST', cache: 'no-store', signal: controller.signal,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                mode: target, board: null, query: '', limit: FORUM_DISCOVERY_PAGE_SIZE,
                cursor: null, feedSeed: null, includeTopics: false,
                recommendationPaging: target === 'recommend' ? FORUM_RECOMMENDATION_KEYSET : undefined,
                seenPostIds: [], seenAuthorIds: [], recentRecommendedPostIds: [],
              }),
            })
            const payload = await response.json().catch(() => null) as ForumDiscoveryResponse | null
            if (!response.ok || !Array.isArray(payload?.posts) || controller.signal.aborted
              || generation !== forumNavigationMemory.generationFor(viewerScope)) return null
            if (viewerScope.startsWith('viewer:')) observeFreshPublicBadgeEquipment(viewerScope.slice(7), payload.posts.map(post => post.author.uid), requestedAt)
            const rows = appendUniqueDiscoveryPosts([], payload.posts, true)
            forumNavigationMemory.put(viewerScope, generation, key, {
              posts: rows, boards: payload.boards, trendingTopics: EMPTY_HEADER_TOPICS,
              permissions: payload.permissions, hasMore: payload.hasMore, nextCursor: payload.nextCursor,
              feedSeed: payload.feedSeed, seenPostIds: rows.map(post => post.id),
              seenAuthorIds: target === 'recommend' ? [...new Set(rows.map(post => post.author.id))] : [],
              recentRecommendedPostIds: target === 'recommend' ? mergeRecentRecommendedPostIds([], rows.map(post => post.id)) : [],
              savedAt: Date.now(),
            })
            return payload
          } catch { return null }
          finally {
            window.clearTimeout(timeout)
            if (warmFeeds.current.get(key)?.controller === controller) warmFeeds.current.delete(key)
          }
        })()
        warmFeeds.current.set(key, { scope: viewerScope, generation, controller, promise })
      }
    }, 120)
    return () => window.clearTimeout(trigger)
  }, [error, loading, mobilePrimaryTab, tabUrl, viewerScope])

  const mobileSwipe = useForumDiscoverySwipe<MobilePreviewData>({
    enabled: Boolean(mobilePrimaryTab),
    active: mobilePrimaryTab,
    locationKey: viewerScope + ':' + discoveryReturnTo,
    resolve(tab: MobileForumTab) {
      const url = tabUrl(tab)
      const session = forumNavigationMemory.get(viewerScope, 'forum-discovery-session:' + url)
      if (!session || (tab === 'recommend' && typeof session.feedSeed !== 'string')) return null
      return { tab, scrollY: tabScroll.current.get(url) ?? 0, value: { url, session, generation: forumNavigationMemory.generationFor(viewerScope) } }
    },
    commit(preview) {
      pendingMobilePreview.current = preview.value
      updateTab(preview.tab)
    },
  })

  function submitSearchQuery(value: string) {
    const next = new URLSearchParams(queryString)
    next.delete('page')
    const normalized = value.trim()
    if (normalized) next.set('query', normalized)
    else next.delete('query')
    router.push(`${pathname}${next.toString() ? `?${next.toString()}` : ''}`, { scroll: true })
  }

  function submitSearch(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    submitSearchQuery(searchValue)
  }

  function updatePresentationMode(next: ForumPresentationMode) {
    setPresentationPreference(next)
    try {
      window.localStorage.setItem(FORUM_PRESENTATION_MODE_STORAGE_KEY, next)
    } catch {
      // The mode still applies for this render when localStorage is unavailable.
    }
    if (next !== 'fish') closeFishPreview()
  }

  function updateMinimalMode(next: boolean) {
    setMinimalMode(next)
    try {
      window.localStorage.setItem(FORUM_FISH_MINIMAL_STORAGE_KEY, String(next))
    } catch {
      // Minimal mode is a presentation preference and does not affect feed data.
    }
  }

  function rememberFeedOnDeparture() {
    const previous = forumNavigationMemory.get(viewerScope, sessionKey)
    forumNavigationMemory.put(viewerScope, memoryGeneration.current, 'return:' + sessionKey, {
      posts,
      boards,
      trendingTopics: EMPTY_HEADER_TOPICS,
      permissions,
      hasMore,
      nextCursor,
      feedSeed: feedSeedRef.current,
      seenPostIds: [...seenPostIdsRef.current],
      seenAuthorIds: [...seenAuthorIdsRef.current],
      recentRecommendedPostIds: recentRecommendedPostIdsRef.current,
      // Keep the server freshness timestamp; only the return bookmark gets a new retention window.
      savedAt: previous?.savedAt ?? 0,
    }, Date.now(), POST_RETURN_VISIT_MAX_AGE_MS)
  }

  const rememberBeforeOpenRef = useRef(rememberFeedOnDeparture)
  useLayoutEffect(() => { rememberBeforeOpenRef.current = rememberFeedOnDeparture })
  useEffect(()=>{
    const remember=()=>rememberBeforeOpenRef.current()
    window.addEventListener('ecfc:post-profile-departure',remember)
    return ()=>window.removeEventListener('ecfc:post-profile-departure',remember)
  },[])
  const openPost = useCallback((postId: string) => {
    rememberBeforeOpenRef.current()
    router.push(postDetailHref(postId, discoveryReturnTo), { scroll: false })
  }, [discoveryReturnTo, router])
  const discoveryCards = useMemo(() => posts.map((post, index) => (
    <ForumDiscoveryCard key={post.id} post={post} priority={index < 2} returnTo={discoveryReturnTo} onOpen={openPost} />
  )), [discoveryReturnTo, openPost, posts])

  const mainTabs = [
    { value: 'friends', label: '好友' },
    { value: 'recommend', label: '推荐' },
    { value: 'latest', label: '最新' },
  ] as const
  const tabItems = useMemo(() => buildForumDiscoveryTabs(boards), [boards])
  const displayedTabs = useMemo(() => presentationMode === 'fish' ? tabItems : tabItems.filter(tab => tab.value !== 'recommend' && tab.value !== 'latest'), [presentationMode, tabItems])

  useEffect(() => {
    if (searchOpen && !isDesktop) searchInputRef.current?.focus()
  }, [searchOpen, isDesktop])

  useEffect(() => {
    if (presentationMode !== 'xiaochenshu') return
    const bar = categoryBarRef.current
    const active = bar?.querySelector<HTMLButtonElement>('button[aria-current="page"]')
    if (!bar || !active) return
    const bounds = bar.getBoundingClientRect()
    const selected = active.getBoundingClientRect()
    if (selected.left < bounds.left) bar.scrollLeft += selected.left - bounds.left
    else if (selected.right > bounds.right) bar.scrollLeft += selected.right - bounds.right
  }, [activeTab, presentationMode, displayedTabs])

  const fishPreviewPost = fishPreviewPostId ? posts.find((post) => post.id === fishPreviewPostId) || null : null
  const fishPreviewIndex = fishPreviewPost ? posts.findIndex((post) => post.id === fishPreviewPost.id) : -1

  useEffect(() => {
    const cached = publicHeaderTopics.get(presentationMode)
    if (cached && Date.now() - cached.savedAt <= PUBLIC_HEADER_TOPIC_TTL_MS) {
      setTopicsByPresentation(previous => ({ ...previous, [presentationMode]: cached.topics }))
      return
    }
    const controller = new AbortController()
    void fetch('/api/forum/discover/topics' + (presentationMode === 'fish' ? '?view=fish' : ''), { signal: controller.signal })
      .then(async response => {
        if (!response.ok) return
        const payload = await response.json() as Pick<ForumDiscoveryResponse, 'trendingTopics'>
        if (controller.signal.aborted || !Array.isArray(payload?.trendingTopics)) return
        const topics = presentationMode === 'fish' ? payload.trendingTopics : payload.trendingTopics.slice(0, 3)
        publicHeaderTopics.set(presentationMode, { topics, savedAt: Date.now() })
        setTopicsByPresentation(previous => ({ ...previous, [presentationMode]: topics }))
      }).catch(() => { /* The independent public topic request must not interrupt the feed. */ })
    return () => controller.abort()
  }, [presentationMode])

  const desktopTrendingSearch = isDesktop && presentationMode === 'xiaochenshu'
  const trendingTopicLinks = (presentationMode === 'fish' ? trendingTopics : trendingTopics.slice(0, 3)).map(topic => (
    <Link key={topic.id} href={'/topics/' + encodeURIComponent(topic.id)} className="text-brand-700 underline underline-offset-2">#{topic.name}</Link>
  ))

  return (
    <section ref={pullSurfaceRef} className="forum-discovery-page" data-forum-discovery data-forum-presentation={presentationMode} data-forum-minimal={minimalMode ? 'true' : 'false'}>
      {videoSubmissionNotice ? <div role="status" className="pointer-events-none fixed inset-x-3 top-20 z-50 mx-auto w-fit max-w-[calc(100%-1.5rem)] rounded-2xl bg-slate-900 px-4 py-2 text-center text-sm font-medium text-white shadow-md">{videoSubmissionNotice === 'FAILED' ? '视频处理失败，请前往个人主页重试。' : '帖子已提交，视频将在后台自动处理，处理完成后进入审核。'}</div> : null}
      {!videoSubmissionNotice && savedDraftNotice ? <div role="status" className="pointer-events-none fixed inset-x-0 top-20 z-50 mx-auto w-fit rounded-full bg-slate-900 px-4 py-2 text-sm font-medium text-white shadow-md">草稿已保存</div> : null}
      {presentationMode === 'fish' ? (
      <div className="forum-discovery-pull-indicator" style={{ height: pullDistance ? `${pullDistance}px` : undefined }} aria-live="polite">
        {pullDistance >= 64 ? '松开刷新' : pullDistance > 8 ? '下拉刷新' : ''}
      </div>
      ) : null}
      <header className={desktopTrendingSearch ? "forum-discovery-header " + desktopHeaderStyles.desktopHeader : "forum-discovery-header"}>
        <div className="forum-discovery-content">
          <div className="forum-discovery-header-row">
            <div className="forum-discovery-title-group">
              <h1>小臣书</h1>
              <div className="forum-presentation-switcher" role="group" aria-label="广场展示模式">
                <button type="button" aria-pressed={presentationMode === 'xiaochenshu'} onClick={() => updatePresentationMode('xiaochenshu')}>小臣书</button>
                <span aria-hidden="true">｜</span>
                <button type="button" aria-pressed={presentationMode === 'fish'} onClick={() => updatePresentationMode('fish')}>摸鱼模式</button>
              </div>
            </div>
            <div className="forum-discovery-header-actions">
              {showDesktopRefresh && mode === 'recommend' ? (
                <button
                  type="button"
                  className={`forum-discovery-refresh-button${isRefreshing ? ' is-refreshing' : ''}`}
                  onClick={() => void refresh(true)}
                  disabled={isRefreshing}
                  aria-busy={isRefreshing}
                  aria-label={isRefreshing ? '正在刷新推荐' : '刷新推荐'}
                >
                  <span aria-hidden="true">↻</span>
                  {isRefreshing ? '刷新中…' : '刷新'}
                </button>
              ) : null}
              {presentationMode === 'fish' ? (
                <label className="forum-fish-minimal-control">
                  <input type="checkbox" checked={minimalMode} onChange={(event) => updateMinimalMode(event.target.checked)} />
                  <span>极简</span>
                </label>
              ) : null}
              {permissions.canCreatePost ? <Link href="/drafts" className="forum-discovery-drafts">草稿箱{draftCount > 0 ? ` ${draftCount}` : ''}</Link> : null}
              {permissions.canCreatePost ? <Link href={createHref} onClick={() => { try { markForumComposerSource(window.sessionStorage, viewerScope, discoveryReturnTo, window.scrollY) } catch { /* tab storage is optional */ } }} className="forum-discovery-publish" aria-label="发布帖子">+</Link> : null}
            </div>
          </div>
          {presentationMode === 'xiaochenshu' ? <nav className={`xiaochenshu-primary-tabs ${swipeStyles.nav}`} ref={mobileSwipe.navRef} aria-label="内容分区">
            {mainTabs.map(tab => <button key={tab.value} type="button" data-forum-primary-tab={tab.value} aria-current={activeTab === tab.value ? 'page' : undefined} onClick={() => { if (!mobileSwipe.choose(tab.value)) updateTab(tab.value) }}>{tab.label}</button>)}
            <span aria-hidden="true" ref={mobileSwipe.indicatorRef} className={swipeStyles.indicator} />
            <button type="button" className="xiaochenshu-search-toggle" aria-label="搜索帖子" aria-expanded={searchOpen} aria-controls="forum-discovery-search-form" onClick={() => setSearchOpen(value => !value)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="11" cy="11" r="6"/><path d="m16 16 4 4" strokeLinecap="round"/></svg>
            </button>
          </nav> : null}
          {desktopTrendingSearch ? (
            <ForumDesktopTrendingSearch topics={trendingTopics} initialQuery={query || ''} onSearch={submitSearchQuery}
              onTopicSearch={id => router.push('/topics/' + encodeURIComponent(id), {scroll: true})} />
          ) : <form id="forum-discovery-search-form" className="forum-discovery-search" data-mobile-open={searchOpen} onSubmit={submitSearch} role="search">
            <label htmlFor="forum-discovery-search-input">搜索帖子</label>
            <input
              id="forum-discovery-search-input"
              ref={searchInputRef}
              value={searchValue}
              onChange={(event) => setSearchValue(event.target.value)}
              placeholder="搜索帖子"
              enterKeyHint="search"
            />
            <button type="submit" aria-label="执行搜索">⌕</button>
          </form>}
          {!desktopTrendingSearch && (presentationMode === 'xiaochenshu' || trendingTopics.length > 0) ? <div className="forum-discovery-topics mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs font-black text-slate-500" aria-label="大家正在聊">
            <span className="text-brand-900">大家正在聊</span>
            {presentationMode === 'xiaochenshu' ? <div className="xiaochenshu-topic-strip" data-forum-no-pull>{trendingTopicLinks}</div> : trendingTopicLinks}
          </div> : null}
          <nav className="forum-discovery-tabs" id="forum-discovery-extra-tabs" data-forum-no-pull ref={categoryBarRef} aria-label="广场分区">
            {displayedTabs.map((tab) => (
              <button key={tab.value} type="button" onClick={() => updateTab(tab.value)} aria-current={activeTab === tab.value ? 'page' : undefined}>
                {tab.label}
              </button>
            ))}
            {query ? <span className="forum-discovery-search-label">搜索：{query}</span> : null}
          </nav>
        </div>
      </header>

      <div className="forum-discovery-content">
        {presentationMode === 'xiaochenshu' && (isRefreshing || pullDistance > 8) ? (
          <div className="xiaochenshu-pull-overlay" data-armed={pullDistance >= FORUM_PULL_REFRESH_THRESHOLD} data-refreshing={isRefreshing}
            style={{ '--forum-pull-shift': Math.round(Math.min(pullDistance, 64) / 3) + 'px' } as React.CSSProperties}
            role="status" aria-label={isRefreshing ? '正在刷新' : pullDistance >= FORUM_PULL_REFRESH_THRESHOLD ? '松手刷新' : '下拉刷新'}>
            <span className="xiaochenshu-feed-spinner" aria-hidden="true" />
          </div>
        ) : null}
        <div ref={mobileSwipe.viewportRef} className={swipeStyles.viewport} data-forum-swipe-mobile={Boolean(mobilePrimaryTab)}>
        <div ref={mobileSwipe.liveRef} className={swipeStyles.liveLane} data-forum-swipe-live={mobilePrimaryTab ?? undefined}>
        {error && !posts.length ? (
          <div className="forum-discovery-error" role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => void loadPage(true)}>重试</button>
          </div>
        ) : null}
        {loading && !posts.length ? (
          presentationMode === 'fish' ? (
            <div className="fish-mode-feed fish-mode-feed-skeleton" aria-label="正在加载">
              {DISCOVERY_SKELETON_KEYS.map((key) => <div key={`fish-skeleton-${key}`} className="fish-mode-post-skeleton" />)}
            </div>
          ) : (
            <div className="forum-discovery-grid" aria-label="正在加载">
              {DISCOVERY_SKELETON_KEYS.map((key, index) => (
                <article key={key} className="xiaochenshu-card-skeleton" data-skeleton-shape={index % 3} aria-hidden="true">
                  <div className="xiaochenshu-skeleton-cover" />
                  <div className="xiaochenshu-skeleton-body">
                    <span className="xiaochenshu-skeleton-title" />
                    <span className="xiaochenshu-skeleton-title is-short" />
                    <div className="xiaochenshu-skeleton-meta">
                      <span className="xiaochenshu-skeleton-avatar" /><span className="xiaochenshu-skeleton-author" /><span className="xiaochenshu-skeleton-like" />
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )
        ) : null}
        {!loading && !error && !posts.length ? <p className="forum-discovery-empty">{mode === 'friends' ? '暂时没有可展示的好友动态' : '暂时没有可展示的帖子'}</p> : null}
        {posts.length ? (
          presentationMode === 'fish' ? (
            <div className="fish-mode-feed" aria-label="摸鱼模式帖子列表">
              <div className="fish-mode-feed-heading">
                <span>文字优先 · 已加载 {posts.length} 条</span>
                <span className="fish-mode-keyboard-hint">J/K 浏览 · Enter 预览 · Esc 关闭 · L 点赞</span>
              </div>
              {posts.map((post) => <ForumFishModePostRow key={post.id} post={post} minimal={minimalMode} active={fishActivePostId === post.id} onOpen={openFishPreview} />)}
            </div>
          ) : (
            <ForumDiscoveryMasonry>
              {discoveryCards}
            </ForumDiscoveryMasonry>
          )
        ) : null}
        {error && posts.length ? <div className="forum-discovery-load-error" role="alert"><span>{error}</span><button type="button" onClick={() => void loadPage(failedResetRef.current, true)}>重试</button></div> : null}
        {loadingMore ? <div className="forum-discovery-loading-more" role="status" aria-label="正在加载更多">{presentationMode === 'fish' ? '正在加载更多' : <span className="xiaochenshu-feed-spinner" aria-hidden="true" />}</div> : null}
        {!hasMore && posts.length ? <p className="forum-discovery-end">已经看到这里了</p> : null}
        <div ref={sentinelRef} className="forum-discovery-sentinel" aria-hidden="true" />
        </div>
        {mobileSwipe.preview ? <div className={swipeStyles.previewLane} data-forum-swipe-preview={mobileSwipe.preview.tab} aria-hidden="true" inert style={{ top: mobileSwipe.preview.top }}>
          {mobileSwipe.preview.value.session.posts.length ? <ForumDiscoveryMasonry>
            {mobileSwipe.preview.value.session.posts.map(post => <ForumDiscoveryCard key={post.id} post={post} returnTo={mobileSwipe.preview!.value.url} onOpen={ignorePreviewOpen} />)}
          </ForumDiscoveryMasonry> : <p className="forum-discovery-empty">{mobileSwipe.preview.tab === 'friends' ? '暂时没有可展示的好友动态' : '暂时没有可展示的帖子'}</p>}
        </div> : null}
        </div>
      </div>
      {showBackTop ? <button type="button" className="forum-discovery-back-top" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} aria-label="回到顶部">↑</button> : null}
      {presentationMode === 'fish' && fishPreviewPost ? (
        <ForumFishModePreview
          post={fishPreviewPost}
          minimal={minimalMode}
          returnTo={discoveryReturnTo}
          focusComments={fishPreviewFocusComments}
          hasPrevious={fishPreviewIndex > 0}
          hasNext={fishPreviewIndex >= 0 && fishPreviewIndex < posts.length - 1}
          onClose={closeFishPreview}
          onOpenFullPost={rememberFeedOnDeparture}
          onNavigate={(direction) => {
            const nextPost = posts[fishPreviewIndex + direction]
            if (nextPost) openFishPreview(nextPost.id)
          }}
        />
      ) : null}
    </section>
  )
}
