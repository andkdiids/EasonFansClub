/** Client-only, bounded immutable GIF byte cache. Each playback still needs its
 * own current motion grant and fresh object URL; no decoded GIF is retained. */
const maxGifBytes = 7_000_000
const maxCacheBytes = 2 * maxGifBytes
const cache = new Map<string, Blob>()
let cacheBytes = 0
export function validatedMuseumMediaUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.hash ? url : null
  } catch { return null }
}
export function validMuseumMotionBytes(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value < maxGifBytes
}

/** Returns null only when fetch is unavailable/CORS-blocked, for native image fallback.
 * The caller must revoke the returned object URL on every close/cancel. */
export async function prepareMuseumMotionPlayback(url: string, expectedBytes: number, signal: AbortSignal): Promise<string | null> {
  if (!validMuseumMotionBytes(expectedBytes) || !validatedMuseumMediaUrl(url)) throw new Error('motion grant invalid')
  if (signal.aborted) throw new DOMException('Motion cancelled', 'AbortError')
  const key = url + ':' + expectedBytes
  const cached = cache.get(key)
  if (cached) {
    if (signal.aborted) throw new DOMException('Motion cancelled', 'AbortError')
    cache.delete(key); cache.set(key, cached)
    return URL.createObjectURL(cached)
  }
  let response: Response
  try {
    response = await fetch(url, { cache: 'force-cache', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer', signal })
  } catch (error) {
    if (signal.aborted) throw new DOMException('Motion cancelled', 'AbortError')
    if (error instanceof TypeError) return null
    throw error
  }
  if (!response.ok || !response.body) throw new Error('motion unavailable')
  const bytes = new Uint8Array(expectedBytes)
  const reader = response.body.getReader()
  let filled = 0
  let complete = false
  try {
    for (;;) {
      if (signal.aborted) throw new DOMException('Motion cancelled', 'AbortError')
      const { done, value } = await reader.read()
      if (done) { complete = true; break }
      if (filled + value.length > expectedBytes) throw new Error('motion size mismatch')
      bytes.set(value, filled); filled += value.length
    }
  } finally {
    if (!complete) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  if (signal.aborted) throw new DOMException('Motion cancelled', 'AbortError')
  const magic = String.fromCharCode(...bytes.subarray(0, 6))
  if (filled !== expectedBytes || (magic !== 'GIF87a' && magic !== 'GIF89a')) throw new Error('motion invalid')
  const blob = new Blob([bytes], { type: 'image/gif' })
  const duplicate = cache.get(key)
  if (duplicate) { cacheBytes -= duplicate.size; cache.delete(key) }
  while (cacheBytes + blob.size > maxCacheBytes || cache.size >= 2) {
    const oldest = cache.keys().next().value
    if (!oldest) break
    cacheBytes -= cache.get(oldest)!.size; cache.delete(oldest)
  }
  cache.set(key, blob); cacheBytes += blob.size
  return URL.createObjectURL(blob)
}
