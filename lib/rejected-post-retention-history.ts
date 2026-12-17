import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { createNotificationWithDb } from './notification-write'
import { rejectedPostDeadline, rejectedPostNoticeLink, rejectedPostNoticeSuffix } from './rejected-post-retention'

type HistoricalPost = {
  authorId: string
  title: string
  rejectionReason: string | null
  reviewedAt: Date | null
  moderationStatus: string
  isDeleted: boolean | number | bigint
  status: string
}

type HistoricalReminder = {
  postId: string
  expectedReviewedAt: Date
  // Trusted deployment cutoff, not an end-user or external input.
  cohortBefore: Date
}

/**
 * Prepare one historical grace period. Not registered with any route, job or worker.
 * Missing source dates and all pre-existing retention queues require manual reconciliation.
 */
export async function prepareHistoricalRejectedPostReminder(
  db: Pick<PrismaClient, '$transaction'>,
  input: HistoricalReminder,
) {
  const reviewedMs = input.expectedReviewedAt.getTime()
  const cutoffMs = input.cohortBefore.getTime()
  if (!input.postId || !Number.isFinite(reviewedMs) || !Number.isFinite(cutoffMs) || reviewedMs >= cutoffMs) {
    return { result: 'notEligible' } as const
  }
  return db.$transaction(async tx => {
    // Match the review and recovery Post → retention lock order.
    const [post] = await tx.$queryRaw<HistoricalPost[]>`
      SELECT authorId,title,rejectionReason,reviewedAt,moderationStatus,isDeleted,status
      FROM Post WHERE id=${input.postId} FOR UPDATE
    `
    if (!post || post.moderationStatus !== 'REJECTED' || Boolean(post.isDeleted) ||
        post.status === 'DELETED' || post.reviewedAt?.getTime() !== reviewedMs) {
      return { result: 'notEligible' } as const
    }
    const current = await tx.$queryRaw<{ postId: string }[]>`
      SELECT postId FROM PostRejectionRetention WHERE postId=${input.postId} FOR UPDATE
    `
    if (current.length > 0) return { result: 'alreadyTracked' } as const

    const [clock] = await tx.$queryRaw<{ markedAt: Date }[]>`SELECT UTC_TIMESTAMP(3) AS markedAt`
    const markedAt = clock?.markedAt
    if (!markedAt || markedAt.getTime() < cutoffMs) return { result: 'notEligible' } as const
    const deadline = rejectedPostDeadline({ kind: 'historical', reminderCommittedAt: markedAt })
    if (!deadline) return { result: 'notEligible' } as const

    // The lock serializes repeats. The shared unique notification key independently
    // prevents duplication even if a prior caller issued this notice already.
    const key = 'history-post-grace:' + createHash('sha256')
      .update(JSON.stringify([post.authorId, input.postId, reviewedMs])).digest('hex')
    await createNotificationWithDb(tx, {
      data: {
        recipientId: post.authorId, type: 'ADMIN', key, title: '审核未通过帖子的重新编辑提醒',
        content: `你发布的帖子《${post.title}》未通过审核。${post.rejectionReason ? `原因：${post.rejectionReason}` : ''}` +
          rejectedPostNoticeSuffix(deadline),
        link: rejectedPostNoticeLink(input.postId, input.expectedReviewedAt),
      },
    })
    await tx.$executeRaw`
      INSERT INTO PostRejectionRetention (postId,rejectedAt,recoverableUntil,nextEligibleAt,noticeCommittedAt)
      VALUES (${input.postId},${input.expectedReviewedAt},${deadline},${deadline},${markedAt})
    `
    return { result: 'graceGranted', expiresAt: deadline } as const
  }, { maxWait: 3_000, timeout: 5_000 })
}
