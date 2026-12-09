// Ephemeral, tab-local return bookmarks. No feed rows or permissions are stored in history.
type Visit = { source: string; detail: string; anchor: string; top: number; y: number; at: number }
const sourceKey = '__ecfcPostSource'
const entryKey = '__ecfcPostDetailVisit'
const visits = new Map<number, Visit>()
export const POST_RETURN_VISIT_MAX_AGE_MS = 10 * 60_000
const pendingAttribute = 'data-post-return-pending'
let serial = 0
let departure: number | null = null
let returned: number | null = null
let activeDetail: number | null = null
let viewer = ''

const current = () => window.location.pathname + window.location.search
const route = (url: URL) => url.pathname + url.search
const state = () => window.history.state || {}
const detailPath = (path: string) => /^\/(?:posts\/(?!new(?:\/|$))|anywhere-door\/|salon\/)[^/]+\/?$/.test(path)

function read(id: unknown) {
  const visit = typeof id === 'number' ? visits.get(id) : undefined
  if (!visit || Date.now() - visit.at > POST_RETURN_VISIT_MAX_AGE_MS) return null
  return visit
}

export function resetPostReturnVisits(scope = viewer) {
  viewer = scope
  departure = returned = activeDetail = null
  visits.clear()
}

export function setPostReturnViewer(scope: string) {
  if (scope !== viewer) resetPostReturnVisits(scope)
}

function anchorElement(link: HTMLElement) {
  return link.closest<HTMLElement>('[data-post-return-anchor], [data-post-id], article') || link
}

export function capturePostReturn(event: MouseEvent) {
  if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey ||
    !(event.target instanceof Element)) return
  const link = event.target.closest<HTMLAnchorElement>('a[href]')
  if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download')) return
  const target = new URL(link.href)
  if (target.origin !== window.location.origin || !detailPath(target.pathname) || target.pathname === window.location.pathname) return
  const anchor = anchorElement(link)
  const id = ++serial
  visits.set(id, { source: current(), detail: route(target), anchor: target.pathname, top: anchor.getBoundingClientRect().top, y: window.scrollY, at: Date.now() })
  if (visits.size > 32) visits.delete(visits.keys().next().value!)
  try {
    window.history.replaceState({ ...state(), [sourceKey]: id }, '')
    departure = id
  } catch {
    visits.delete(id)
    departure = null
  }
}

export function notePostReturnPop(event: PopStateEvent) {
  departure = null
  const id = event.state?.[sourceKey]
  returned = read(id)?.source === current() ? id : null
}

export function finishPostNavigation() {
  const url = current()
  if (read(returned)?.source !== url) returned = null
  const visit = read(departure)
  if (visit?.source === url) return
  const id = departure
  departure = null
  if (visit?.detail !== url) {
    const candidate = state()[entryKey]
    if (read(activeDetail)?.detail !== url) activeDetail = read(candidate)?.detail === url ? candidate : null
    return
  }
  activeDetail = id
  try { window.history.replaceState({ ...state(), [entryKey]: id }, '') } catch { /* use the in-memory return */ }
}

export function canGoBackToPostSource(expected?: string | null) {
  // A shared URL and history.length don't prove which page precedes it.
  const visit = read(state()[entryKey])
  return Boolean(visit && visit.detail === current() && (!expected || visit.source === expected))
}

/**
 * A same-page update can replace the detail entry's custom history state.
 * Fall back only to the source of this tab's captured and committed visit,
 * never to an unverified URL parameter or an old snapshot from another visit.
 */
export function preparePostSourceReplacement() {
  const visit = read(activeDetail)
  if (!visit || visit.detail !== current()) return null
  returned = activeDetail
  return visit.source
}

export function getPostReturnVisit() {
  if (typeof window === 'undefined') return null
  const visit = read(returned)
  // Native Back was authenticated from the actual PopStateEvent, before the
  // router could rewrite it. An explicit replacement was authenticated above.
  return visit?.source === current() ? visit : null
}

function findAnchor(path: string) {
  for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href]')) {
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
  let frame = 0
  let settled = false
  let lastPosition: number | null = null
  let observer: MutationObserver | null = null
  const content = document.querySelector<HTMLElement>('.app-page-content')
  const start = performance.now()
  const stop = () => {
    if (settled) return
    settled = true
    window.cancelAnimationFrame(frame)
    observer?.disconnect()
    content?.removeAttribute(pendingAttribute)
    window.removeEventListener('wheel', stop)
    window.removeEventListener('touchstart', stop)
    window.removeEventListener('pointerdown', stop)
    window.removeEventListener('keydown', stop)
  }
  const restore = () => {
    if (getPostReturnVisit() !== visit) return stop()
    window.cancelAnimationFrame(frame)
    const anchor = findAnchor(visit.anchor)
    const maximum = Math.max(0, (document.scrollingElement?.scrollHeight ?? 0) - window.innerHeight)
    const top = anchor ? Math.max(0, window.scrollY + anchor.getBoundingClientRect().top - visit.top) : visit.y
    const expired = performance.now() - start > 1000
    if (anchor || expired) {
      const destination = Math.min(top, maximum)
      const alreadyAtDestination = Math.abs(window.scrollY - destination) <= 1
      window.scrollTo({ top: destination, behavior: 'instant' })
      // A mounted anchor can still be waiting for its final masonry geometry.
      // Do not count a scroll clamped by the short loading layout as restored.
      const reached = top <= maximum + 1
      if (reached || expired) content?.removeAttribute(pendingAttribute)
      if (expired || (reached && alreadyAtDestination && lastPosition !== null && Math.abs(lastPosition - destination) <= 1)) return stop()
      lastPosition = destination
    }
    frame = window.requestAnimationFrame(restore)
  }
  if (content && !findAnchor(visit.anchor)) {
    content.setAttribute(pendingAttribute, '')
    observer = new MutationObserver(restore)
    observer.observe(content, { childList: true, subtree: true })
  }
  window.addEventListener('wheel', stop, { passive: true })
  window.addEventListener('touchstart', stop, { passive: true })
  window.addEventListener('pointerdown', stop, { passive: true })
  window.addEventListener('keydown', stop)
  restore()
  return stop
}
