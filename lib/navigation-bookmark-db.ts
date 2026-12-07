/**
 * Single-slot, versioned browser store. Only an opaque, server-scoped memoir
 * chapter coordinate may enter it, never report content or a credential.
 */
const databaseName = 'ecfc-navigation-bookmarks'
const storeName = 'positions'
const slot = 'memoir'
const openLimitMs = 450
const ttlMs = 7 * 24 * 60 * 60 * 1000
type Bookmark = { scope: string; chapter: number; savedAt: number }
let generation = 0
let latestWrite = 0

function validScope(scope: string) { return /^[a-f0-9]{32}$/.test(scope) }
function validChapter(chapter: number, last: number) {
  return Number.isSafeInteger(chapter) && chapter >= 0 && chapter <= Math.min(255, last)
}

async function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return null
  return new Promise(resolve => {
    let settled = false
    const finish = (db: IDBDatabase | null) => {
      if (settled) { db?.close(); return }
      settled = true
      clearTimeout(timer)
      resolve(db)
    }
    const timer = setTimeout(() => finish(null), openLimitMs)
    try {
      const opening = indexedDB.open(databaseName, 1)
      opening.onupgradeneeded = () => opening.result.createObjectStore(storeName)
      opening.onsuccess = () => finish(opening.result)
      opening.onerror = opening.onblocked = () => finish(null)
    } catch { finish(null) }
  })
}

async function transaction<T>(operation: (store: IDBObjectStore) => IDBRequest<T> | undefined): Promise<{ ok: boolean; value?: T }> {
  const db = await openDatabase()
  if (!db) return { ok: false }
  return new Promise(resolve => {
    try {
      const tx = db.transaction(storeName, 'readwrite')
      const request = operation(tx.objectStore(storeName))
      tx.oncomplete = () => { db.close(); resolve({ ok: true, value: request?.result }) }
      tx.onabort = tx.onerror = () => { db.close(); resolve({ ok: false }) }
    } catch { db.close(); resolve({ ok: false }) }
  })
}

export async function readNavigationBookmark(scope: string, last: number): Promise<number | null> {
  if (!validScope(scope)) return null
  const expected = generation
  const result = await transaction<Bookmark>(store => {
    if (expected !== generation) return
    const read = store.get(slot) as IDBRequest<Bookmark>
    read.onsuccess = () => {
      const value = read.result
      const now = Date.now()
      if (value !== undefined && (!value || value.scope !== scope || !validChapter(value.chapter, last) ||
        !Number.isFinite(value.savedAt) || value.savedAt > now || now - value.savedAt > ttlMs)) {
        store.delete(slot)
      }
    }
    return read
  })
  const value = result.value
  const now = Date.now()
  if (expected !== generation || !value || value.scope !== scope || !validChapter(value.chapter, last) ||
    !Number.isFinite(value.savedAt) || value.savedAt > now || now - value.savedAt > ttlMs) return null
  return value.chapter
}

export async function saveNavigationBookmark(scope: string, chapter: number, last: number) {
  if (!validScope(scope) || !validChapter(chapter, last)) return
  const expected = generation
  const write = ++latestWrite
  await transaction(store => {
    if (expected !== generation || write !== latestWrite) return
    return store.put({ scope, chapter, savedAt: Date.now() } satisfies Bookmark, slot)
  })
}

export async function clearNavigationBookmark() {
  generation++
  const result = await transaction(store => store.clear())
  return result.ok
}
