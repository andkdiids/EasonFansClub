import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { classifyRejectedPostShadow, sampleRejectedPostShadow } from '../lib/rejected-post-retention-shadow'

const base = {
  postId: 'synthetic-post',
  moderationStatus: 'REJECTED',
  postStatus: 'DRAFT',
  isDeleted: BigInt(0),
  reviewedAt: new Date('2026-12-16T00:00:00.000Z'),
  rejectedAt: new Date('2026-12-16T00:00:00.000Z'),
  recoverableUntil: new Date('2026-12-17T00:00:00.000Z'),
  noticeCommittedAt: new Date('2026-12-16T00:00:01.000Z'),
  editLeaseUntil: null,
  recoveryDraftId: null,
  databaseNow: new Date('2026-12-17T00:00:00.000Z'),
}

test('exact noticed rejection can be inspected when due; lease blocks only until it expires', () => {
  assert.equal(classifyRejectedPostShadow(base), 'wouldInspect')
  const lease = new Date(base.databaseNow.getTime() + 1)
  assert.equal(classifyRejectedPostShadow({ ...base, editLeaseUntil: lease }), 'protected')
  assert.equal(classifyRejectedPostShadow({ ...base, editLeaseUntil: lease, databaseNow: lease }), 'wouldInspect')
  assert.equal(classifyRejectedPostShadow({ ...base, databaseNow: new Date(base.databaseNow.getTime() - 1) }), 'protected')
})

test('approval, resubmission, cycle drift, missing notice, soft deletes, and drafts are protected', () => {
  const cases: Partial<Parameters<typeof classifyRejectedPostShadow>[0]>[] = [
    { moderationStatus: 'APPROVED' },
    { moderationStatus: 'PENDING' },
    { reviewedAt: null },
    { reviewedAt: new Date(base.reviewedAt.getTime() + 1) },
    { noticeCommittedAt: null },
    { noticeCommittedAt: new Date(base.rejectedAt.getTime() - 1) },
    { noticeCommittedAt: base.recoverableUntil },
    { recoveryDraftId: 'earlier-cycle-draft' },
    { isDeleted: BigInt(1) },
    { postStatus: 'DELETED' },
  ]
  for (const fields of cases) assert.equal(classifyRejectedPostShadow({ ...base, ...fields }), 'protected')
})

test('inventory uses one bounded server-clock SELECT and returns redacted counts', async () => {
  let calls = 0
  const reader = {
    $queryRaw: async (strings: TemplateStringsArray, limit: number) => {
      calls++
      assert.match(strings.join('?'), /WHERE nextEligibleAt <= UTC_TIMESTAMP\(3\)[\s\S]*LIMIT \?/)
      assert.doesNotMatch(strings.join('?'), /DELETE FROM|UPDATE |INSERT |FOR UPDATE|storageKey|authorId/i)
      assert.equal(limit, 2)
      return [base, { ...base, recoveryDraftId: 'private-snapshot' }]
    },
  } as unknown as Pick<Prisma.TransactionClient, '$queryRaw'>
  await assert.rejects(sampleRejectedPostShadow(reader, 201), RangeError)
  await assert.rejects(sampleRejectedPostShadow(reader, 0), RangeError)
  assert.deepEqual(await sampleRejectedPostShadow(reader, 2), { sampled: 2, wouldInspect: 1, protected: 1, hitLimit: true })
  assert.equal(calls, 1)
})
