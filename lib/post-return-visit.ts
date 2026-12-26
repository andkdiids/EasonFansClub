// Ephemeral, tab-local return bookmarks. No feed rows or permissions are stored in history.
import { publicListSource, normalizeNextPostIds, POST_NEXT_MAX_CAPTURED_IDS } from './post-next'
type Entry = { key: string | null; index: number | null }
type InnerScroll = { path: number[] | null; outsideShell: boolean; y: number; offset: number }
type Visit = {
  source: string
  listPostIds: string[]
  nextScan: { postId: string; lastCheckedId: string } | null
  sourceEntry: Entry
  detail: string
  detailEntry: Entry | null
  anchor: string
  anchorId: string | null
  scope: string | null
  top: number
  y: number
  inner: InnerScroll | null
  at: number
}

const sourceKey = '__ecfcPostSource'
const entryKey = '__ecfcPostDetailVisit'
const visits = new Map<number, Visit>()
export const POST_RETURN_VISIT_MAX_AGE_MS = 10 * 60_000
const pendingAttribute = 'data-post-return-pending'
const contentSelector = '.app-page-content'
const sourceScopes = [
  '[data-forum-discovery]',
  '[data-post-return-scope]',
  '.friend-activity-panel',
  '.app-page-content',
  'main',
]
const anchorSelector = '[data-post-return-anchor], [data-post-id], article'
let serial = 0
let departure: number | null = null
let returned: number | null = null
let activeDetail: number | null = null
let detailReplacement: { id: number; target: string } | null = null
let committed: { url: string; entry: Entry } | null = null
let viewer = ''

function route(url: URL) {
  const query = url.searchParams.toString()
  return url.pathname + (query ? '?' + query : '')
}
const current = () => route(new URL(window.location.href))
const state = () => window.history.state || {}
const detailPath = (path: string) => /^\/(?:posts\/(?!new(?:\/|$))|anywhere-door\/|salon\/)[^/]+\/?$/.test(path)

function historyEntry(): Entry {
  const navigation = (window as Window & {
    navigation?: { currentEntry?: { key?: string; index?: number } }
  }).navigation
  const entry = navigation?.currentEntry
  return { key: entry?.key || null, index: typeof entry?.index === 'number' && entry.index >= 0 ? entry.index : null }
}

function matchesEntry(expected: Entry, actual: Entry) {
  if (expected.key !== null) return expected.key === actual.key
  return expected.index === null || expected.index === actual.index
}

function read(id: unknown) {
  const visit = typeof id === 'number' ? visits.get(id) : undefined
  if (!visit || Date.now() - visit.at > POST_RETURN_VISIT_MAX_AGE_MS) return null
  return visit
}

export function resetPostReturnVisits(scope = viewer) {
  viewer = scope
  departure = returned = activeDetail = null
  detailReplacement = null
  committed = null
  visits.clear()
}

export function setPostReturnViewer(scope: string) {
  if (scope !== viewer) resetPostReturnVisits(scope)
}

function anchorElement(link: HTMLElement) {
  return link.closest<HTMLElement>(anchorSelector) || link
}

function sameDetail(visit: Visit, url: string, entry: Entry) {
  return visit.detail === url && visit.detailEntry !== null && matchesEntry(visit.detailEntry, entry)
}

function scrollShell(element?: HTMLElement | null) {
  return element?.closest<HTMLElement>(contentSelector) || document.querySelector<HTMLElement>(contentSelector) || document.body
}

function isScrollable(element: HTMLElement) {
  return /^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY)
}

function innerScroller(element: HTMLElement) {
  for (let parent = element.parentElement; parent && parent !== document.body && parent !== document.documentElement; parent = parent.parentElement) {
    if (isScrollable(parent) && (parent.scrollTop !== 0 || parent.scrollHeight > parent.clientHeight + 1)) return parent
  }
  return null
}

function elementPath(root: HTMLElement, element: HTMLElement) {
  const path: number[] = []
  let node = element
  while (node !== root) {
    const parent = node.parentElement
    if (!parent) return null
    path.unshift(Array.prototype.indexOf.call(parent.children, node))
    node = parent
  }
  return path
}

