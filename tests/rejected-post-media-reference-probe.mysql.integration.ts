import assert from 'node:assert/strict'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { inspectRejectedPostMediaReferences } from '../lib/rejected-post-media-reference-probe'

const fixtureUrl = process.env.REJECTION_MEDIA_MYSQL_FIXTURE_URL

test('MySQL: a distinct post sharing a typed Live Photo blocks reclaim; regular URLs and lone assets remain unknown', {
  skip: !fixtureUrl, timeout: 30_000,
}, async () => {
  const url = new URL(fixtureUrl!)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.username, 'fixture')
  assert.equal(url.pathname, '/ecfc_rejection_media_test')
  assert.ok(url.port && url.port !== '3306')
  const db = new PrismaClient({ datasources: { db: { url: url.href } } })
  try {
    const [count] = await db.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema=DATABASE()`
    assert.equal(Number(count.n), 0, 'requires new disposable schema')
    await db.$executeRaw`CREATE TABLE PostMedia (
      id VARCHAR(191) NOT NULL PRIMARY KEY, postId VARCHAR(191) NOT NULL, livePhotoId VARCHAR(191),
      url VARCHAR(191) NOT NULL, KEY PostMedia_livePhotoId_idx(livePhotoId)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    await db.$executeRaw`INSERT INTO PostMedia VALUES
      ('source-shared','expired-post','asset-shared','/asset/shared'),
      ('different-post','kept-post','asset-shared','/asset/alias-for-shared'),
      ('source-lone','expired-post','asset-lone','/asset/lone'),
      ('target-duplicate','expired-post','asset-lone','/asset/duplicate'),
      ('source-legacy','expired-post',NULL,'/asset/image'),
      ('different-legacy','kept-post',NULL,'/asset/image')`
    const read = () => db.$queryRaw`SELECT * FROM PostMedia ORDER BY id`
    const before = await read()
    const check = (postMediaId: string, postId = 'expired-post') => inspectRejectedPostMediaReferences(db, { postId, postMediaId })
    assert.deepEqual(await check('source-shared'), { state: 'knownShared', witness: 'another-post-live-photo' })
    for (const id of ['source-lone','source-legacy']) {
      assert.deepEqual(await check(id), { state: 'unknown', reason: 'incomplete-reference-coverage' })
    }
    for (const [id, post] of [['missing','expired-post'], ['source-shared','kept-post'], ['../invalid','expired-post']]) {
      assert.deepEqual(await check(id,post), { state: 'unknown', reason: 'not-an-attached-media' })
    }
    assert.deepEqual(await read(), before)
  } finally {
    await db.$disconnect()
  }
})
