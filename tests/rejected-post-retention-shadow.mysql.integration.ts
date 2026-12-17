import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { sampleHistoricalRejectedPostCohort, sampleRejectedPostInventory } from '../lib/rejected-post-retention-inventory'
import { sampleRejectedPostShadow } from '../lib/rejected-post-retention-shadow'

const fixtureUrl = process.env.REJECTION_SHADOW_MYSQL_FIXTURE_URL

test('MySQL: oldest due candidates are sampled without touching current data or secrets', {
  skip: !fixtureUrl, timeout: 30_000,
}, async () => {
  const url = new URL(fixtureUrl!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.username, 'fixture')
  assert.equal(url.pathname, '/ecfc_rejection_shadow_test')
  assert.ok(url.port && url.port !== '3306')
  const db = new PrismaClient({ datasources: { db: { url: url.href } } })
  try {
    const [tables] = await db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE()`
    assert.equal(Number(tables.n), 0, 'requires a fresh disposable schema')
    await db.$executeRaw`CREATE TABLE Post (
      id VARCHAR(191) NOT NULL PRIMARY KEY, status VARCHAR(20) NOT NULL, moderationStatus VARCHAR(20) NOT NULL,
      isDeleted BOOLEAN NOT NULL DEFAULT FALSE, reviewedAt DATETIME(3), createdAt DATETIME(3) DEFAULT '2017-01-01'
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    for (const name of ['20261216205900_add_post_rejection_retention','20261217115500_add_post_rejected_recovery_draft','20261217150000_add_rejected_post_full_recovery_snapshot']) {
      const statements = readFileSync('prisma/migrations/' + name + '/migration.sql', 'utf8').replace(/^--.*$/gm, '').split(';')
      for (const node of statements) if (node.trim()) await db.$executeRawUnsafe(node.trim())
    }
    await db.$executeRaw`INSERT INTO Post (id,status,moderationStatus,isDeleted,reviewedAt) VALUES
      ('ok','DRAFT','REJECTED', 0, '2020-01-01'), ('no-notice','DRAFT','REJECTED', 0, '2020-01-01'),
      ('future','DRAFT','REJECTED', 0, '2020-01-01'), ('approved','PUBLISHED','APPROVED', 0, '2020-01-01'),
      ('has-draft','DRAFT','REJECTED', 0, '2020-01-01'), ('new-review','DRAFT','REJECTED', 0, '2025-01-01'),
      ('unknown-review','DRAFT','REJECTED', 0, NULL), ('history-a','DRAFT','REJECTED', 0, '2019-01-01'),
      ('history-b','DRAFT','REJECTED', 0, '2019-02-01'), ('deleted','DELETED','REJECTED', 1, '2020-01-01')`
    await db.$executeRaw`INSERT INTO PostRejectionRetention (postId,rejectedAt,recoverableUntil,nextEligibleAt,noticeCommittedAt) VALUES
      ('ok','2020-01-01','2020-01-02','2020-01-02','2020-01-01 00:01'),
      ('no-notice','2020-01-01','2020-01-02','2020-01-03',NULL),
      ('approved','2020-01-01','2020-01-02','2020-01-04','2020-01-01 00:01'),
      ('has-draft','2020-01-01','2020-01-02','2020-01-05','2020-01-01 00:01'),
      ('future','2020-01-01','2099-01-03','2099-01-03','2020-01-01 00:01')`
    await db.$executeRaw`INSERT INTO PostRejectedRecoveryDraft (postId,rejectedAt,noticeCommittedAt,postUpdatedAt,version,savedAt)
      VALUES ('has-draft','2020-01-01','2020-01-01 00:01','2020-01-01',1,'2020-01-01 00:02')`
    await db.$executeRawUnsafe('CREATE INDEX Post_moderationStatus_createdAt_idx ON Post(moderationStatus,createdAt)')
    const readAllPosts = () => db.$queryRaw`SELECT * FROM Post ORDER BY id`
    const beforePosts = await readAllPosts()
    const readFixture = () => db.$queryRaw`SELECT p.*, q.*, d.version FROM Post p INNER JOIN PostRejectionRetention q ON q.postId=p.id
      LEFT JOIN PostRejectedRecoveryDraft d ON d.postId=p.id ORDER BY p.id`
    const before = await readFixture()
    assert.deepEqual(await sampleRejectedPostShadow(db, 1), { sampled: 1, wouldInspect: 1, protected: 0, hitLimit: true })
    assert.deepEqual(await sampleRejectedPostShadow(db, 10), { sampled: 4, wouldInspect: 1, protected: 3, hitLimit: false })
    const cutoff = new Date('2024-01-01T00:00:00.000Z')
    const pages = []
    let next: Awaited<ReturnType<typeof sampleHistoricalRejectedPostCohort>>['next'] = null
    do {
      const page = await sampleHistoricalRejectedPostCohort(db, { cohortBefore: cutoff, limit: 2, cursor: next ?? undefined })
      pages.push(page)
      next = page.next
      assert.ok(pages.length <= 5, 'stable cursor must not repeat rows with duplicate creation times')
    } while (next)
    assert.deepEqual(pages.map(page => page.sampled), [2, 2, 2, 2, 1])
    assert.deepEqual(pages.map(page => page.next?.postId), ['future', 'history-a', 'new-review', 'ok', undefined])
    assert.equal(pages.reduce((sum, page) => sum + page.wouldRequireReminder, 0), 2)
    assert.equal(pages.reduce((sum, page) => sum + page.beyond24Hours, 0), 2)
    assert.equal(pages.reduce((sum, page) => sum + page.missingReviewDate, 0), 1)
    assert.equal(pages.reduce((sum, page) => sum + page.alreadyTracked, 0), 4)
    assert.equal(pages.reduce((sum, page) => sum + page.other, 0), 2)
    const inventory = await sampleRejectedPostInventory(db, { cohortBefore: cutoff, limit: 20 })
    assert.equal(inventory.historical.sampled, 9)
    assert.deepEqual(inventory.dueQueue, { sampled: 4, wouldInspect: 1, protected: 3, hitLimit: false })
    assert.deepEqual(await readFixture(), before)
    assert.deepEqual(await readAllPosts(), beforePosts)
  } finally {
    await db.$disconnect()
  }
})
