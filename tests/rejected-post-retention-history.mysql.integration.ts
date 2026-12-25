import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { prepareHistoricalRejectedPostReminder } from '../lib/rejected-post-retention-history'
import { REJECTED_POST_GRACE_MS } from '../lib/rejected-post-retention'

const fixtureUrl = process.env.REJECTION_HISTORY_MYSQL_FIXTURE_URL

test('MySQL: once-only historical notice grants grace from its commit marker and rolls back with queue failure', {
  skip: !fixtureUrl, timeout: 30_000,
}, async () => {
  const url = new URL(fixtureUrl!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.username, 'fixture')
  assert.equal(url.pathname, '/ecfc_rejection_history_test')
  assert.ok(url.port && url.port !== '3306')
  const db = new PrismaClient({ datasources: { db: { url: url.href } } })
  const cohortBefore = new Date('2024-01-01T00:00:00.000Z')
  const expectedReviewedAt = new Date('2020-01-02T00:00:00.000Z')
  const notify = (postId: string, reviewed = expectedReviewedAt) =>
    prepareHistoricalRejectedPostReminder(db, { postId, expectedReviewedAt: reviewed, cohortBefore })
  try {
    const [tables] = await db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE()`
    assert.equal(Number(tables.n), 0, 'requires a fresh disposable schema')
    await db.$executeRaw`CREATE TABLE Post (
      id VARCHAR(191) NOT NULL PRIMARY KEY, status VARCHAR(20) NOT NULL, moderationStatus VARCHAR(20) NOT NULL,
      isDeleted BOOLEAN NOT NULL DEFAULT FALSE, reviewedAt DATETIME(3), authorId VARCHAR(191) NOT NULL,
      title VARCHAR(191) NOT NULL, rejectionReason VARCHAR(191), createdAt DATETIME(3)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    await db.$executeRaw`CREATE TABLE Notification (
      id VARCHAR(191) NOT NULL PRIMARY KEY, type VARCHAR(30) NOT NULL, title VARCHAR(191) NOT NULL,
      content TEXT, imageUrl TEXT, link VARCHAR(191), activityId VARCHAR(191), isRead BOOLEAN NOT NULL DEFAULT FALSE,
      createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), updatedAt DATETIME(3) NOT NULL,
      readAt DATETIME(3), recipientId VARCHAR(191) NOT NULL, actorId VARCHAR(191), \`key\` VARCHAR(191),
      aggregateCount INT, completedAt DATETIME(3), UNIQUE KEY notice_dedupe(recipientId, \`key\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    const statements = readFileSync('prisma/migrations/20261216205900_add_post_rejection_retention/migration.sql', 'utf8')
      .replace(/^--.*$/gm, '').split(';')
    for (const stmt of statements) if (stmt.trim()) await db.$executeRawUnsafe(stmt.trim())
    await db.$executeRaw`INSERT INTO Post VALUES
      ('historical','DRAFT','REJECTED',0,'2020-01-02','owner-qa','original-title','fixture-reason','2017-01-01'),
      ('rollback','DRAFT','REJECTED',0,'2020-01-04','another-owner-qa','another-title',NULL,'2018-01-01'),
      ('missing','DRAFT','REJECTED',0,NULL,'old-owner','missing-review',NULL,'2018-01-01'),
      ('approved','PUBLISHED','APPROVED',0,'2020-01-02','old-owner','approved',NULL,'2018-01-01'),
      ('stale','DRAFT','REJECTED',0,'2020-01-03','old-owner','stale',NULL,'2018-01-01'),
      ('tracked','DRAFT','REJECTED',0,'2020-01-02','old-owner','tracked',NULL,'2018-01-01')`
    await db.$executeRaw`INSERT INTO PostRejectionRetention (postId,rejectedAt,recoverableUntil,nextEligibleAt)
      VALUES ('tracked','2020-01-02','2020-01-03','2020-01-03')`
    for (const id of ['missing','approved','stale']) assert.equal((await notify(id)).result, 'notEligible')
    assert.equal((await notify('tracked')).result, 'alreadyTracked')
    assert.equal((await notify('historical', cohortBefore)).result, 'notEligible')
    const readPosts = () => db.$queryRaw`SELECT * FROM Post ORDER BY id`
    const beforePosts = await readPosts()
    const grants = await Promise.all(Array.from({ length: 3 }, () => notify('historical')))
    assert.deepEqual(grants.map(grant => grant.result).sort(), ['alreadyTracked','alreadyTracked','graceGranted'])
    const [row] = await db.$queryRaw<{
      rejectedAt: Date; recoverableUntil: Date; nextEligibleAt: Date; noticeCommittedAt: Date;
    }[]>`SELECT * FROM PostRejectionRetention WHERE postId='historical'`
    assert.equal(row.rejectedAt.toISOString(), expectedReviewedAt.toISOString())
    assert.equal(row.recoverableUntil.getTime() - row.noticeCommittedAt.getTime(), REJECTED_POST_GRACE_MS)
    assert.equal(row.nextEligibleAt.getTime(), row.recoverableUntil.getTime())
    assert.ok(Math.abs(Date.now() - row.noticeCommittedAt.getTime()) < 30_000)
    const notices = await db.notification.findMany({ select: { title: true, recipientId: true, content: true, link: true } })
    assert.equal(notices.length, 1)
    assert.equal(notices[0].recipientId, 'owner-qa')
    assert.equal(notices[0].link, '/posts/historical/edit?rejectionCycle=' + expectedReviewedAt.getTime())
    assert.match(notices[0].content ?? '', /fixture-reason[\s\S]*24小时[\s\S]*北京时间/)
    await db.$executeRawUnsafe("ALTER TABLE PostRejectionRetention ADD CONSTRAINT refuse_shadow_retention CHECK (rejectedAt <> '2020-01-04 00:00:00')")
    const rollbackReview = new Date('2020-01-04T00:00:00.000Z')
    await assert.rejects(notify('rollback', rollbackReview), /refuse_shadow_retention/)
    assert.equal(await db.notification.count(), 1)
    await db.$executeRawUnsafe('ALTER TABLE PostRejectionRetention DROP CHECK refuse_shadow_retention')
    assert.equal((await notify('rollback', rollbackReview)).result, 'graceGranted')
    assert.equal(await db.notification.count(), 2)
    assert.deepEqual(await readPosts(), beforePosts)
  } finally {
    await db.$disconnect()
  }
})