function fromPath(root: HTMLElement, path: readonly number[]) {
  let node: Element | undefined = root
  for (const index of path) node = node?.children[index]
  return node instanceof HTMLElement && isScrollable(node) ? node : null
}

function relativeTop(element: HTMLElement, scroller: HTMLElement) {
  return element.getBoundingClientRect().top - scroller.getBoundingClientRect().top - scroller.clientTop
}

export function capturePostReturn(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
    !(event.target instanceof Element)) return
  const link = event.target.closest<HTMLAnchorElement>('a[href]')
  if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return
  const target = new URL(link.href)
  if (target.origin !== window.location.origin || !detailPath(target.pathname) || target.pathname === window.location.pathname) return
  const anchor = anchorElement(link)
  const scope = sourceScopes.find((selector) => link.closest(selector)) || null
  const scroller = innerScroller(anchor)
  const shell = scrollShell(anchor)
  const outsideShell = !!scroller && !shell.contains(scroller)
  const path = scroller ? elementPath(outsideShell ? document.body : shell, scroller) : null
  const id = ++serial
  const source = current()
  const listPostIds = publicListSource(source)
    ? [...(scope ? link.closest(scope) || shell : shell).querySelectorAll<HTMLAnchorElement>('a[href]')]
      .filter(candidate => candidate.origin === window.location.origin && candidate.getClientRects().length > 0)
      .map(candidate => /^\/posts\/([^/]+)\/?$/.exec(candidate.pathname)?.[1] ?? '')
      .filter(id => /^[a-zA-Z0-9_-]{1,80}$/.test(id))
    : []
  visits.set(id, {
    source, listPostIds: normalizeNextPostIds([...new Set(listPostIds)].slice(0, POST_NEXT_MAX_CAPTURED_IDS), POST_NEXT_MAX_CAPTURED_IDS) ?? [],
    nextScan: null,
    sourceEntry: historyEntry(), detail: route(target), detailEntry: null,
    anchor: target.pathname, anchorId: anchor.hasAttribute('data-post-return-anchor') ? anchor.id || null : null, scope, top: anchor.getBoundingClientRect().top, y: window.scrollY,
    inner: scroller ? { path, outsideShell, y: scroller.scrollTop, offset: relativeTop(anchor, scroller) } : null,
    at: Date.now(),
  })
  if (visits.size > 32) visits.delete(visits.keys().next().value!)
  departure = id
  returned = null
  // The in-memory departure survives transient failures or a Next history
  // commit replacing our custom state between this capture and router.push().
  try { window.history.replaceState({ ...state(), [sourceKey]: id }, '') } catch { /* marker is optional */ }
}

export function notePostReturnPop(event: PopStateEvent) {
  departure = null
  detailReplacement = null
  const url = current()
  const entry = historyEntry()
  const marker = event.state?.[sourceKey]
  const id = activeDetail ?? marker
  const visit = read(id)
  // A URL by itself does not identify a return. Require the preceding
  // committed detail from a recorded click and the exact original source.
  // Chromium additionally proves the original navigation entry's stable key.
  // On browsers without Navigation API this still demands a same-tab
  // observed transition; a shared/direct detail URL cannot create it.
  returned = visit && committed && sameDetail(visit, committed.url, committed.entry)
    && visit.source === url && matchesEntry(visit.sourceEntry, entry)
    && (marker === undefined || marker === id) ? id : null
  committed = { url, entry }
}

function detailVisitForEntry(url: string, entry: Entry) {
  const marker = state()[entryKey]
  const marked = read(marker)
  if (marked && sameDetail(marked, url, entry)) return marker as number
  if (entry.key !== null) {
    for (const [id, visit] of visits) {
      if (read(id) && sameDetail(visit, url, entry)) return id
    }
  }
  return null
}

