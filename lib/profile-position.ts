const PREFIX = 'profile-works:'
const POSITION_PREFIX = 'ecfc:profile-position:v1:'
let positionGeneration = 0
export function currentProfilePositionGeneration() { return positionGeneration }
const MAX_ENTRIES = 12
const TTL_MS = 30 * 60 * 1000
export const MAX_PROFILE_REPLAY_PAGES = 8
type Position = { page: number; scrollY: number; savedAt: number }
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

function runtimeStorage(): Store | undefined {
  try { return typeof window === 'undefined' ? undefined : window.sessionStorage } catch { return undefined }
}
function keys(storage: Store) {
  return Array.from({ length: storage.length }, (_, i) => storage.key(i)).filter((value): value is string => !!value)
}
function parse(raw: string | null, now: number): Position | undefined {
  try {
    if (!raw) return
    const value = JSON.parse(raw)
    if (value && Number.isSafeInteger(value.page) && value.page > 0 && Number.isFinite(value.scrollY) && value.scrollY >= 0 &&
      Number.isFinite(value.savedAt) && value.savedAt <= now && now - value.savedAt <= TTL_MS) {
      return { page: value.page, scrollY: value.scrollY, savedAt: value.savedAt }
    }
  } catch { /* corrupt entries are cache misses */ }
}
function key(ownerId: string, groupId: string) {
  return POSITION_PREFIX + JSON.stringify([ownerId, groupId])
}

export function clearLegacyProfileSnapshots(storage = runtimeStorage()) {
  if (!storage) return
  try {
    for (const name of keys(storage)) if (name.startsWith(PREFIX)) storage.removeItem(name)
  } catch { /* storage may be unavailable */ }
}

export function readProfilePosition(ownerId: string, groupId: string, storage = runtimeStorage(), now = Date.now()) {
  if (!storage) return
  try {
    const name = key(ownerId, groupId)
    const value = parse(storage.getItem(name), now)
    if (!value) storage.removeItem(name)
    return value
  } catch { /* storage may be unavailable */ }
}

export function saveProfilePosition(ownerId: string, groupId: string, page: number, scrollY: number, storage = runtimeStorage(), now = Date.now()) {
  if (!storage || !ownerId || ownerId.length > 128 || groupId.length > 128 || !Number.isSafeInteger(page) || page < 1 ||
    !Number.isFinite(scrollY) || scrollY < 0) return
  try {
    const name = key(ownerId, groupId)
    storage.setItem(name, JSON.stringify({ page: Math.min(page, MAX_PROFILE_REPLAY_PAGES), scrollY, savedAt: now }))
    const valid = keys(storage).filter((entry) => entry.startsWith(POSITION_PREFIX)).flatMap((entry) => {
      const value = parse(storage.getItem(entry), now)
      if (!value) { storage.removeItem(entry); return [] }
      return [{ entry, savedAt: value.savedAt }]
    })
    valid.sort((a, b) => {
      if (a.entry === name) return -1
      if (b.entry === name) return 1
      return b.savedAt - a.savedAt
    })
    for (const entry of valid.slice(MAX_ENTRIES)) storage.removeItem(entry.entry)
  } catch { /* storage may be unavailable */ }
}


export function clearProfilePositions(storage = runtimeStorage()) {
  // pagehide can run after logout; an old hosted page must not put its cursor back.
  positionGeneration += 1
  if (!storage) return
  try {
    for (const name of keys(storage)) {
      if (name.startsWith(PREFIX) || name.startsWith(POSITION_PREFIX)) storage.removeItem(name)
    }
  } catch { /* storage may be unavailable */ }
}
