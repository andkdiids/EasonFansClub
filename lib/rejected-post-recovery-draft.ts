import type { PrismaClient } from '@prisma/client'
import { REJECTED_POST_MAX_EDIT_PROTECTION_MS } from '@/lib/rejected-post-retention'
import { MAX_POST_PLAIN_TEXT_LENGTH } from '@/lib/rich-text'

type RecoveryDb = Pick<PrismaClient, '$transaction' | '$queryRaw'>
type RecoveryScope = {
  postId: string
  /** Must come from the authenticated owner, never the request body. */
  authorId: string
  expectedPostUpdatedAt: Date
  expectedRejectedAt: Date
  expectedNoticeCommittedAt: Date
}
type RecoveryEdit = RecoveryScope & {
  expectedVersion: number | null
  title?: string
  /** Plain text only; rich-content changes must use the future composer flow. */
  content?: string
}
type RecoveryDraft = {
  rejectedAt: Date
  noticeCommittedAt: Date
  postUpdatedAt: Date
  titleOverride: string | null
  contentOverride: string | null
  version: number
  savedAt: Date
}
type RecoveryResult =
  | { status: 'saved'; draft: RecoveryDraft }
  | { status: 'disabled' | 'unavailable' | 'expired' | 'unchanged' | 'invalid' | 'conflict' }

function enabled() {
  return process.env.POST_REJECTION_RETENTION_ENABLED === 'true'
}

function validScope(scope: RecoveryScope) {
  return Boolean(scope.postId && scope.authorId) &&
    scope.expectedPostUpdatedAt instanceof Date && Number.isFinite(scope.expectedPostUpdatedAt.getTime()) &&
    scope.expectedRejectedAt instanceof Date && Number.isFinite(scope.expectedRejectedAt.getTime()) &&
    scope.expectedNoticeCommittedAt instanceof Date && Number.isFinite(scope.expectedNoticeCommittedAt.getTime())
}
function sameDate(actual: Date | null, expected: Date) {
  return actual?.getTime() === expected.getTime()
}

function normalizeText(value: string) {
  return value.replace(/\r\n?/g, '\n').trim()
}

/** Reads only the authenticated author's current, explicitly saved recovery. */
export async function getRejectedPostRecoveryDraft(db: RecoveryDb, scope: RecoveryScope): Promise<RecoveryDraft | null> {
  if (!enabled() || !validScope(scope)) return null
  const [draft] = await db.$queryRaw<RecoveryDraft[]>`
    SELECT d.rejectedAt, d.noticeCommittedAt, d.postUpdatedAt, d.titleOverride, d.contentOverride, d.version, d.savedAt
    FROM PostRejectedRecoveryDraft d
    JOIN PostRejectionRetention r ON r.postId = d.postId AND r.rejectedAt = d.rejectedAt
      AND r.noticeCommittedAt = d.noticeCommittedAt
    JOIN \`Post\` p ON p.id = r.postId AND p.reviewedAt = r.rejectedAt
    WHERE p.id = ${scope.postId} AND p.authorId = ${scope.authorId}
      AND p.isDeleted = 0 AND p.moderationStatus = 'REJECTED'
      AND p.updatedAt = ${scope.expectedPostUpdatedAt} AND d.postUpdatedAt = p.updatedAt
      AND r.nextEligibleAt IS NULL
      AND (d.contentOverride IS NULL OR p.richContent IS NULL OR JSON_TYPE(p.richContent) = 'NULL')
      AND d.rejectedAt = ${scope.expectedRejectedAt} AND d.noticeCommittedAt = ${scope.expectedNoticeCommittedAt}
  `
  return draft ?? null
}

