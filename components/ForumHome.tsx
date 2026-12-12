'use client'

import { ForumDiscoveryHome } from '@/components/ForumDiscoveryHome'
import type { ForumDiscoveryResponse } from '@/lib/forum-discovery'

/**
 * E院广场共享一套发现流数据，再由页面选择展示方式。
 */
export function ForumHome({ viewerScope, initialBoards }: Readonly<{ viewerScope: string; initialBoards?: ForumDiscoveryResponse['boards'] }>) {
  return <ForumDiscoveryHome key={viewerScope} showDesktopRefresh viewerScope={viewerScope} initialBoards={initialBoards} />
}
