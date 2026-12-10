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


/** Bounded maintenance run, never scheduled by application traffic. No writes or media calls. */
export async function inspectMissingStudioThumbnailBatch(
  reader: Pick<PrismaClient, 'studioProject'>,
  { cutoff, afterId, pageSize = 25, maxPages = 4 }: { cutoff: Date; afterId?: string; pageSize?: number; maxPages?: number },
) {
  if (!Number.isInteger(maxPages) || maxPages < 1 || maxPages > 20 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize * maxPages > 100) throw new RangeError('Invalid Studio audit batch limit')
  const counts = summarizeStudioThumbnailHistory([])
  let cursor = afterId
  for (let index = 0; index < maxPages; index++) {
    const page = await inspectMissingStudioThumbnailPage(reader, { cutoff, afterId: cursor, limit: pageSize })
    for (const key of Object.keys(counts) as (keyof typeof counts)[]) counts[key] += page.counts[key]
    if (!page.next) return { counts, complete: true, pages: index + 1, next: null }
    if (page.next === cursor) throw new Error('Studio audit cursor did not advance')
    cursor = page.next
    if (index + 1 < maxPages) await new Promise<void>(resolve => setTimeout(resolve, 200))
  }
  // The checkpoint stays private; logs and UI may expose only counts, pages and completeness.
  return { counts, complete: false, pages: maxPages, next: cursor ?? null }
}
