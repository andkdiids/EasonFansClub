import { normalizePostReturnTo } from './post-navigation'

const key = 'ecfc-post-composer-saved:v1'
const sourceKey = 'ecfc-post-composer-source:v1'
const ttl = 30 * 60_000
type Marker = { viewer: string; route: string; at: number; y: number | null }

export function savedDraftForumHref(returnTo?: string | null) {
  const normalized = normalizePostReturnTo(returnTo)
  return normalized && /^\/forum\/?(?:[?#]|$)/.test(normalized)
    ? normalized.split('#')[0] : '/forum'
}
function parseMarker(raw: string | null, viewer: string, route: string, now: number): Marker | null {
  try {
    const value = JSON.parse(raw || 'null')
    if (value?.viewer !== viewer || value?.route !== route || !Number.isFinite(value.at) ||
      now < value.at || now - value.at > ttl ||
      (value.y !== null && (!Number.isFinite(value.y) || value.y < 0))) return null
    return { viewer, route, at: value.at, y: value.y }
  } catch { return null }
}
export function markForumComposerSource(storage: Storage, viewer: string, route: string, y: number, now = Date.now()) {
  if (savedDraftForumHref(route) !== route) return
  try { storage.setItem(sourceKey, JSON.stringify({ viewer, route, at: now, y: Math.max(0, y) })) }
  catch { /* restricted storage must never prevent editing */ }
}
export function markSavedDraftForumReturn(storage: Storage, viewer: string, returnTo?: string | null, now = Date.now()) {
  try {
    const source = parseMarker(storage.getItem(sourceKey), viewer, savedDraftForumHref(returnTo), now)
    const route = source?.route ?? '/forum'
    storage.setItem(key, JSON.stringify({ viewer, route, at: now, y: source?.y ?? null }))
    storage.removeItem(sourceKey)
    return { route, restoreScroll: source?.y != null }
  } catch { return { route: '/forum', restoreScroll: false } }
}
export function consumeSavedDraftForumReturn(storage: Storage, viewer: string, route: string, now = Date.now()) {
  try {
    const marker = parseMarker(storage.getItem(key), viewer, route, now)
    if (marker) storage.removeItem(key)
    return marker
  } catch { return null }
}
