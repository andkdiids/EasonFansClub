import { Prisma } from '@prisma/client'
import { REJECTED_POST_GRACE_MS } from './rejected-post-retention'
import { sampleRejectedPostShadow } from './rejected-post-retention-shadow'

type HistoryCursor = { createdAt: Date; postId: string }
type HistoricalRow = HistoryCursor & {
  reviewedAt: Date | null
  retentionPostId: string | null
  status: string
  isDeleted: boolean | number | bigint
  databaseNow: Date
}

type Reader = Pick<Prisma.TransactionClient, '$queryRaw'>

/**
 * Internal read-only cohort page. Creation time participates only in the
 * bounded index walk; it must never establish a historical eligibility date.
 */
export async function sampleHistoricalRejectedPostCohort(
  db: Reader,
  input: { cohortBefore: Date; cursor?: HistoryCursor; limit?: number },
) {
  const limit = input.limit ?? 100
  const cutoffMs = input.cohortBefore.getTime()
  const cursor = input.cursor
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new RangeError('Historical sample limit must be 1–200')
  if (!Number.isFinite(cutoffMs) || (cursor &&
      (!cursor.postId || cursor.postId.length > 191 || !Number.isFinite(cursor.createdAt.getTime())))) {
    throw new RangeError('Historical cohort cutoff or cursor is invalid')
  }

  const after = cursor
    ? Prisma.sql`AND (p.createdAt > ${cursor.createdAt} OR (p.createdAt = ${cursor.createdAt} AND p.id > ${cursor.postId}))`
    : Prisma.empty
  const rows = await db.$queryRaw<HistoricalRow[]>`
    SELECT p.id AS postId, p.createdAt, p.reviewedAt, p.status, p.isDeleted,
           q.postId AS retentionPostId, UTC_TIMESTAMP(3) AS databaseNow
    FROM (
      SELECT p.id, p.createdAt, p.reviewedAt, p.status, p.isDeleted
      FROM Post p FORCE INDEX (Post_moderationStatus_createdAt_idx)
      WHERE p.moderationStatus = 'REJECTED' ${after}
      ORDER BY p.createdAt, p.id
      LIMIT ${limit + 1}
    ) p
    LEFT JOIN PostRejectionRetention q ON q.postId = p.id
    ORDER BY p.createdAt, p.id
  `
  const page = rows.slice(0, limit)
  const counts = { sampled: page.length, wouldRequireReminder: 0, beyond24Hours: 0, missingReviewDate: 0, alreadyTracked: 0, other: 0 }
  for (const row of page) {
    if (Boolean(row.isDeleted) || row.status === 'DELETED') { counts.other++; continue }
    if (row.retentionPostId !== null) { counts.alreadyTracked++; continue }
    const reviewedMs = row.reviewedAt?.getTime()
    if (reviewedMs === undefined || !Number.isFinite(reviewedMs)) { counts.missingReviewDate++; continue }
    const dbNow = row.databaseNow.getTime()
    if (!Number.isFinite(dbNow) || cutoffMs > dbNow || reviewedMs >= cutoffMs) { counts.other++; continue }
    counts.wouldRequireReminder++
    if (dbNow - reviewedMs >= REJECTED_POST_GRACE_MS) counts.beyond24Hours++
  }
  const last = page[page.length - 1]
  return {
    ...counts,
    // Do not expose these opaque traversal coordinates to the application UI.
    next: rows.length > limit && last ? { createdAt: last.createdAt, postId: last.postId } : null,
  }
}

/** No routes or jobs call this composed shadow inventory. */
export async function sampleRejectedPostInventory(
  db: Reader,
  input: { cohortBefore: Date; historicalCursor?: HistoryCursor; limit?: number },
) {
  const historical = await sampleHistoricalRejectedPostCohort(db, {
    cohortBefore: input.cohortBefore, cursor: input.historicalCursor, limit: input.limit,
  })
  const dueQueue = await sampleRejectedPostShadow(db, input.limit)
  return { historical, dueQueue }
}
