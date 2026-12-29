import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { POST_VIEW_WINDOW_MS } from '@/lib/post-views'

const MAX_LOCAL_KEYS = 4096

export async function persistAccountPostBrowse(db: Pick<PrismaClient, '$executeRaw'>, userId: string, postId: string, now: number) {
  const viewedAt = new Date(now)
  const cutoff = new Date(now - POST_VIEW_WINDOW_MS)
  await db.$executeRaw`
    INSERT INTO ProfilePostViewHistory (id, userId, postId, viewedAt)
    VALUES (${randomUUID()}, ${userId}, ${postId}, ${viewedAt})
    ON DUPLICATE KEY UPDATE viewedAt = IF(viewedAt <= ${cutoff}, ${viewedAt}, viewedAt)
  `
}

// Hash-key cache only. Unlike the public count cookie, this records the first
// verified request from an account even when that request does not count again.
export function createPostBrowseRecorder() {
  const eligibleAfter = new Map<string, number>()
  return async (db: Pick<PrismaClient, '$executeRaw'>, userId: string, postId: string, key: string, now: number) => {
    const next = eligibleAfter.get(key)
    if (next !== undefined && next > now) return
    eligibleAfter.delete(key)
    if (eligibleAfter.size >= MAX_LOCAL_KEYS) {
      const oldest = eligibleAfter.keys().next().value
      if (oldest !== undefined) eligibleAfter.delete(oldest)
    }
    const retryAfter = now + POST_VIEW_WINDOW_MS
    eligibleAfter.set(key, retryAfter)
    try {
      // Atomic across workers; a stale request must not move history backwards.
      await persistAccountPostBrowse(db, userId, postId, now)
    } catch {
      // A deleted post/account or unavailable table cannot break public views.
      // Avoid logging user/post IDs or SQL parameters.
      if (eligibleAfter.get(key) === retryAfter) eligibleAfter.delete(key)
    }
  }
}

export const recordAccountPostBrowse = createPostBrowseRecorder()
