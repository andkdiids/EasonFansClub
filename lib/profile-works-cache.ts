export const PROFILE_WORKS_CACHE_PREFIX = 'profile-works:'
export const DELETED_POST_MARKER = 'ecfc:deleted-post-id'

type StorageLike = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

function sessionStorageOrNull(): StorageLike | null {
  if (typeof window === 'undefined' || !window.sessionStorage) return null
  return window.sessionStorage
}

/** Remember the deleted post id so the profile page can evict it immediately. */
export function markPostDeleted(postId: string, storage: StorageLike | null = sessionStorageOrNull()) {
  if (!storage || !postId) return
  try { storage.setItem(DELETED_POST_MARKER, postId) } catch { /* storage can be unavailable */ }
}

export function consumeDeletedPostId(storage: StorageLike | null = sessionStorageOrNull()): string | null {
  if (!storage) return null
  try {
    const postId = storage.getItem(DELETED_POST_MARKER)
    storage.removeItem(DELETED_POST_MARKER)
    return postId || null
  } catch {
    return null
  }
}

/** Update one post's pin/visibility flags in every loaded profile snapshot. */
export function updatePostInProfileWorksCaches(
  postId: string,
  patch: { isProfilePinned?: boolean; isPrivate?: boolean; visibility?: 'PUBLIC' | 'PRIVATE' },
  storage: StorageLike | null = sessionStorageOrNull(),
): number {
  if (!storage || !postId) return 0
  let updated = 0
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (!key?.startsWith(PROFILE_WORKS_CACHE_PREFIX)) continue
    try {
      const raw = storage.getItem(key)
      if (!raw) continue
      const saved = JSON.parse(raw) as { items?: Array<{ id?: string }>; [key: string]: unknown }
      if (!Array.isArray(saved.items)) continue
      let touched = false
      const items = saved.items.map((item) => {
        if (item?.id !== postId) return item
        touched = true
        return { ...item, ...patch }
      })
      if (!touched) continue
      storage.setItem(key, JSON.stringify({ ...saved, items }))
      updated += 1
    } catch {
      // Ignore malformed snapshots.
    }
  }
  return updated
}

/**
 * Remove a deleted post from every profile works snapshot. The snapshot keeps
 * the user's loaded pages and scroll position; only the stale row and its
 * count are changed, so returning from the detail page cannot show a ghost.
 */
export function removePostFromProfileWorksCaches(postId: string, storage: StorageLike | null = sessionStorageOrNull()): number {
  if (!storage || !postId) return 0
  const keys: string[] = []
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index)
    if (key?.startsWith(PROFILE_WORKS_CACHE_PREFIX)) keys.push(key)
  }
  let removed = 0
  for (const key of keys) {
    try {
      const raw = storage.getItem(key)
      if (!raw) continue
      const saved = JSON.parse(raw) as {
        items?: Array<{ id?: string }>
        pagination?: { total?: number }
        [key: string]: unknown
      }
      if (!Array.isArray(saved.items)) continue
      const items = saved.items.filter((item) => item?.id !== postId)
      if (items.length === saved.items.length) continue
      const total = typeof saved.pagination?.total === 'number'
        ? Math.max(0, saved.pagination.total - (saved.items.length - items.length))
        : saved.pagination?.total
      storage.setItem(key, JSON.stringify({
        ...saved,
        items,
        pagination: saved.pagination ? { ...saved.pagination, total } : saved.pagination,
      }))
      removed += saved.items.length - items.length
    } catch {
      // A malformed snapshot must not block deletion navigation.
    }
  }
  return removed
}
