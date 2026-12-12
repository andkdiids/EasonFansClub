import { readStudioThumbnailSource } from './thumbnail-core'

type HistoryRow = {
  toolSlug: string
  visibility: string
  reviewStatus: string
  userActive: boolean
  thumbnailUrl: string | null
  physicalCoverImage: string | null
  data: unknown
}

type Result = 'eligible' | 'existing-or-ambiguous-cover' | 'outside-public-scope' |
  'missing-original' | 'invalid-grid' | 'invalid-color' | 'empty-original'

const MAX_PAGE_SIZE = 100

/**
 * First dry-run stage: classify one bounded page, without reading media objects,
 * opening a database connection, rendering images or returning artwork/IDs.
 * Nonempty legacy URLs need separate, confirmed provider evidence before repair.
 */
export function summarizeStudioThumbnailHistory(rows: readonly HistoryRow[]) {
  if (rows.length > MAX_PAGE_SIZE) throw new RangeError('Studio thumbnail audit page exceeds 100 rows')
  const counts: Record<Result, number> = {
    eligible: 0, 'existing-or-ambiguous-cover': 0, 'outside-public-scope': 0,
    'missing-original': 0, 'invalid-grid': 0, 'invalid-color': 0, 'empty-original': 0,
  }
  for (const row of rows) {
    if (row.toolSlug !== 'beads' || row.visibility !== 'PUBLIC' || row.reviewStatus !== 'APPROVED' || !row.userActive) {
      counts['outside-public-scope']++
      continue
    }
    if (row.thumbnailUrl?.trim() || row.physicalCoverImage?.trim()) {
      counts['existing-or-ambiguous-cover']++
      continue
    }
    const source = readStudioThumbnailSource(row.data)
    if (!source.ok) {
      counts[source.reason]++
      continue
    }
    const hasPaintedPixel = source.data.some((value, index) => (index & 3) === 3 && value !== 0)
    counts[hasPaintedPixel ? 'eligible' : 'empty-original']++
  }
  return counts
}
