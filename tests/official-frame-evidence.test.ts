import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { readOfficialFrameProgress } from '../lib/official-frame-evidence'
import { officialFrameOfferSchema } from '../lib/official-frame-offer'

test('frame qualification reads only scoped server records for the actual user', async () => {
  const writes: unknown[] = []
  const now = new Date('2026-12-25T04:00:00Z')
  const from = new Date('2026-12-24T16:00:00Z')
  const until = new Date('2026-12-25T16:00:00Z')
  const db = {
    checkIn: { async count(input: unknown) { writes.push(input); return 1 } },
    growthTaskCompletion: { async count(input: unknown) { writes.push(input); return 2 } },
  } as unknown as Prisma.TransactionClient
  const offer = officialFrameOfferSchema.parse({
    rotation: 'ALL', mode: 'CONDITIONAL_AUTO', enabled: true, visible: true,
    eligibility: { from: from.toISOString(), until: until.toISOString() }, claims: {},
    conditions: [{ kind: 'CHECKIN_DATE', date: '2026-12-25' }, { kind: 'POST', count: 2 }],
  })
  assert.equal((await readOfficialFrameProgress(db, 'member-a', offer, now)).eligible, true)
  const timestamps = { gte: from, lt: until, lte: now }
  assert.deepEqual(writes, [
    { where: { userId: 'member-a', checkinDateKey: '2026-12-25', type: 'NORMAL', createdAt: timestamps } },
    { where: { userId: 'member-a', taskCode: 'PUBLISH_POST_ACTIVE', completedAt: timestamps } },
  ])
})

test('incomplete activity registration is not attendance, and automatic games use bounded game-code matching', async () => {
  const now = new Date('2026-12-25T06:00:00Z')
  const checkedInAt = new Date('2026-12-25T04:00:00Z')
  const endsAt = new Date('2026-12-25T07:00:00Z')
  const activities = { status: 'ACTIVE', checkedInAt, verifiedAt: null, checkInSource: 'AUTO_AFTER_ACTIVITY_END',
    Activity: { endsAt, verificationMode: 'QR', status: 'PUBLISHED' } }
  const offer = officialFrameOfferSchema.parse({
    rotation: 'ALL', mode: 'CONDITIONAL_AUTO', enabled: true, visible: true,
    eligibility: {}, claims: {}, conditions: [{ kind: 'ACTIVITY', id: 'ACT-1' }, { kind: 'GAME', game: 'A', count: 1 }],
  })
  const db = {
    activityRegistration: {
      async findUnique(input: { where: unknown }) {
        assert.deepEqual(input.where, { activityId_userId: { userId: 'member-a', activityId: 'ACT-1' } })
        return activities
      },
    },
    growthTaskCompletion: { async count(input: { where: { sourceEventId: unknown } }) {
      assert.deepEqual(input.where.sourceEventId, { startsWith: 'A:' })
      return 1
    } },
  } as unknown as Prisma.TransactionClient
  assert.equal((await readOfficialFrameProgress(db, 'member-a', offer, now)).eligible, false)
  activities.checkInSource = 'QR'
  assert.equal((await readOfficialFrameProgress(db, 'member-a', offer, now)).eligible, true)
})
