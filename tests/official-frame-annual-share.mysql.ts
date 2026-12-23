import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { readOfficialFrameProgress } from '../lib/official-frame-evidence'
import { frameOfferIsClaimable, officialFrameOfferSchema } from '../lib/official-frame-offer'

const url = process.env.AVATAR_FRAME_ANNUAL_SHARE_TEST_URL
if (process.env.NODE_ENV !== 'test' || !url || !/^mysql:\/\/[^@]+@127\.0\.0\.1:\d+\/annual_frame_recovery_fixture$/.test(url)) throw new Error('Disposable isolated MySQL only')
const db = new PrismaClient({ datasourceUrl: url })
const prefix = 'annual-rule-qa-' + randomUUID()
const activityId = prefix + '-activity'
const otherActivityId = prefix + '-other'
const boardId = prefix + '-board'
const postId = prefix + '-post'
const from = new Date('2031-12-11T16:00:00.000Z')
const inside = new Date('2031-12-20T03:00:00.000Z')
const until = new Date('2031-12-23T02:56:00.000Z')
const claimCutoff = new Date('2031-12-23T04:59:00.000Z')
const cases = ['approved','pending','wrong_owner','other_platform','nested','late_at_boundary','deleted','wrong_activity','inactive']
const users = new Map(cases.map(key => [key, prefix + '-' + key]))
const uid = (key: string) => users.get(key)!

async function main() {
  assert.deepEqual(await db.$queryRaw`SELECT DATABASE() AS name`, [{ name: 'annual_frame_recovery_fixture' }])
  await db.user.createMany({ data: Array.from(users, ([key, id]) => ({
    id, username: id, usernameNormalized: id, nickname: key, email: id+'@example.invalid',
    passwordHash: 'synthetic', isDeleted: key === 'inactive',
  })) })
  await db.board.create({ data: { id: boardId, slug: boardId, name: 'Test' } })
  await db.post.create({ data: { id: postId, boardId, authorId: uid('approved'), title: 'Annual rule QA', content: 'fixture' } })
  await db.activity.createMany({ data: [activityId, otherActivityId].map(id => ({
    id, activityPostId: id === activityId ? postId : null, title: 'Annual rule QA', description: 'fixture', type: 'TOPIC_ACTIVITY',
    status: 'PUBLISHED', coverUrl: '/fixture.png', startsAt: from, endsAt: new Date('2031-12-22T15:59:00.000Z'),
  })) })
  await db.annualMemoirConfig.create({ data: { activityId, year: 2031, publishedYear: 2031, enabled: true,
    previewAt: from, reservationOpensAt: from, reservationClosesAt: from, reportOpensAt: inside,
    statisticsStartAt: from, statisticsEndAt: inside, notificationAt: inside, endsAt: until, settlementAt: until,
  } })
  const first = await db.topicActivityRewardEntry.create({ data: { activityId, platformKey: 'weibo', config: {} } })
  const second = await db.topicActivityRewardEntry.create({ data: { activityId, platformKey: 'douyin', config: {} } })
  const irrelevant = await db.topicActivityRewardEntry.create({ data: { activityId, platformKey: 'other', config: {} } })
  const other = await db.topicActivityRewardEntry.create({ data: { activityId: otherActivityId, platformKey: 'weibo', config: {} } })
  let parentId = ''
  for (const key of cases) {
    const comment = await db.reply.create({ data: { postId, authorId: uid(key === 'wrong_owner' ? 'approved' : key), content: 'fixture',
      ...(key === 'nested' ? { parentId } : {}), isDeleted: key === 'deleted',
    } })
    if (key === 'approved') parentId = comment.id
    await db.topicActivitySubmission.create({ data: { activityId: key === 'wrong_activity' ? otherActivityId : activityId,
      userId: uid(key), commentId: comment.id, rewardEntryId: key === 'other_platform' ? irrelevant.id : key === 'wrong_activity' ? other.id : first.id,
      status: key === 'pending' ? 'PENDING' : 'APPROVED', submittedAt: inside, reviewedAt: key === 'late_at_boundary' ? until : inside,
    } })
  }
  const extra = await db.reply.create({ data: { postId, authorId: uid('approved'), content: 'Second platform' } })
  await db.topicActivitySubmission.create({ data: { activityId, userId: uid('approved'), commentId: extra.id, rewardEntryId: second.id, status: 'APPROVED', submittedAt: inside, reviewedAt: inside } })
  const offer = officialFrameOfferSchema.parse({ mode: 'CONDITIONAL_AUTO', visible: true, enabled: true, rotation: 'ALL',
    eligibility: { from: from.toISOString(), until: until.toISOString() },
    claims: { from: from.toISOString(), until: claimCutoff.toISOString() },
    conditions: [{ kind: 'ANNUAL_MEMOIR_SHARE_APPROVED', id: activityId }],
  })
  const results = await Promise.all(cases.map(key => readOfficialFrameProgress(db, uid(key), offer, claimCutoff)))
  assert.deepEqual(results.map(x => x.eligible), [true,false,false,false,false,false,false,false,false])
  assert.equal(results[0].progress[0].current, 1)
  assert.equal(frameOfferIsClaimable(offer, claimCutoff), false)
  console.log('actual MySQL: proof owner, selected activity, allowed platform, review cutoff, active user, deleted/nested, and one binary result; expired claim remains closed')
}
main().finally(async () => {
  await db.topicActivitySubmission.deleteMany({ where: { activityId: { in: [activityId, otherActivityId] } } })
  await db.topicActivityRewardEntry.deleteMany({ where: { activityId: { in: [activityId, otherActivityId] } } })
  await db.annualMemoirConfig.deleteMany({ where: { activityId } })
  await db.activity.deleteMany({ where: { id: { in: [activityId, otherActivityId] } } })
  await db.reply.deleteMany({ where: { postId, parentId: { not: null } } })
  await db.reply.deleteMany({ where: { postId } })
  await db.post.deleteMany({ where: { id: postId } })
  await db.board.deleteMany({ where: { id: boardId } })
  await db.user.deleteMany({ where: { id: { in: Array.from(users.values()) } } })
  await db.$disconnect()
}).catch(error => { console.error(error); process.exitCode = 1 })
