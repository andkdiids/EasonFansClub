import type { Prisma } from '@prisma/client'
import { canPurgeRejectedPost } from './rejected-post-retention'

type DueRow = {
  postId: string
  moderationStatus: string
  postStatus: string
  isDeleted: boolean | number | bigint
  reviewedAt: Date | null
  rejectedAt: Date
  recoverableUntil: Date
  editLeaseUntil: Date | null
  noticeCommittedAt: Date | null
  recoveryDraftId: string | null
  databaseNow: Date
}

/** Advisory only. Never use a shadow read to authorize a mutation. */
export function classifyRejectedPostShadow(row: DueRow) {
  // Preserve any draft (even an old-cycle one) until the owner-facing retention
  // policy explicitly decides what to do with it.
  if (!Number.isFinite(row.rejectedAt.getTime()) || row.recoveryDraftId !== null || Boolean(row.isDeleted) || row.postStatus === 'DELETED' ||
      row.reviewedAt?.getTime() !== row.rejectedAt.getTime()) return 'protected'
  const noticedAt = row.noticeCommittedAt?.getTime()
  if (noticedAt === undefined || !Number.isFinite(noticedAt) || noticedAt < row.rejectedAt.getTime()) return 'protected'
  const cycle = row.rejectedAt.toISOString()
  return canPurgeRejectedPost({
    moderationStatus: row.moderationStatus,
    rejectionCycle: cycle,
    savedRecoveryDraft: false,
    recoverableUntil: row.recoverableUntil,
    editLeaseUntil: row.editLeaseUntil,
    noticeCommittedAt: row.noticeCommittedAt,
  }, cycle, row.databaseNow) ? 'wouldInspect' : 'protected'
}

/** Bounded due-queue sample. No attachment keys, identity, writes, or COS calls. */
export async function sampleRejectedPostShadow(
  db: Pick<Prisma.TransactionClient, '$queryRaw'>,
  limit = 100,
) {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200) throw new RangeError('Shadow sample limit must be 1–200')
  const rows = await db.$queryRaw<DueRow[]>`
    SELECT q.postId, p.moderationStatus, p.status AS postStatus, p.isDeleted, p.reviewedAt,
           q.rejectedAt, q.recoverableUntil, q.editLeaseUntil, q.noticeCommittedAt,
           d.postId AS recoveryDraftId, UTC_TIMESTAMP(3) AS databaseNow
    FROM (
      SELECT postId, rejectedAt, recoverableUntil, editLeaseUntil, noticeCommittedAt
      FROM PostRejectionRetention
      WHERE nextEligibleAt <= UTC_TIMESTAMP(3)
      ORDER BY nextEligibleAt, postId
      LIMIT ${limit}
    ) q
    INNER JOIN Post p ON p.id = q.postId
    LEFT JOIN PostRejectedRecoveryDraft d ON d.postId = q.postId
  `
  const wouldInspect = rows.filter(row => classifyRejectedPostShadow(row) === 'wouldInspect').length
  return { sampled: rows.length, wouldInspect, protected: rows.length - wouldInspect, hitLimit: rows.length === limit }
}
