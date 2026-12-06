import { clearProfilePositions } from './profile-position'
import { clearMemoirPosition } from './annual-memoir-position'
import { clearLegacyForumSnapshots, forumNavigationMemory } from './forum-discovery-session'

import { clearNavigationBookmark } from './navigation-bookmark-db'
import { notificationNavigationMemory, notificationReadMemory } from './notification-navigation-memory'

export function clearNavigationCache() {
  clearProfilePositions()
  clearMemoirPosition()
  // Only view caches, never drafts or user preferences.
  forumNavigationMemory.clear()
  notificationNavigationMemory.clear()
  notificationReadMemory.clear()
  clearLegacyForumSnapshots()
  return clearNavigationBookmark()
}
