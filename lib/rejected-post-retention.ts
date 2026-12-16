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
  return `\n请在24小时内重新编辑您的帖子，逾期未处理的帖子将自动删除，且无法恢复。\n有效期截止：${rejectionDeadlineFormatter.format(deadline)}（北京时间）。`
}
