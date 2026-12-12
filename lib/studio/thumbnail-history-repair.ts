import { isStudioThumbnailId, readStudioThumbnailSource, renderStudioThumbnail, sourceDigest, thumbnailMarker, thumbnailObjectKey } from './thumbnail-core'

export const STUDIO_HISTORY_REPAIR_BATCH_LIMIT = 25
export type StudioRepairRow = {
  id: string; userId: string; toolSlug: string; visibility: string; reviewStatus: string;
  userActive: boolean; createdAt: Date; updatedAt: Date; thumbnailUrl: string | null; physicalCoverImage: string | null; data: unknown;
}
export type StudioRepairAttachment = Omit<StudioRepairRow, 'data'> & { sourceHash: string; marker: string; cutoff: Date };
type Result = 'out-of-scope' | 'has-cover' | 'missing-original' | 'invalid-grid' | 'invalid-color' |
  'empty-original' | 'retry-storage' | 'source-changed' | 'retry-database' | 'attached'
export type StudioRepairStorage = {
  /** Scoped private create-if-absent or verify byte hash if already present. No public ACL and no deletes. */
  ensurePrivateDerivative: (candidate: { key: string; bytes: Buffer; digest: string }) => Promise<void>;
}
type StudioRepairAdapters = StudioRepairStorage & {
  /** Records the intent privately before CAS. Rejects to block attachment on journal failure. */
  recordIntent: (candidate: StudioRepairAttachment) => Promise<void>;
  /** Compare source hash and short atomic conditional update; never run blob operations in the transaction. */
  attachIfCurrent: (candidate: StudioRepairAttachment) => Promise<boolean>;
}
const blank = (value: string | null) => value === null || value === ''
export function hasBlankStudioRepairCovers(row: Pick<StudioRepairRow, 'thumbnailUrl' | 'physicalCoverImage'>) {
  return blank(row.thumbnailUrl) && blank(row.physicalCoverImage)
}

export async function repairBlankStudioThumbnailBatch(rows: readonly StudioRepairRow[], cutoff: Date, deps: StudioRepairAdapters) {
  if (rows.length > STUDIO_HISTORY_REPAIR_BATCH_LIMIT || !Number.isFinite(cutoff.getTime())) {
    throw new RangeError('Invalid Studio history repair batch')
  }
  const counts: Record<Result, number> = {
    'out-of-scope': 0, 'has-cover': 0, 'missing-original': 0, 'invalid-grid': 0, 'invalid-color': 0,
    'empty-original': 0, 'retry-storage': 0, 'source-changed': 0, 'retry-database': 0, attached: 0,
  }
  const seen = new Set<string>()
  for (const row of rows) {
    if (!isStudioThumbnailId(row.id) || !isStudioThumbnailId(row.userId) || seen.has(row.id)
      || row.toolSlug !== 'beads' || row.visibility !== 'PUBLIC' || row.reviewStatus !== 'APPROVED'
      || !row.userActive || !Number.isFinite(row.createdAt.getTime()) || row.createdAt > cutoff
      || !Number.isFinite(row.updatedAt.getTime())) { counts['out-of-scope']++; continue }
    seen.add(row.id)
    if (!hasBlankStudioRepairCovers(row)) { counts['has-cover']++; continue }
    const source = readStudioThumbnailSource(row.data)
    if (!source.ok) { counts[source.reason]++; continue }
    if (!source.data.some((value, offset) => (offset & 3) === 3 && value > 0)) { counts['empty-original']++; continue }
    let candidate: StudioRepairAttachment
    try {
      const { bytes, digest } = await renderStudioThumbnail(source)
      const key = thumbnailObjectKey(row.userId, row.id, digest)
      if (!key) { counts['out-of-scope']++; continue }
      candidate = {
        id: row.id, userId: row.userId, toolSlug: row.toolSlug, visibility: row.visibility, reviewStatus: row.reviewStatus,
        userActive: row.userActive, createdAt: row.createdAt, updatedAt: row.updatedAt, thumbnailUrl: row.thumbnailUrl,
        physicalCoverImage: row.physicalCoverImage, sourceHash: sourceDigest(source), marker: thumbnailMarker(digest), cutoff,
      }
      await deps.ensurePrivateDerivative({ key, bytes, digest })
    } catch { counts['retry-storage']++; continue }
    try {
      await deps.recordIntent(candidate)
      counts[await deps.attachIfCurrent(candidate) ? 'attached' : 'source-changed']++
    } catch { counts['retry-database']++ }
  }
  return counts
}
