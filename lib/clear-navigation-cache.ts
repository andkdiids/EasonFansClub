import { clearProfilePositions } from './profile-position'
import { clearMemoirPosition } from './annual-memoir-position'
import { clearLegacyForumSnapshots, forumNavigationMemory } from './forum-discovery-session'

import { clearNavigationBookmark } from './navigation-bookmark-db'

export function clearNavigationCache() {
  clearProfilePositions()
  clearMemoirPosition()
  // Only view caches, never drafts or user preferences.
  forumNavigationMemory.clear()
  clearLegacyForumSnapshots()
  return clearNavigationBookmark()
}
