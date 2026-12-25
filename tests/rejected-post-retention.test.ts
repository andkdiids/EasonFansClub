import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import {
  canPurgeRejectedPost,
  rejectedPostDeadline,
  rejectedPostNextEligibleAt,
  rejectedPostNoticeAccess,
  rejectedPostNoticeLink,
  rejectedPostNoticeSuffix,
  rejectedPostOwnerDeadlinePreview,
  REJECTED_POST_GRACE_MS,
  REJECTED_POST_MAX_EDIT_PROTECTION_MS,
} from '../lib/rejected-post-retention'

const reviewedAt = new Date('2026-12-16T11:00:00Z')
const until = new Date(reviewedAt.getTime() + REJECTED_POST_GRACE_MS)
const rejected = { moderationStatus: 'REJECTED', rejectionCycle: 'review-1', savedRecoveryDraft: false, recoverableUntil: until, editLeaseUntil: null, noticeCommittedAt: reviewedAt }

test('current rejection has 24 hours; historical rejection requires a committed reminder', () => {
  assert.deepEqual(rejectedPostDeadline({ kind: 'current', reviewedAt }), until)
  assert.equal(rejectedPostDeadline({ kind: 'historical', reminderCommittedAt: null }), null)
  const reminder = new Date('2026-12-20T11:00:00Z')
  assert.equal(rejectedPostDeadline({ kind: 'historical', reminderCommittedAt: reminder })?.toISOString(), '2026-12-21T11:00:00.000Z')
  assert.equal(rejectedPostDeadline({ kind: 'current', reviewedAt: new Date(NaN) }), null)
})

test('only current unchanged rejected cycle can be cleaned, not re-reviewed or retained drafts', () => {
  assert.equal(canPurgeRejectedPost(rejected, 'review-1', new Date(until.getTime() - 1)), false)
  assert.equal(canPurgeRejectedPost(rejected, 'review-1', until), true)
  for (const noticeCommittedAt of [null, new Date(NaN), until]) {
    assert.equal(canPurgeRejectedPost({ ...rejected, noticeCommittedAt }, 'review-1', until), false)
  }
  assert.equal(canPurgeRejectedPost(rejected, 'review-older', until), false)
  assert.equal(canPurgeRejectedPost({ ...rejected, savedRecoveryDraft: true }, 'review-1', until), false)
  for (const moderationStatus of ['APPROVED', 'PENDING', 'VIOLATION']) {
    assert.equal(canPurgeRejectedPost({ ...rejected, moderationStatus }, 'review-1', until), false)
  }
  assert.equal(canPurgeRejectedPost({ ...rejected, recoverableUntil: null }, 'review-1', until), false)
  assert.equal(canPurgeRejectedPost({ ...rejected, editLeaseUntil: new Date(NaN) }, 'review-1', until), false)
})

test('a recent verified edit gets one short lease without moving the rejection deadline', () => {
  const activity = new Date(until.getTime() - 40_000)
  const lease = rejectedPostNextEligibleAt(until, { verifiedActivityAt: activity, previousLeaseUntil: null })!
  assert.equal(lease.getTime(), activity.getTime() + REJECTED_POST_MAX_EDIT_PROTECTION_MS)
  assert.equal(rejectedPostNextEligibleAt(until, { verifiedActivityAt: activity, previousLeaseUntil: lease }), null)
  assert.equal(rejectedPostNextEligibleAt(until, { verifiedActivityAt: reviewedAt, previousLeaseUntil: null }), null)
  assert.equal(rejectedPostNextEligibleAt(until, { verifiedActivityAt: until, previousLeaseUntil: null }), null)
  assert.equal(canPurgeRejectedPost({ ...rejected, editLeaseUntil: lease }, 'review-1', until), false)
  assert.equal(canPurgeRejectedPost({ ...rejected, editLeaseUntil: lease }, 'review-1', lease), true)
})

test('notice includes exact Beijing cutoff without promising irreversible deletion', () => {
  const notice = rejectedPostNoticeSuffix(until)
  assert.match(notice, /首次保存恢复草稿截止/)
  assert.match(notice, /逾期仍可按原流程编辑原帖/)
  assert.match(notice, /2026\/12\/17 19:00:00/)
  assert.doesNotMatch(notice, /\u81ea\u52a8\u5220\u9664|\u65e0\u6cd5\u6062\u590d/)
})

