import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { isBlockedBetween } from '@/lib/relation'
import { profilePostWindowCutoff, type ProfilePostWindow } from '@/lib/profile-post-window'

export const PROFILE_POST_PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Cookie, Authorization',
}

type Scope =
  | { allowed: false; window: 'ONLY_ME' | null }
  | { allowed: true; window: ProfilePostWindow; revision: string; where: (original: Prisma.PostWhereInput) => Prisma.PostWhereInput }

export async function resolveProfilePostScope(
  ownerId: string,
  viewerId: string | null | undefined,
  visibility: { available: boolean; privacyRevision: string | null; settings: { profilePostWindow: ProfilePostWindow } },
  now: Date,
): Promise<Scope> {
  const revision = createHash('sha256')
    .update(JSON.stringify([viewerId || null, ownerId, visibility.privacyRevision, visibility.settings.profilePostWindow]))
    .digest('base64url')
  if (viewerId === ownerId) return { allowed: true, window: 'ALL', revision, where: (original) => ({ ...original }) }
  if (!visibility.available) return { allowed: false, window: null }
  if (viewerId) {
    try {
      if (await isBlockedBetween(viewerId, ownerId)) return { allowed: false, window: null }
    } catch {
      // An unavailable relationship check must not expose private profile contents.
      return { allowed: false, window: null }
    }
  }

  const window = visibility.settings.profilePostWindow
  if (window === 'ONLY_ME') return { allowed: false, window }
  if (window === 'ALL') return { allowed: true, window, revision, where: (original) => ({ ...original }) }

  // Moderation can update publishedAt when a previously published post is
  // approved again. The immutable creation timestamp represents original
  // authorship; lifecycle checks still exclude all not-yet-published posts.
  const cutoff = profilePostWindowCutoff(window, now)
  return { allowed: true, window, revision, where: (original) => ({ AND: [original, { createdAt: { gte: cutoff } }] }) }
}
