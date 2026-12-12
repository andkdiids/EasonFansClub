import { unstable_cache } from 'next/cache'
import { mergeForumBoardSummaries, normalizeForumBoards } from '@/lib/boards'
import { prisma } from '@/lib/prisma'
import type { ForumDiscoveryResponse } from '@/lib/forum-discovery'

export const getForumHeaderBoards = unstable_cache(async (): Promise<ForumDiscoveryResponse['boards']> => {
  const rows = await prisma.board.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    take: 100,
    select: { id: true, name: true, slug: true, description: true, postCount: true },
  })
  return normalizeForumBoards(mergeForumBoardSummaries(rows)).map(board => ({
    ...board, isAnnouncement: board.slug === 'announcements',
  }))
}, ['forum-header-public-board-catalog-v2'], { revalidate: 30 })