export function finishPostNavigation() {
  const url = current()
  const entry = historyEntry()
  committed = { url, entry }
  if (detailReplacement?.target === url) {
    const replaced = read(detailReplacement.id)
    const id = detailReplacement.id
    detailReplacement = null
    departure = returned = null
    if (replaced && (replaced.sourceEntry.index === null || entry.index === null || entry.index === replaced.sourceEntry.index + 1)) {
      replaced.detail = url
      replaced.nextScan = null
      replaced.detailEntry = entry
      activeDetail = id
      try { window.history.replaceState({ ...state(), [entryKey]: id }, '') } catch { /* in-memory return */ }
      return
    }
  }
  // A different navigation cancels an uncommitted replacement.
  if (detailReplacement && activeDetail !== detailReplacement.id) detailReplacement = null
  if (read(returned)?.source !== url) returned = null
  const visit = read(departure)
  if (visit?.source === url) return
  const id = departure
  departure = null
  if (visit?.detail !== url
    || (visit.sourceEntry.index !== null && entry.index !== null && entry.index !== visit.sourceEntry.index + 1)) {
    const existing = read(activeDetail)
    if (!existing || !sameDetail(existing, url, entry)) activeDetail = detailVisitForEntry(url, entry)
    return
  }
  visit.detailEntry = entry
  activeDetail = id
  try { window.history.replaceState({ ...state(), [entryKey]: id }, '') } catch { /* use the in-memory return */ }
}

export function getPostBrowsingVisit(scope: string) {
  if (typeof window === 'undefined' || scope !== viewer) return null
  const id = detailVisitForEntry(current(), historyEntry())
  const visit = read(id)
  return visit ? { source: visit.source, listPostIds: visit.listPostIds, nextScan: visit.nextScan } : null
}

/** Resume after only a server-confirmed wholly unavailable batch. */
export function recordPostNextBatch(scope: string, postId: string, lastCheckedId: string) {
  if (scope !== viewer || !normalizeNextPostIds([lastCheckedId]) || new URL(window.location.href).pathname !== '/posts/' + encodeURIComponent(postId)) return
  const visit = read(detailVisitForEntry(current(), historyEntry()))
  if (visit) visit.nextScan = { postId, lastCheckedId }
}

/** Replace the detail history entry, not the captured list/source entry. */
export function preparePostDetailReplacement(href: string) {
  const id = detailVisitForEntry(current(), historyEntry())
  if (id === null || !read(id)) return
  const url = new URL(href, window.location.origin)
  if (url.origin !== window.location.origin || !detailPath(url.pathname)) return
  detailReplacement = { id, target: route(url) }
}

export function canGoBackToPostSource(expected?: string | null) {
  // A shared URL and history.length don't prove which page precedes it.
  const id = detailVisitForEntry(current(), historyEntry())
  const visit = read(id)
  return Boolean(visit && (!expected || visit.source === expected))
}

/**
 * A same-page update can replace the detail entry's custom history state.
 * Fall back only to the source of this tab's captured and committed visit,
 * never to an unverified URL parameter or an old snapshot from another visit.
 */
export function preparePostSourceReplacement() {
  const visit = read(activeDetail)
  if (!visit || !sameDetail(visit, current(), historyEntry())) return null
  returned = activeDetail
  return visit.source
}

export function getPostReturnVisit() {
  if (typeof window === 'undefined') return null
  const visit = read(returned)
  return visit?.source === current() ? visit : null
}

function findAnchor(root: HTMLElement, path: string, anchorId: string | null) {
  if (anchorId) {
    const anchor = document.getElementById(anchorId)
    return anchor && root.contains(anchor) && anchor.getClientRects().length ? anchor : null
  }
  for (const link of root.querySelectorAll<HTMLAnchorElement>('a[href]')) {
    if (link.origin === window.location.origin && link.pathname === path && link.getClientRects().length) {
      const anchor = anchorElement(link)
      if (anchor.getClientRects().length) return anchor
    }
  }
  return null
}

