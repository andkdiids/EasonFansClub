import type { Prisma } from '@prisma/client'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

if (process.env.DATABASE_URL !== 'mysql://root@127.0.0.1:33389/ecfc_anywhere_native_qa') {
  throw new Error('Annual memoir migration requires the disposable CI database')
}

export async function verifyAnnualMemoirSnapshotMigration() {
  const { prisma } = await import('../lib/prisma')
  const { generateMemoir, readMemoir } = await import('../lib/annual-memoir-report')
  const prefix = 'annual-qa-' + randomUUID()
  const oldActivity = prefix + '-old'
  const currentActivity = prefix + '-current'
  const userId = prefix + '-u'
  const newUserId = prefix + '-new'
  const badge = prefix + '-badge'
  const boardId = prefix + '-board'
  const sharePostId = prefix + '-post'
  const now = Date.now()
  const at = (hours: number) => new Date(now + hours * 3_600_000)
  try {
    // Restore the prior unique index only on this empty, disposable runner schema.
    await prisma.$executeRawUnsafe('ALTER TABLE AnnualMemoirSnapshot ADD UNIQUE INDEX AnnualMemoirSnapshot_userId_year_key (userId, year)')
    await prisma.$executeRawUnsafe('ALTER TABLE AnnualMemoirSnapshot DROP INDEX AnnualMemoirSnapshot_userId_year_activityId_key')
    await prisma.user.createMany({ data: [userId, newUserId].map((id) => ({
      id, username: id, usernameNormalized: id, passwordHash: 'qa-not-for-login',
      nickname: 'isolated memoir', email: id + '@example.invalid', status: 'ACTIVE',
    })) })
    await prisma.activity.createMany({ data: [oldActivity, currentActivity].map((id) => ({
      id, title: id, description: 'isolated fixture', type: 'TOPIC_ACTIVITY',
      status: id === currentActivity ? 'PUBLISHED' : 'DRAFT', coverUrl: '/qa.webp',
      startsAt: at(-20), endsAt: at(20),
    })) })
    await prisma.annualMemoirConfig.create({ data: {
      activityId: currentActivity, year: 2026, publishedYear: 2026, enabled: true,
      annualBadgeId: badge, previewAt: at(-20), reservationOpensAt: at(-20),
      reservationClosesAt: at(-3), reportOpensAt: at(-2), statisticsStartAt: at(-96),
      statisticsEndAt: at(-3), notificationAt: at(-1), endsAt: at(20), settlementAt: at(21),
    } })
    const reservation = await prisma.annualMemoirReservation.create({ data: {
      activityId: currentActivity, userId, points: 74, pointsGrantedAt: at(-4), badgeId: badge, badgeGrantedAt: at(-4),
    } })
    const historical = await prisma.annualMemoirSnapshot.create({ data: {
      activityId: oldActivity, userId, year: 2026, statisticsStartAt: at(-95), statisticsEndAt: at(-24),
      templateVersion: 1, createdAt: at(-22), payload: { nickname: 'legacy-snapshot', checkIns: 8 },
    } })
    await assert.rejects(prisma.annualMemoirSnapshot.create({ data: {
      activityId: currentActivity, userId, year: 2026, statisticsStartAt: at(-96), statisticsEndAt: at(-3),
      templateVersion: 1, payload: {},
    } }), { code: 'P2002' })
    const ddl = readFileSync('prisma/migrations/20261212175000_scope_annual_memoir_snapshots_to_activity/migration.sql', 'utf8')
      .replace(/^--.*$/gm, '').trim().replace(/;$/, '')
    await prisma.$executeRawUnsafe(ddl)
    const cold = performance.now()
    const [first, second] = await Promise.all([generateMemoir(currentActivity, userId), generateMemoir(currentActivity, userId)])
    assert.ok(first && second)
    assert.equal(first.id, second.id)
    assert.equal(first.payload.nickname, 'isolated memoir')
    assert.equal(first.payload.checkIns, 0)
    assert.equal(await prisma.annualMemoirSnapshot.count({ where: { activityId: currentActivity, userId } }), 1)
    const elapsed = Math.round(performance.now() - cold)
    const replayAt = performance.now()
    assert.equal((await generateMemoir(currentActivity, userId))?.id, first.id)
    assert.equal((await readMemoir(currentActivity, userId))?.id, first.id)
    const replayElapsed = Math.round(performance.now() - replayAt)
    assert.ok(await generateMemoir(currentActivity, newUserId))
    await assert.rejects(prisma.annualMemoirSnapshot.create({ data: {
      activityId: currentActivity, userId, year: 2026, statisticsStartAt: at(-96), statisticsEndAt: at(-3),
      templateVersion: 1, payload: {},
    } }), { code: 'P2002' })
    assert.deepEqual(await prisma.annualMemoirSnapshot.findUnique({ where: { id: historical.id } }), historical)
    assert.deepEqual(await prisma.annualMemoirReservation.findUnique({ where: { id: reservation.id } }), reservation)
    assert.deepEqual(await prisma.$queryRaw`SELECT COUNT(*) AS total FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'AnnualMemoirSnapshot'`, [{ total: BigInt(2) }])
    console.log(JSON.stringify({ oldIndexCollision: true, noDuplicateFormal: true, replay: true, newAccount: true, oldSnapshotUnchanged: true, reservationUnchanged: true, coldConcurrentMs: elapsed, replayTwoReadsMs: replayElapsed }))
    const { createDefaultTopicActivityV2Program } = await import('../lib/topic-activity-v2-config')
    const { reviewTopicActivityV2Submission, dispatchDueTopicActivityV2Rewards, queueTopicActivityV2FailedReward, topicV2EntryGrantKey } = await import('../lib/topic-activity-v2')
    const { annualShareFeeLedgerKey, readAnnualShareRewardAudit } = await import('../lib/annual-memoir-share-reward-audit')
    const { grantTopicActivityPointsInTransaction } = await import('../lib/topic-activity-points')
    const due = new Date('2026-12-22T23:59:00+08:00')
    const submitted = new Date('2026-12-14T12:00:00+08:00')
    const end = new Date('2026-12-22T23:50:00+08:00')
    await prisma.board.create({ data: { id: boardId, slug: boardId, name: boardId } })
    await prisma.post.create({ data: { id: sharePostId, boardId, authorId: newUserId, title: 'share fixture', content: 'isolated' } })
    await prisma.badge.create({ data: { id: badge, name: badge, code: badge, slug: badge } })
    const program = createDefaultTopicActivityV2Program()
    program.enabled = true
    program.platformRewards = { enabled: true, allowStacking: true, maxPlatforms: null, maxEntries: null }
    program.entries = ['weibo', 'douyin'].map((key, sortOrder) => ({
      id: prefix + '-' + key, platformKey: key, platformName: key, title: key, instructions: 'fixture', materialRequirement: '',
      minImages: 0, maxImages: 0, points: 96, enabled: true, sortOrder, startsAt: null, endsAt: null, allowResubmit: true,
    }))
    await prisma.activity.update({ where: { id: currentActivity }, data: {
      activityPostId: sharePostId, startsAt: new Date('2026-12-13T00:00:00+08:00'), endsAt: end,
      rewardGrantMode: 'IMMEDIATE', rewardGrantAt: null, topicProgram: program as unknown as Prisma.InputJsonValue,
    } })
    await prisma.annualMemoirConfig.update({ where: { activityId: currentActivity }, data: { endsAt: end, settlementAt: due } })
    const entryIds: string[] = []
    for (const [index, entry] of program.entries.entries()) {
      const entryConfig = entry as unknown as Prisma.InputJsonObject
      await prisma.topicActivityRewardEntry.create({ data: { id: entry.id, activityId: currentActivity, platformKey: entry.platformKey,
        config: entryConfig, enabled: true, sortOrder: index } })
      const reply = await prisma.reply.create({ data: { postId: sharePostId, authorId: userId, content: 'fixture' } })
      const submission = await prisma.topicActivitySubmission.create({ data: { activityId: currentActivity, userId, commentId: reply.id,
        rewardEntryId: entry.id, status: index === 0 ? 'APPROVED' : 'PENDING', submittedAt: submitted,
        rewardSnapshot: { entry: entryConfig },
      } })
      entryIds.push(submission.id)
    }
    const participation = await prisma.topicActivityParticipation.create({ data: {
      activityId: currentActivity, userId, approvedSubmissionCount: 1, rewardStatus: 'GRANTED',
    } })
    await prisma.$transaction(async tx => {
      const paid = await tx.topicActivityRewardGrant.create({ data: {
        participationId: participation.id, activityId: currentActivity, userId, kind: 'POINTS', status: 'GRANTED', points: 96,
        rewardEntryId: program.entries[0].id, origin: 'PLATFORM', grantKey: topicV2EntryGrantKey(currentActivity, program.entries[0].id, userId),
        rewardSnapshot: { entry: program.entries[0] as unknown as Prisma.InputJsonObject }, grantedAt: submitted,
      } })
      await grantTopicActivityPointsInTransaction(tx, {
        activityId: currentActivity, userId, points: 96, businessKey: annualShareFeeLedgerKey(currentActivity, userId, 'weibo'),
        reason: 'historically credited fixture only', sourceEventId: paid.id, now: submitted,
      })
    })
    // Run the real scheduler before any new approval: the old paid user is staged for the medal, not paid again.
    await dispatchDueTopicActivityV2Rewards({ now: new Date(due.getTime() - 1), batchSize: 10 })
    let beforeShare = await readAnnualShareRewardAudit(prisma, currentActivity, badge)
    assert.equal(beforeShare.feePaidAmount, 96)
    assert.equal(beforeShare.pendingBadges, 1)
    assert.equal(await prisma.userBadge.count({ where: { badgeId: badge } }), 0)
    await reviewTopicActivityV2Submission({ activityId: currentActivity, submissionId: entryIds[1], reviewerId: newUserId,
      status: 'APPROVED', now: new Date(due.getTime() - 1) })
    beforeShare = await readAnnualShareRewardAudit(prisma, currentActivity, badge)
    assert.equal(beforeShare.pendingFees, 1)
    assert.equal(beforeShare.pendingBadges, 1)
    assert.equal(beforeShare.feePaidRows, 1)
    assert.equal(await prisma.topicActivityRewardGrant.count({ where: { activityId: currentActivity, kind: 'BADGE' } }), 1)
    const willRetry = await prisma.topicActivityRewardGrant.findFirstOrThrow({
      where: { activityId: currentActivity, kind: 'POINTS', status: 'PENDING' }, select: { id: true },
    })
    await prisma.topicActivityRewardGrant.update({ where: { id: willRetry.id }, data: { status: 'FAILED', errorMessage: 'fixture-only simulated failure' } })
    const retry = { activityId: currentActivity, rewardId: willRetry.id, actorId: newUserId }
    await assert.rejects(queueTopicActivityV2FailedReward({ ...retry, now: new Date(due.getTime() - 1) }), { code: 'TOPIC_V2_REWARD_NOT_DUE' })
    assert.equal(await prisma.pointLog.count({ where: { activityId: currentActivity } }), 1)
    const requests = await Promise.all([queueTopicActivityV2FailedReward({ ...retry, now: due }), queueTopicActivityV2FailedReward({ ...retry, now: due })])
    assert.equal(requests.filter(result => result.queued).length, 1)
    assert.equal(await prisma.pointLog.count({ where: { activityId: currentActivity } }), 1)
    console.log('topic-reward-retry-real-mysql: pre-deadline rejected, two requests queue once, no inline payment')
    await Promise.all([dispatchDueTopicActivityV2Rewards({ now: due, batchSize: 10 }), dispatchDueTopicActivityV2Rewards({ now: due, batchSize: 10 })])
    const afterShare = await readAnnualShareRewardAudit(prisma, currentActivity, badge)
    assert.equal(afterShare.feePaidRows, 2)
    assert.equal(afterShare.feePaidAmount, 192)
    assert.equal(afterShare.badgePaidRows, 1)
    assert.equal(afterShare.pendingBadges, 0)
    assert.equal(await prisma.userBadge.count({ where: { badgeId: badge, userId: newUserId } }), 0)
    assert.deepEqual(await prisma.annualMemoirReservation.findUnique({ where: { id: reservation.id } }), reservation)
    console.log('annual-share-rewards-real-mysql: old points preserved; no early payment; both platforms and one badge; parallel replay safe; reservation unchanged')
  } finally {
    await prisma.annualMemoirSnapshot.deleteMany({ where: { activityId: { in: [oldActivity, currentActivity] } } })
    await prisma.annualMemoirReservation.deleteMany({ where: { activityId: currentActivity } })
    await prisma.annualMemoirConfig.deleteMany({ where: { activityId: currentActivity } })
    // Clean isolated dependent rows in FK order; Activity cannot cascade past RewardEntry RESTRICT.
    await prisma.topicActivityReviewLog.deleteMany({ where: { activityId: currentActivity } })
    await prisma.topicActivityRewardGrant.deleteMany({ where: { activityId: currentActivity } })
    await prisma.topicActivitySubmission.deleteMany({ where: { activityId: currentActivity } })
    await prisma.topicActivityRewardEntry.deleteMany({ where: { activityId: currentActivity } })
    await prisma.topicActivityParticipation.deleteMany({ where: { activityId: currentActivity } })
    await prisma.pointLog.deleteMany({ where: { activityId: currentActivity } })
    await prisma.activity.deleteMany({ where: { id: { in: [oldActivity, currentActivity] } } })
    await prisma.post.deleteMany({ where: { id: sharePostId } })
    await prisma.board.deleteMany({ where: { id: boardId } })
    await prisma.userBadge.deleteMany({ where: { badgeId: badge } })
    await prisma.badge.deleteMany({ where: { id: badge } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, newUserId] } } })
    await prisma.$disconnect()
  }
}
