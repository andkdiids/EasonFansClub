import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { getRejectedPostRecoveryDraft, saveRejectedPostRecoveryDraft } from '@/lib/rejected-post-recovery-draft'

const testUrl = process.env.REJECTION_RECOVERY_TEST_DATABASE_URL

test('rejected recovery saves privately, cancels its exact cycle, and serializes with approval', {
  skip: !testUrl, timeout: 60_000,
}, async () => {
  const url = new URL(testUrl!)
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.username, 'fixture')
  assert.equal(url.pathname, '/ecfc_rejection_recovery_test')
  assert.ok(url.port && url.port !== '3306')
  const db = new PrismaClient({ datasources: { db: { url: url.href } } })
  const previousFlag = process.env.POST_REJECTION_RETENTION_ENABLED
  const now = new Date()
  const rejectedAt = new Date(now.getTime() - 3_000)
  const noticedAt = new Date(now.getTime() - 2_000)
  const deadline = new Date(rejectedAt.getTime() + 24 * 60 * 60_000)
  const sourceUpdatedAt = new Date(now.getTime() - 2_500)
  const owner = { postId: 'post', authorId: 'owner', expectedPostUpdatedAt: sourceUpdatedAt, expectedRejectedAt: rejectedAt, expectedNoticeCommittedAt: noticedAt }
  const edit = { ...owner, expectedVersion: null, title: 'edited' }
  const postSnapshot = () => db.$queryRaw`SELECT * FROM \`Post\` WHERE id = 'post'`
  const recoveryCount = async () => Number((await db.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) AS count FROM PostRejectedRecoveryDraft`)[0].count)
  const queueDate = async (postId: string) => (await db.$queryRaw<Array<{ nextEligibleAt: Date | null }>>`
    SELECT nextEligibleAt FROM PostRejectionRetention WHERE postId = ${postId}`)[0]?.nextEligibleAt
  try {
    // Minimal existing tables, but apply the exact checked-in MySQL migrations
    // for retention and recovery rather than reproducing their new schema here.
    await db.$executeRaw`CREATE TABLE \`Post\` (
      id VARCHAR(191) PRIMARY KEY, authorId VARCHAR(191) NOT NULL,
      title VARCHAR(191) NOT NULL, content TEXT NOT NULL, richContent JSON NULL,
      moderationStatus VARCHAR(32) NOT NULL, reviewedAt DATETIME(3), updatedAt DATETIME(3) NOT NULL, isDeleted BOOLEAN NOT NULL DEFAULT false
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    await db.$executeRaw`CREATE TABLE PostDraft (
      userId VARCHAR(191) PRIMARY KEY, content TEXT NOT NULL, version INT NOT NULL
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    for (const name of ['20261216205900_add_post_rejection_retention', '20261217115500_add_post_rejected_recovery_draft']) {
      const migration = readFileSync('prisma/migrations/' + name + '/migration.sql', 'utf8')
      for (const fragment of migration.replace(/^--.*$/gm, '').split(';')) {
        if (fragment.trim()) await db.$executeRawUnsafe(fragment.trim())
      }
    }
    await db.$executeRaw`INSERT INTO PostDraft (userId, content, version) VALUES ('owner', 'normal draft', 7)`
    const normalDraft = await db.$queryRaw`SELECT * FROM PostDraft`
    for (const id of ['post', 'rich', 'expired', 'no-notice', 'raced', 'rollback', 'source-changed']) {
      const rich = id === 'rich' ? '{"type":"doc"}' : null
      const rowRejectedAt = id === 'expired' ? new Date(rejectedAt.getTime() - 25 * 60 * 60_000) : rejectedAt
      const rowNoticedAt = id === 'expired' ? new Date(rowRejectedAt.getTime() + 1_000) : id === 'no-notice' ? null : noticedAt
      const rowDeadline = new Date(rowRejectedAt.getTime() + 24 * 60 * 60_000)
      await db.$executeRaw`INSERT INTO \`Post\`
        (id, authorId, title, content, richContent, moderationStatus, reviewedAt, updatedAt)
        VALUES (${id}, 'owner', 'original', 'body', ${rich}, 'REJECTED', ${rowRejectedAt}, ${sourceUpdatedAt})`
      await db.$executeRaw`INSERT INTO PostRejectionRetention
        (postId, rejectedAt, recoverableUntil, nextEligibleAt, noticeCommittedAt)
        VALUES (${id}, ${rowRejectedAt}, ${rowDeadline}, ${rowDeadline}, ${rowNoticedAt})`
    }
    const originalPost = await postSnapshot()

    delete process.env.POST_REJECTION_RETENTION_ENABLED
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, edit), { status: 'disabled' })
    process.env.POST_REJECTION_RETENTION_ENABLED = 'true'
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...edit, authorId: 'non-owner' }), { status: 'unavailable' })
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...edit, expectedNoticeCommittedAt: rejectedAt }), { status: 'unavailable' })
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...edit, postId: 'no-notice' }), { status: 'unavailable' })
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...edit, expectedRejectedAt: noticedAt }), { status: 'unavailable' })
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...edit, title: ' original ', content: 'body\r\n' }), { status: 'unchanged' })
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...edit, postId: 'rich', content: 'replace rich' }), { status: 'invalid' })
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, {
      ...edit, postId: 'expired',
      expectedRejectedAt: new Date(rejectedAt.getTime() - 25 * 60 * 60_000),
      expectedNoticeCommittedAt: new Date(rejectedAt.getTime() - 25 * 60 * 60_000 + 1_000),
    }), { status: 'expired' })
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...edit, expectedPostUpdatedAt: now }), { status: 'conflict' })
    assert.equal(await recoveryCount(), 0)
    assert.equal((await queueDate('post'))?.getTime(), deadline.getTime())

    const saved = await saveRejectedPostRecoveryDraft(db, edit)
    assert.equal(saved.status, 'saved')
    if (saved.status !== 'saved') throw new Error('Expected saved draft')
    assert.equal(saved.draft.version, 1)
    assert.equal(saved.draft.titleOverride, 'edited')
    assert.equal(await queueDate('post'), null)
    assert.deepEqual(await postSnapshot(), originalPost)
    assert.deepEqual(await db.$queryRaw`SELECT * FROM PostDraft`, normalDraft)
    assert.deepEqual(await getRejectedPostRecoveryDraft(db, owner), saved.draft)
    assert.equal(await getRejectedPostRecoveryDraft(db, { ...owner, authorId: 'non-owner' }), null)
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, edit), saved)
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...edit, title: 'stale edit' }), { status: 'conflict' })
    const overwrite = await saveRejectedPostRecoveryDraft(db, { ...edit, expectedVersion: 1, title: undefined, content: 'updated plaintext' })
    assert.equal(overwrite.status, 'saved')
    if (overwrite.status !== 'saved') throw new Error('Expected saved draft')
    assert.equal(overwrite.draft.version, 2)
    assert.equal(overwrite.draft.titleOverride, 'edited')
    assert.equal(overwrite.draft.contentOverride, 'updated plaintext')
    assert.equal((await saveRejectedPostRecoveryDraft(db, { ...edit, postId: 'rich' })).status, 'saved')

    const changed = { ...edit, postId: 'source-changed' }
    assert.equal((await saveRejectedPostRecoveryDraft(db, changed)).status, 'saved')
    await db.$executeRaw`UPDATE \`Post\` SET updatedAt = ${now}, title = 'other editor' WHERE id = 'source-changed'`
    assert.equal(await getRejectedPostRecoveryDraft(db, changed), null)
    assert.equal(await getRejectedPostRecoveryDraft(db, { ...changed, expectedPostUpdatedAt: now }), null)
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, { ...changed, expectedPostUpdatedAt: now, expectedVersion: 1 }), { status: 'conflict' })

    // A committed approval holds the same Post lock and wins over a queued save.
    let locked!: () => void
    let unlock!: () => void
    const hasLock = new Promise<void>(resolve => { locked = resolve })
    const mayCommit = new Promise<void>(resolve => { unlock = resolve })
    const approve = db.$transaction(async tx => {
      await tx.$executeRaw`UPDATE \`Post\` SET moderationStatus = 'APPROVED' WHERE id = 'raced'`
      locked()
      await mayCommit
    })
    await hasLock
    const racedSave = saveRejectedPostRecoveryDraft(db, { ...edit, postId: 'raced' })
    unlock()
    await approve
    assert.deepEqual(await racedSave, { status: 'unavailable' })
    assert.equal((await queueDate('raced'))?.getTime(), deadline.getTime())

    // A subsequent review resets the queue timestamp; old data/requests cannot
    // reappear or mark the later cycle cancelled.
    const nextRejectedAt = new Date(now.getTime() - 1_000)
    const nextNoticedAt = now
    const nextDeadline = new Date(nextRejectedAt.getTime() + 24 * 60 * 60_000)
    await db.$transaction(async tx => {
      await tx.$executeRaw`UPDATE \`Post\` SET reviewedAt = ${nextRejectedAt} WHERE id = 'post'`
      await tx.$executeRaw`UPDATE PostRejectionRetention
        SET rejectedAt = ${nextRejectedAt}, noticeCommittedAt = ${nextNoticedAt},
            recoverableUntil = ${nextDeadline}, nextEligibleAt = ${nextDeadline} WHERE postId = 'post'`
    })
    const nextEdit = { ...edit, expectedRejectedAt: nextRejectedAt, expectedNoticeCommittedAt: nextNoticedAt, content: 'new cycle only' }
    assert.equal(await getRejectedPostRecoveryDraft(db, nextEdit), null)
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, edit), { status: 'unavailable' })
    assert.equal((await queueDate('post'))?.getTime(), nextDeadline.getTime())
    const nextSaved = await saveRejectedPostRecoveryDraft(db, nextEdit)
    assert.equal(nextSaved.status, 'saved')
    if (nextSaved.status !== 'saved') throw new Error('Expected saved draft')
    assert.equal(nextSaved.draft.version, 1)
    assert.equal(nextSaved.draft.contentOverride, 'new cycle only')

    const beforeRollback = await recoveryCount()
    await db.$executeRaw`UPDATE PostRejectionRetention SET editLeaseUntil = recoverableUntil WHERE postId = 'rollback'`
    await db.$executeRaw`ALTER TABLE PostRejectionRetention ADD CONSTRAINT fixture_refuses_cancellation
      CHECK (editLeaseUntil IS NULL OR nextEligibleAt IS NOT NULL)`
    await assert.rejects(saveRejectedPostRecoveryDraft(db, { ...edit, postId: 'rollback' }))
    assert.equal(await recoveryCount(), beforeRollback)
    assert.equal((await queueDate('rollback'))?.getTime(), deadline.getTime())
    assert.deepEqual(await db.$queryRaw`SELECT * FROM PostDraft`, normalDraft)

    // Preserve rich content even if it was independently added after a plain
    // recovery was saved for the same cycle.
    await db.$executeRaw`UPDATE \`Post\` SET richContent = '{"type":"doc"}' WHERE id = 'post'`
    assert.equal(await getRejectedPostRecoveryDraft(db, nextEdit), null)
    assert.deepEqual(await saveRejectedPostRecoveryDraft(db, {
      ...nextEdit, expectedVersion: 1, content: undefined, title: 'do not apply stale plain text',
    }), { status: 'invalid' })
  } finally {
    if (previousFlag === undefined) delete process.env.POST_REJECTION_RETENTION_ENABLED
    else process.env.POST_REJECTION_RETENTION_ENABLED = previousFlag
    await db.$disconnect()
  }
})
