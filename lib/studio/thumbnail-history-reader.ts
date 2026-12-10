import type { PrismaClient } from '@prisma/client'
import { isStudioThumbnailId } from './thumbnail-core'
import { summarizeStudioThumbnailHistory } from './thumbnail-history-audit'

/** Internal, bounded SELECT only. The cursor is for the maintenance runner, not UI or logs. */
export async function inspectMissingStudioThumbnailPage(
  reader: Pick<PrismaClient, 'studioProject'>,
  { cutoff, afterId, limit = 25 }: { cutoff: Date; afterId?: string; limit?: number },
) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new RangeError('Invalid Studio audit page limit')
  if (!Number.isFinite(cutoff.getTime()) || (afterId !== undefined && !isStudioThumbnailId(afterId))) {
    throw new RangeError('Invalid Studio audit pagination')
  }
  const rows = await reader.studioProject.findMany({
    where: {
      toolSlug: 'beads',
      visibility: 'PUBLIC',
      reviewStatus: 'APPROVED',
      User: { status: 'ACTIVE', isDeleted: false },
      createdAt: { lte: cutoff },
      ...(afterId === undefined ? {} : { id: { gt: afterId } }),
      AND: [
        { OR: [{ thumbnailUrl: null }, { thumbnailUrl: '' }] },
        { OR: [{ physicalCoverImage: null }, { physicalCoverImage: '' }] },
      ],
    },
    orderBy: { id: 'asc' },
    take: limit,
    select: { id: true, data: true, thumbnailUrl: true, physicalCoverImage: true },
  })
  const counts = summarizeStudioThumbnailHistory(rows.map(row => ({
    ...row, toolSlug: 'beads', visibility: 'PUBLIC', reviewStatus: 'APPROVED', userActive: true,
  })))
  return { counts, next: rows.length === limit ? rows.at(-1)!.id : null }
}
