import { createNavigationMemory } from './navigation-memory'
import type { UnifiedNotification } from './notifications'

// Only RAM across client route mounts. The server-verified viewer owns the
// single scope. Account switches and sign-out erase it.
export const notificationNavigationMemory = createNavigationMemory<{
  items: UnifiedNotification[]
  validatedAt?: number
  pagination: { page: number; pageSize: number; total: number; totalPages: number }
}>({ ttlMs: 90_000, maxEntries: 12, maxBytes: 600_000 })

// Confirmed receipts prevent a stale route snapshot from relighting a row.
// No content is stored; sign-out and account changes clear this scope too.
export const notificationReadMemory = createNavigationMemory<string>({
  ttlMs: 120_000, maxEntries: 160, maxBytes: 16_000,
})
