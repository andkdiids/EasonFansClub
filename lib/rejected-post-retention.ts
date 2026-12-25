export const REJECTED_POST_GRACE_MS = 24 * 60 * 60 * 1_000
export const REJECTED_POST_MAX_EDIT_PROTECTION_MS = 10 * 60 * 1_000

/** The policy only accepts dates persisted by the server. */
export function rejectedPostDeadline(
  rejection: { kind: 'current'; reviewedAt: Date } | { kind: 'historical'; reminderCommittedAt: Date | null },
) {
  const start = rejection.kind === 'current' ? rejection.reviewedAt : rejection.reminderCommittedAt
  const startMs = start?.getTime()
  if (startMs === undefined || !Number.isFinite(startMs)) return null
  const end = new Date(startMs + REJECTED_POST_GRACE_MS)
  return Number.isFinite(end.getTime()) ? end : null
}

/** An activity lease is a fixed short extension, never a new rejection cycle. */
export function rejectedPostNextEligibleAt(
  deadline: Date,
  lease: { verifiedActivityAt: Date; previousLeaseUntil: Date | null },
) {
  if (lease.previousLeaseUntil !== null) return null
  const deadlineMs = deadline.getTime()
  const now = lease.verifiedActivityAt.getTime()
  if (!Number.isFinite(deadlineMs) || !Number.isFinite(now) || now >= deadlineMs ||
    now < deadlineMs - REJECTED_POST_MAX_EDIT_PROTECTION_MS) return null
  return new Date(Math.min(deadlineMs + REJECTED_POST_MAX_EDIT_PROTECTION_MS, now + REJECTED_POST_MAX_EDIT_PROTECTION_MS))
}

export function canPurgeRejectedPost(
  post: { moderationStatus: string; rejectionCycle: string | null; savedRecoveryDraft: boolean; recoverableUntil: Date | null; editLeaseUntil: Date | null; noticeCommittedAt: Date | null },
  expectedCycle: string,
  now: Date,
) {
  const nowMs = now.getTime()
  const end = post.recoverableUntil?.getTime()
  const lease = post.editLeaseUntil?.getTime()
  const noticed = post.noticeCommittedAt?.getTime()
  return post.moderationStatus === 'REJECTED' &&
    Boolean(expectedCycle) && post.rejectionCycle === expectedCycle && !post.savedRecoveryDraft &&
    Number.isFinite(nowMs) && end !== undefined && Number.isFinite(end) && nowMs >= end &&
    noticed !== undefined && Number.isFinite(noticed) && noticed < end &&
    (lease === undefined || (Number.isFinite(lease) && nowMs >= lease))
}

const rejectionDeadlineFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

export function rejectedPostNoticeSuffix(deadline: Date) {
  return `\n您可在24小时内首次保存本次拒审的恢复草稿。\n首次保存恢复草稿截止：${rejectionDeadlineFormatter.format(deadline)}（北京时间）。\n已保存的草稿可继续编辑，逾期仍可按原流程编辑原帖。`
}

export function rejectedPostOwnerDeadlinePreview(
  cycle: { moderationStatus: string; reviewedAt: Date | null; isOwner: boolean },
  retention: { rejectedAt: Date; recoverableUntil: Date; noticeCommittedAt: Date | null } | null,
  now: Date,
) {
  if (!cycle.isOwner || cycle.moderationStatus !== 'REJECTED' || !retention || !cycle.reviewedAt) return null
  const rejected = retention.rejectedAt.getTime()
  const end = retention.recoverableUntil.getTime()
  const noticed = retention.noticeCommittedAt?.getTime()
  const nowMs = now.getTime()
  if (rejected !== cycle.reviewedAt.getTime() || noticed === undefined ||
      ![rejected, end, noticed, nowMs].every(Number.isFinite) || noticed < rejected || noticed >= end || nowMs < noticed) return null
  return {
    expiresAt: retention.recoverableUntil.toISOString(),
    deadlineBeijing: rejectionDeadlineFormatter.format(retention.recoverableUntil),
    remainingMinutes: Math.max(0, Math.ceil((end - nowMs) / 60_000)),
  }
}

/** Opt-in preview; it neither authorizes deletion nor changes editing permissions. */
export function rejectedPostNoticeLink(postId: string, reviewedAt: Date) {
  return `/posts/${encodeURIComponent(postId)}/edit?rejectionCycle=${reviewedAt.getTime()}`
}

export function rejectedPostNoticeAccess(input: {
  enabled: boolean
  cycle: unknown
  ownerId: string
  viewerId: string
  moderationStatus: string
  reviewedAt: Date | null
}) {
  if (input.cycle === undefined) return 'ordinary'
  const reviewedAt = input.reviewedAt?.getTime()
  return input.enabled && input.ownerId === input.viewerId && input.moderationStatus === 'REJECTED' &&
    typeof input.cycle === 'string' && reviewedAt !== undefined && Number.isFinite(reviewedAt) &&
    input.cycle === String(reviewedAt) ? 'current' : 'unavailable'
}
export type RejectedPostRecoveryScope = { postUpdatedAt: string; rejectedAt: string; noticeCommittedAt: string; version: number | null }

export function parseRejectedPostRecoveryScope(input: unknown): RejectedPostRecoveryScope | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const data = input as Record<string, unknown>
  const exactDate = (value: unknown): value is string => {
    if (typeof value !== 'string' || value.length !== 24) return false
    const date = new Date(value)
    return Number.isFinite(date.getTime()) && date.toISOString() === value
  }
  if (!exactDate(data.postUpdatedAt) || !exactDate(data.rejectedAt) || !exactDate(data.noticeCommittedAt) ||
      !(data.version === null || (typeof data.version === 'number' && Number.isSafeInteger(data.version) && data.version > 0))) return null
  return { postUpdatedAt: data.postUpdatedAt, rejectedAt: data.rejectedAt, noticeCommittedAt: data.noticeCommittedAt, version: data.version }
}