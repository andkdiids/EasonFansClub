import { prisma } from '@/lib/prisma'
import { DEFAULT_USER_PRIVACY_SETTINGS, normalizeUserPrivacySettings, type UserPrivacySettings } from '@/lib/user-privacy-types'

export * from '@/lib/user-privacy-types'

export const USER_PRIVACY_SELECT = {
  showCheckInHistory: true,
  showCheckInMessages: true,
  profileCheckInMessageWindow: true,
  showPosts: true,
  profilePostWindow: true,
  showComments: true,
  showConcertHistory: true,
  showActivityHistory: true,
  showBadgeHistory: true,
  showRatings: true,
  showSalon: true,
  hideSocialConnections: true,
} as const

const HIDDEN_USER_PRIVACY_SETTINGS: UserPrivacySettings = {
  showCheckInHistory: false,
  showCheckInMessages: false,
  profileCheckInMessageWindow: 'ONLY_ME',
  showPosts: false,
  profilePostWindow: 'ONLY_ME',
  showComments: false,
  showConcertHistory: false,
  showActivityHistory: false,
  showBadgeHistory: false,
  showRatings: false,
  showSalon: false,
  // fail-closed：隐私表不可用时，对他人先隐藏社交关系；本人仍走公开默认值。
  hideSocialConnections: true,
}

function isPrivacyTableMissing(error: unknown) {
  if (!error || typeof error !== 'object') return false
  const code = 'code' in error && typeof error.code === 'string' ? error.code : ''
  const message = 'message' in error && typeof error.message === 'string' ? error.message : ''
  return code === 'P2021' || /UserPrivacySetting.*(does not exist|not exist)/i.test(message)
}

async function readUserPrivacy(userId: string) {
  const row = await prisma.userPrivacySetting.findUnique({ where: { userId }, select: { ...USER_PRIVACY_SELECT, updatedAt: true } })
  return { settings: normalizeUserPrivacySettings(row), privacyRevision: row?.updatedAt?.toISOString() ?? null }
}

export async function getUserPrivacySettings(userId: string) {
  return (await readUserPrivacy(userId)).settings
}

/**
 * Public profile reads fail closed when the privacy table is temporarily unavailable.
 * Self reads retain the historical all-visible behavior so a settings migration outage
 * cannot make the owner lose access to their own profile.
 */
export async function getProfileVisibility(userId: string, viewerId?: string | null) {
  const isSelf = Boolean(viewerId && viewerId === userId)
  try {
    return { isSelf, ...await readUserPrivacy(userId), available: true }
  } catch (error) {
    console.error('[user-privacy.read]', { userId, viewerId: viewerId || null, error })
    return {
      isSelf,
      settings: isSelf || isPrivacyTableMissing(error) ? DEFAULT_USER_PRIVACY_SETTINGS : HIDDEN_USER_PRIVACY_SETTINGS,
      privacyRevision: null,
      available: false,
    }
  }
}