test('edit deadline is owner-only and pinned to the exact noticed rejection cycle', () => {
  const cycle = { moderationStatus: 'REJECTED', reviewedAt, isOwner: true }
  const row = { rejectedAt: reviewedAt, recoverableUntil: until, noticeCommittedAt: reviewedAt }
  assert.deepEqual(rejectedPostOwnerDeadlinePreview(cycle, row, reviewedAt), {
    expiresAt: until.toISOString(), deadlineBeijing: '2026/12/17 19:00:00', remainingMinutes: 1440,
  })
  const secondRead = new Date(until.getTime() - 50_000)
  assert.equal(rejectedPostOwnerDeadlinePreview(cycle, row, secondRead)?.remainingMinutes, 1)
  assert.equal(rejectedPostOwnerDeadlinePreview(cycle, row, until)?.remainingMinutes, 0)
  assert.equal(rejectedPostOwnerDeadlinePreview(cycle, row, until)?.expiresAt, until.toISOString())
  assert.equal(rejectedPostOwnerDeadlinePreview({ ...cycle, isOwner: false }, row, reviewedAt), null)
  assert.equal(rejectedPostOwnerDeadlinePreview({ ...cycle, moderationStatus: 'PENDING' }, row, reviewedAt), null)
  assert.equal(rejectedPostOwnerDeadlinePreview({ ...cycle, reviewedAt: new Date(reviewedAt.getTime() + 1) }, row, reviewedAt), null)
  assert.equal(rejectedPostOwnerDeadlinePreview(cycle, { ...row, noticeCommittedAt: null }, reviewedAt), null)
  assert.equal(rejectedPostOwnerDeadlinePreview(cycle, { ...row, noticeCommittedAt: until }, reviewedAt), null)
})

test('notice route is cycle-bound and owner-only, including administrators', () => {
  const path = rejectedPostNoticeLink('example-post', reviewedAt)
  const url = new URL(path, 'https://www.ecfc.fans')
  assert.equal(url.pathname, '/posts/example-post/edit')
  const input = { enabled: true, cycle: url.searchParams.get('rejectionCycle'), ownerId: 'author',
    viewerId: 'author', moderationStatus: 'REJECTED', reviewedAt }
  assert.equal(rejectedPostNoticeAccess(input), 'current')
  assert.equal(rejectedPostNoticeAccess({ ...input, viewerId: 'other' }), 'unavailable')
  assert.equal(rejectedPostNoticeAccess({ ...input, viewerId: 'administrator' }), 'unavailable')
  assert.equal(rejectedPostNoticeAccess({ ...input, enabled: false }), 'unavailable')
  assert.equal(rejectedPostNoticeAccess({ ...input, reviewedAt: new Date(reviewedAt.getTime() + 1) }), 'unavailable')
  assert.equal(rejectedPostNoticeAccess({ ...input, moderationStatus: 'APPROVED' }), 'unavailable')
  assert.equal(rejectedPostNoticeAccess({ ...input, cycle: [input.cycle, input.cycle] }), 'unavailable')
  assert.equal(rejectedPostNoticeAccess({ ...input, cycle: undefined, enabled: false }), 'ordinary')
})

test('normal review notifications remain immediate and retention only arms with the owner notice', () => {
  const review = readFileSync('app/api/admin/posts/review/route.ts', 'utf8')
  assert.match(review, /input\.status === 'REJECTED' && process\.env\.POST_REJECTION_RETENTION_ENABLED === 'true'/)
  assert.match(review, /recipientId: input\.authorId/)
  assert.match(review, /if \(!rejectedDeadline\)\s*\{\s*await createNotification\(notice\)/)
  assert.match(review, /return await prisma\.\$transaction\(async \(db\) =>[\s\S]*?if \(current\.count !== 1\) return false\s*await createNotificationWithDb\(db,/)
  assert.match(review, /Post: \{ authorId: input\.authorId, reviewedAt: input\.reviewedAt, moderationStatus: 'REJECTED', isDeleted: false \}/)
  assert.match(review, /link: rejectedPostNoticeLink\(input\.postId, input\.reviewedAt\)/)
})