/** Service only. Does not publish, resubmit, hide, or edit the original Post. */
export async function saveRejectedPostRecoveryDraft(db: RecoveryDb, edit: RecoveryEdit): Promise<RecoveryResult> {
  if (!enabled()) return { status: 'disabled' }
  if (!validScope(edit) ||
      (edit.expectedVersion !== null && (!Number.isSafeInteger(edit.expectedVersion) || edit.expectedVersion < 1)) ||
      (edit.title !== undefined && (typeof edit.title !== 'string' || edit.title.length > 120)) ||
      (edit.content !== undefined && (typeof edit.content !== 'string' || edit.content.length > MAX_POST_PLAIN_TEXT_LENGTH))) {
    return { status: 'invalid' }
  }

  return db.$transaction(async (tx): Promise<RecoveryResult> => {
    // The same Post lock serializes with edits, resubmission, review updates,
    // and the future cleanup recheck. Lock ordering is Post -> retention -> draft.
    const [post] = await tx.$queryRaw<Array<{
      title: string; content: string; hasRichContent: number | bigint | boolean;
      moderationStatus: string; reviewedAt: Date | null; updatedAt: Date; isDeleted: number | bigint | boolean;
    }>>`
      SELECT title, content, moderationStatus, reviewedAt, updatedAt, isDeleted,
        (richContent IS NOT NULL AND JSON_TYPE(richContent) <> 'NULL') AS hasRichContent
      FROM \`Post\` WHERE id = ${edit.postId} AND authorId = ${edit.authorId} FOR UPDATE
    `
    if (!post || post.isDeleted || post.moderationStatus !== 'REJECTED' ||
        !sameDate(post.reviewedAt, edit.expectedRejectedAt)) return { status: 'unavailable' }
    if (!sameDate(post.updatedAt, edit.expectedPostUpdatedAt)) return { status: 'conflict' }
    const [retention] = await tx.$queryRaw<Array<{
      rejectedAt: Date; recoverableUntil: Date; nextEligibleAt: Date | null;
      editLeaseUntil: Date | null; noticeCommittedAt: Date | null;
    }>>`
      SELECT rejectedAt, recoverableUntil, nextEligibleAt, editLeaseUntil, noticeCommittedAt
      FROM PostRejectionRetention WHERE postId = ${edit.postId} FOR UPDATE
    `
    if (!retention || !sameDate(retention.rejectedAt, edit.expectedRejectedAt) ||
        !sameDate(retention.noticeCommittedAt, edit.expectedNoticeCommittedAt)) return { status: 'unavailable' }

    const [stored] = await tx.$queryRaw<RecoveryDraft[]>`
      SELECT rejectedAt, noticeCommittedAt, postUpdatedAt, titleOverride, contentOverride, version, savedAt
      FROM PostRejectedRecoveryDraft WHERE postId = ${edit.postId} FOR UPDATE
    `
    const current = stored && sameDate(stored.rejectedAt, edit.expectedRejectedAt) &&
      sameDate(stored.noticeCommittedAt, edit.expectedNoticeCommittedAt) ? stored : null
    // A concurrent editor changed the source post; do not silently rebase the saved override.
    if (current && !sameDate(current.postUpdatedAt, post.updatedAt)) return { status: 'conflict' }
    if ((retention.nextEligibleAt === null) !== Boolean(current)) return { status: 'unavailable' }

    const now = new Date()
    const deadline = retention.recoverableUntil.getTime()
    const noticed = edit.expectedNoticeCommittedAt.getTime()
    const lease = retention.editLeaseUntil?.getTime()
    if (noticed < retention.rejectedAt.getTime() || noticed >= deadline || now.getTime() < noticed) return { status: 'unavailable' }
    const validLease = lease !== undefined && lease > deadline && lease <= deadline + REJECTED_POST_MAX_EDIT_PROTECTION_MS
    if (!current && now.getTime() >= (validLease ? lease : deadline)) return { status: 'expired' }
    if (post.hasRichContent && (edit.content !== undefined || current?.contentOverride != null)) return { status: 'invalid' }

    const titleOverride = edit.title === undefined ? current?.titleOverride ?? null :
      normalizeText(edit.title) === normalizeText(post.title) ? null : normalizeText(edit.title)
    const contentOverride = edit.content === undefined ? current?.contentOverride ?? null :
      normalizeText(edit.content) === normalizeText(post.content) ? null : normalizeText(edit.content)
    if (titleOverride === null && contentOverride === null) return { status: 'unchanged' }
    if (current && current.titleOverride === titleOverride && current.contentOverride === contentOverride) {
      return { status: 'saved', draft: current }
    }
    if (edit.expectedVersion !== (current?.version ?? null)) return { status: 'conflict' }

    const draft = {
      rejectedAt: retention.rejectedAt,
      noticeCommittedAt: edit.expectedNoticeCommittedAt,
      postUpdatedAt: post.updatedAt,
      titleOverride, contentOverride,
      version: (current?.version ?? 0) + 1,
      savedAt: now,
    }
    if (stored) {
      await tx.$executeRaw`
        UPDATE PostRejectedRecoveryDraft
        SET rejectedAt = ${draft.rejectedAt}, noticeCommittedAt = ${draft.noticeCommittedAt}, postUpdatedAt = ${draft.postUpdatedAt},
            titleOverride = ${titleOverride}, contentOverride = ${contentOverride},
            version = ${draft.version}, savedAt = ${now}
        WHERE postId = ${edit.postId}
      `
    } else {
      await tx.$executeRaw`
        INSERT INTO PostRejectedRecoveryDraft (postId, rejectedAt, noticeCommittedAt, postUpdatedAt, titleOverride, contentOverride, version, savedAt)
        VALUES (${edit.postId}, ${draft.rejectedAt}, ${draft.noticeCommittedAt}, ${draft.postUpdatedAt}, ${titleOverride}, ${contentOverride}, ${draft.version}, ${now})
      `
    }
    if (!current) {
      const cancelled = await tx.$executeRaw`
        UPDATE PostRejectionRetention SET nextEligibleAt = NULL
        WHERE postId = ${edit.postId} AND rejectedAt = ${draft.rejectedAt}
          AND noticeCommittedAt = ${draft.noticeCommittedAt} AND nextEligibleAt IS NOT NULL
      `
      if (cancelled !== 1) throw new Error('POST_REJECTION_RECOVERY_CANCEL_FAILED')
    }
    return { status: 'saved', draft }
  })
}
