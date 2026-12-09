import { clearPublicBadgeEquipment } from './public-badge-equipment-memory'
import { badgeContentMemory, badgePositionMemory } from './badge-center-memory'
import { friendActivityReturnMemory } from './friend-activity-return'
import { clearProfilePositions } from './profile-position'
import { clearMemoirPosition } from './annual-memoir-position'
import { clearLegacyForumSnapshots, forumNavigationMemory } from './forum-discovery-session'

import { clearNavigationBookmark } from './navigation-bookmark-db'
import { notificationNavigationMemory, notificationReadMemory } from './notification-navigation-memory'

export function clearNavigationCache() {
  clearProfilePositions()
  clearMemoirPosition()
  // Only view caches, never drafts or user preferences.
  clearPublicBadgeEquipment()
  badgeContentMemory.clear()
  badgePositionMemory.clear()
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('ecfc:navigation-cleared'))
  forumNavigationMemory.clear()
  friendActivityReturnMemory.clear()
  notificationNavigationMemory.clear()
  notificationReadMemory.clear()
  clearLegacyForumSnapshots()
  return clearNavigationBookmark()
}
