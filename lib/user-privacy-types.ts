import { PROFILE_RECORD_SECTION_KEYS, type ProfileRecordSectionKey } from '@/lib/profile-record-sections'

import { isProfilePostWindow, type ProfilePostWindow } from '@/lib/profile-post-window'
import { isProfileCheckInMessageWindow, type ProfileCheckInMessageWindow } from '@/lib/profile-checkin-message-window'

export const USER_PRIVACY_KEYS = [
  'showCheckInHistory',
  'showCheckInMessages',
  'showPosts',
  'showComments',
  'showConcertHistory',
  'showActivityHistory',
  'showBadgeHistory',
  'showRatings',
  'showSalon',
  'hideSocialConnections',
] as const

export type UserPrivacyKey = typeof USER_PRIVACY_KEYS[number]
// Optional in older client payloads; normalized server responses always include it.
export type UserPrivacySettings = Record<UserPrivacyKey, boolean> & { profilePostWindow: ProfilePostWindow; profileCheckInMessageWindow?: ProfileCheckInMessageWindow }

export const DEFAULT_USER_PRIVACY_SETTINGS: UserPrivacySettings = {
  showCheckInHistory: true,
  showCheckInMessages: true,
  profileCheckInMessageWindow: 'ALL',
  showPosts: true,
  profilePostWindow: 'ALL',
  showComments: true,
  showConcertHistory: true,
  showActivityHistory: true,
  showBadgeHistory: true,
  showRatings: true,
  showSalon: true,
  // 与历史公开行为兼容：未设置过的新字段默认不隐藏关注和粉丝。
  hideSocialConnections: false,
}

export type PublicProfileModuleKey = ProfileRecordSectionKey

export const PUBLIC_PROFILE_MODULE_KEYS = PROFILE_RECORD_SECTION_KEYS

const PROFILE_MODULE_PRIVACY_KEY: Record<PublicProfileModuleKey, UserPrivacyKey | null> = {
  posts: 'showPosts',
  replies: 'showComments',
  'recent-messages': 'showCheckInMessages',
  achievements: 'showBadgeHistory',
  badges: 'showBadgeHistory',
  albums: null,
  favorites: null,
  salon: 'showSalon',
}

export function normalizeUserPrivacySettings(row: Partial<UserPrivacySettings> | null | undefined): UserPrivacySettings {
  const settings = { ...DEFAULT_USER_PRIVACY_SETTINGS }
  for (const key of USER_PRIVACY_KEYS) {
    if (typeof row?.[key] === 'boolean') settings[key] = row[key] as boolean
  }
  if (isProfilePostWindow(row?.profilePostWindow)) settings.profilePostWindow = row.profilePostWindow
  if (isProfileCheckInMessageWindow(row?.profileCheckInMessageWindow)) settings.profileCheckInMessageWindow = row.profileCheckInMessageWindow
  return settings
}

export function isProfileSectionVisible(settings: UserPrivacySettings, key: UserPrivacyKey, isSelf: boolean) {
  return isSelf || settings[key]
}

export function isProfileModuleVisible(settings: UserPrivacySettings, moduleKey: PublicProfileModuleKey, isSelf: boolean) {
  if (moduleKey === 'recent-messages' && !isSelf && settings.profileCheckInMessageWindow === 'ONLY_ME') return false
  const privacyKey = PROFILE_MODULE_PRIVACY_KEY[moduleKey]
  return !privacyKey || isProfileSectionVisible(settings, privacyKey, isSelf)
}

export function getVisibleProfileModules(settings: UserPrivacySettings, isSelf: boolean): PublicProfileModuleKey[] {
  return PUBLIC_PROFILE_MODULE_KEYS.filter((moduleKey) => isProfileModuleVisible(settings, moduleKey, isSelf))
}

/**
 * 关注/粉丝属于独立的社交可见性开关：本人始终可见，其他人受 hideSocialConnections 控制。
 * 该判断只影响展示与列表读取，不改变 FriendFollow / Follow 关系本身。
 */
export function canViewSocialConnections(settings: UserPrivacySettings, isSelf: boolean) {
  return isSelf || !settings.hideSocialConnections
}
