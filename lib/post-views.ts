import { createHash } from 'node:crypto'

export const POST_VIEW_WINDOW_MS = 20 * 60 * 1000
export const POST_VIEW_HISTORY_COOKIE = 'efc_post_view_history'
export const POST_VIEWER_COOKIE = 'efc_viewer'
const MAX_HISTORY_ENTRIES = 50
const COOKIE_PREFIX = 'v2.'
// The browser-only deduplication token needs no full SHA-256 digest. Keep
// 128 bits of the existing identity-bound digest and the exact 48-bit ms
// timestamp, so 50 records fit comfortably below a 4KiB upstream header.
const COOKIE_KEY_BYTES = 16
const COOKIE_TIMESTAMP_BYTES = 6
const RECORD_BYTES = COOKIE_KEY_BYTES + COOKIE_TIMESTAMP_BYTES
const MAX_TIMESTAMP = 2 ** (COOKIE_TIMESTAMP_BYTES * 8) - 1
const MAX_LEGACY_COOKIE_BYTES = 8192
export const MAX_POST_VIEW_COOKIE_LENGTH = COOKIE_PREFIX.length + Math.ceil(MAX_HISTORY_ENTRIES * RECORD_BYTES * 4 / 3)

export type PostViewHistory = Record<string, number>

export function createPostViewKey(postId: string, viewerIdentity: string) {
  // Keep the full original digest for server-side view and browse recording.
  return createHash('sha256').update(`${viewerIdentity}:${postId}`).digest('base64url')
}

function cookieKey(value: string): string | null {
  if (!/^[A-Za-z0-9_-]{22}$|^[A-Za-z0-9_-]{43}$/.test(value)) return null
  const raw = Buffer.from(value, 'base64url')
  if ((raw.length !== COOKIE_KEY_BYTES && raw.length !== 32) || raw.toString('base64url') !== value) return null
  return raw.subarray(0, COOKIE_KEY_BYTES).toString('base64url')
}
function validTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIMESTAMP
}
function normalized(entries: [string, unknown][], now?: number): PostViewHistory {
  const unique = new Map<string, number>()
  for (const [rawKey, timestamp] of entries) {
    const key = cookieKey(rawKey)
    if (!key || !validTimestamp(timestamp) || (now !== undefined && (timestamp > now || now - timestamp >= POST_VIEW_WINDOW_MS))) continue
    unique.set(key, Math.max(timestamp, unique.get(key) ?? 0))
  }
  return Object.fromEntries([...unique].sort((a,b)=>b[1]-a[1]).slice(0,MAX_HISTORY_ENTRIES))
}

export function parsePostViewHistory(value: string | undefined, now = Date.now()): PostViewHistory {
  if (!value || value.length > MAX_LEGACY_COOKIE_BYTES) return {}
  try {
    if (value.startsWith(COOKIE_PREFIX)) {
      if (value.length > MAX_POST_VIEW_COOKIE_LENGTH) return {}
      const encoded = value.slice(COOKIE_PREFIX.length)
      const raw = Buffer.from(encoded, 'base64url')
      if (raw.toString('base64url') !== encoded || raw.length % RECORD_BYTES !== 0 || raw.length > MAX_HISTORY_ENTRIES * RECORD_BYTES) return {}
      const entries: [string, number][] = []
      for (let offset=0;offset<raw.length;offset+=RECORD_BYTES) {
        entries.push([raw.subarray(offset,offset+COOKIE_KEY_BYTES).toString('base64url'), raw.readUIntBE(offset+COOKIE_KEY_BYTES, COOKIE_TIMESTAMP_BYTES)])
      }
      return normalized(entries,now)
    }
    // Existing cookies were base64url JSON with full SHA-256 keys. Read
    // them without requiring users to clear cookies or losing recent views.
    const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return normalized(Object.entries(parsed),now)
  } catch {
    return {}
  }
}

export function shouldCountPostView(history: PostViewHistory, key: string, now = Date.now()) {
  const short = cookieKey(key)
  const previous = Math.max(history[key] ?? -1, short ? history[short] ?? -1 : -1)
  return previous < 0 || now - previous >= POST_VIEW_WINDOW_MS
}

export function recordPostView(history: PostViewHistory, key: string, now = Date.now()) {
  const current = normalized(Object.entries(history), now)
  const short = cookieKey(key)
  // Keep the original counted timestamp while still within the 20-minute window.
  if (!short || current[short] !== undefined) return current
  return normalized([...Object.entries(current), [short, now]], now)
}

export function serializePostViewHistory(history: PostViewHistory) {
  const entries=Object.entries(normalized(Object.entries(history)))
  const raw=Buffer.alloc(entries.length*RECORD_BYTES)
  for (let i=0;i<entries.length;i++) {
    const [key,timestamp]=entries[i]!
    const offset=i*RECORD_BYTES
    Buffer.from(key,'base64url').copy(raw,offset)
    raw.writeUIntBE(timestamp,offset+COOKIE_KEY_BYTES,COOKIE_TIMESTAMP_BYTES)
  }
  return COOKIE_PREFIX+raw.toString('base64url')
}
