// Permission-bearing feed rows and action hints never go into browser storage.
// The verified account scope comes from the server page, not from a URL or localStorage.
export function createNavigationMemory<T>({ ttlMs, maxEntries, maxBytes }: {
  ttlMs: number; maxEntries: number; maxBytes: number
}) {
  const entries = new Map<string, { value: T; savedAt: number; expiresAt: number; bytes: number }>()
  let scope: string | null = null
  let generation = 0
  let totalBytes = 0
  function remove(key: string) {
    const entry = entries.get(key)
    if (!entry) return
    totalBytes -= entry.bytes
    entries.delete(key)
  }
  function clear() {
    entries.clear()
    totalBytes = 0
    generation += 1
  }
  function open(viewer: string) {
    if (scope !== viewer) { clear(); scope = viewer }
    return generation
  }
  return {
    open,
    generationFor(viewer: string) { return scope === viewer ? generation : -1 },
    clear() { clear(); scope = null },
    get(viewer: string, key: string, now = Date.now()): T | undefined {
      if (scope !== viewer) return
      const entry = entries.get(key)
      if (!entry) return
      if (entry.savedAt > now || now > entry.expiresAt) { remove(key); return }
      entries.delete(key)
      entries.set(key, entry)
      return entry.value
    },
    put(viewer: string, expected: number, key: string, value: T, savedAt = Date.now(), entryTtlMs = ttlMs) {
      if (scope !== viewer || generation !== expected || key.length > 2048) return
      let bytes: number
      try { bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength } catch { return }
      remove(key)
      if (bytes > maxBytes) return
      entries.set(key, { value, savedAt, expiresAt: savedAt + entryTtlMs, bytes })
      totalBytes += bytes
      for (const key of entries.keys()) {
        if (entries.size <= maxEntries && totalBytes <= maxBytes) break
        remove(key)
      }
    },
    invalidate(matches: (key: string) => boolean) {
      generation += 1
      for (const key of entries.keys()) if (matches(key)) remove(key)
      return generation
    },
  }
}