export function restorePostReturnVisit() {
  const visit = getPostReturnVisit()
  if (!visit) return
  const currentVisit: Visit = visit
  const content = document.querySelector<HTMLElement>(contentSelector)
  const start = performance.now()
  const inputEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
  let frame = 0
  let settled = false
  let lastPosition: { window: number; inner: number | null; since: number } | null = null
  let lastAnchor: HTMLElement | null = null
  let lastScope: HTMLElement | null = null
  const observed = new Set<HTMLElement>()
  const watchSize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
  const watchLayout = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule)
  const safetyTimer = window.setTimeout(() => restore(true), 4000)

  function stop() {
    if (settled) return
    settled = true
    window.cancelAnimationFrame(frame)
    window.clearTimeout(safetyTimer)
    watchSize?.disconnect()
    watchLayout?.disconnect()
    content?.removeAttribute(pendingAttribute)
    for (const type of inputEvents) window.removeEventListener(type, stop)
  }

  function schedule() {
    if (!settled && !frame) frame = window.requestAnimationFrame(() => {
      frame = 0
      restore()
    })
  }

  function observe(element: HTMLElement | null) {
    if (!element || !watchSize || observed.has(element)) return
    observed.add(element)
    watchSize.observe(element)
  }

  function restore(expired = false) {
    if (getPostReturnVisit() !== currentVisit) return stop()
    const shell = scrollShell()
    const scope = currentVisit.scope && !shell.matches(currentVisit.scope)
      ? shell.querySelector<HTMLElement>(currentVisit.scope)
      : shell
    const anchor = scope ? findAnchor(scope, currentVisit.anchor, currentVisit.anchorId) : null
    if (anchor !== lastAnchor || scope !== lastScope) lastPosition = null
    lastAnchor = anchor
    lastScope = scope
    const inner = currentVisit.inner
    const scroller = inner && ((anchor && innerScroller(anchor)) || (inner.path && fromPath(inner.outsideShell ? document.body : shell, inner.path)))
    observe(scope)
    observe(anchor)
    observe(scroller || null)

    const maxWindow = Math.max(0, (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight)
    const windowTarget = anchor && !inner
      ? Math.max(0, window.scrollY + anchor.getBoundingClientRect().top - currentVisit.top)
      : currentVisit.y
    const maxInner = scroller ? Math.max(0, scroller.scrollHeight - scroller.clientHeight) : 0
    const innerTarget = scroller && inner
      ? anchor && scroller.contains(anchor)
        ? Math.max(0, scroller.scrollTop + relativeTop(anchor, scroller) - inner.offset)
        : inner.y
      : null
    const nextWindow = Math.min(windowTarget, maxWindow)
    const nextInner = innerTarget !== null ? Math.min(innerTarget, maxInner) : null
    const reachedGeometry = !!scope && windowTarget <= maxWindow + 1
      && (!inner || !!scroller && innerTarget !== null && innerTarget <= maxInner + 1)
    const atPosition = Math.abs(window.scrollY - nextWindow) <= 1
      && (nextInner === null || !scroller || Math.abs(scroller.scrollTop - nextInner) <= 1)

    if (anchor || reachedGeometry || expired) {
      if (Math.abs(window.scrollY - nextWindow) > 1) window.scrollTo({ top: nextWindow, behavior: 'instant' })
      if (scroller && nextInner !== null && Math.abs(scroller.scrollTop - nextInner) > 1) {
        scroller.scrollTo({ top: nextInner, behavior: 'instant' })
      }
    }

    if (expired) return stop()
    if (reachedGeometry && (anchor || performance.now() - start >= 200)) {
      // Unhide only after applying real scroll with enough laid-out content.
      // Continue quietly after first paint to catch browser-native or late
      // masonry changes; a clamp or an overwrite never counts as settled.
      content?.removeAttribute(pendingAttribute)
      const now = performance.now()
      const stable = atPosition && lastPosition && Math.abs(lastPosition.window - nextWindow) <= 1 && lastPosition.inner === nextInner
      if (stable && lastPosition && now - lastPosition.since >= 120) return stop()
      if (!stable) lastPosition = { window: nextWindow, inner: nextInner, since: now }
    } else {
      lastPosition = null
    }

    // Native restoration runs independently of observers in the first
    // frames. Afterwards wait for actual DOM/size changes or the safety cap.
    if (reachedGeometry || performance.now() - start < 240) schedule()
  }

  content?.setAttribute(pendingAttribute, '')
  const shell = scrollShell()
  observe(shell)
  watchLayout?.observe(shell, { childList: true, subtree: true })
  for (const type of inputEvents) window.addEventListener(type, stop, { passive: true })
  restore()
  return stop
}
