import { createNavigationMemory } from './navigation-memory'
import type { getBadgeTaskCenter, getBadgeYearReview } from './badge-phase5'
import type { BadgeGalleryView } from './badge-types'

export type BadgeCenterSnapshot =
  | { kind: 'all'; gallery: BadgeGalleryView }
  | { kind: 'tasks'; result: Awaited<ReturnType<typeof getBadgeTaskCenter>> }
  | { kind: 'review'; review: NonNullable<Awaited<ReturnType<typeof getBadgeYearReview>>>; year: number; isCurrent: boolean }

export const badgeContentMemory = createNavigationMemory<BadgeCenterSnapshot>({ ttlMs: 15_000, maxEntries: 4, maxBytes: 3 * 1024 * 1024 })
export const badgePositionMemory = createNavigationMemory<{ href: string; top: number }>({ ttlMs: 30 * 60_000, maxEntries: 3, maxBytes: 8192 })
