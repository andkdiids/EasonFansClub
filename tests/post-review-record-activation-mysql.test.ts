import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const database = process.env.POST_REVIEW_AGGREGATE_TEST_DATABASE_URL

test('actual activation proof refuses hidden indexes and an initialized aggregate control marker', { skip: !database }, async () => {
  const url = new URL(database!)
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/ecfc_post_review_qa')
  const db = new PrismaClient({ datasources: { db: { url: database! } } })
  function probe(phase = 'record') {
    return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/check-post-review-record-activation.ts', phase], {
      encoding: 'utf8', timeout: 20_000, env: { ...process.env, DATABASE_URL: database! },
    })
  }
  try {
    assert.deepEqual(await db.$queryRawUnsafe('SELECT DATABASE() AS db'), [{ db: 'ecfc_post_review_qa' }])
    const before = probe()
    assert.equal(before.status, 0, before.stderr)
    // Reversible DDL in the dedicated ephemeral service only. Prove the
    // actual checker rejects drift without weakening the index requirements.
    await db.$executeRawUnsafe('ALTER TABLE PostReviewQueueEvent ALTER INDEX PostReviewQueueEvent_pending_idx INVISIBLE')
    try {
      const hidden = probe()
      assert.equal(hidden.status, 1, hidden.stderr)
      assert.match(hidden.stderr, /QUEUE_INDEX_SHAPE_MISMATCH/)
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE PostReviewQueueEvent ALTER INDEX PostReviewQueueEvent_pending_idx VISIBLE')
    }
    const controlKey = 'post-review-aggregate-control:v2'
    await db.postReviewQueueEvent.create({ data: { eventKey: controlKey, kind: 'CONTROL' } })
    try {
      const initialized = probe()
      assert.equal(initialized.status, 1, initialized.stderr)
      assert.match(initialized.stderr, /QUEUE_AGGREGATION_ALREADY_INITIALIZED/)
    } finally {
      await db.postReviewQueueEvent.delete({ where: { eventKey: controlKey } })
    }
    const after = probe()
    assert.equal(after.status, 0, after.stderr)
    if (process.env.POST_REVIEW_AGGREGATE_ACTIVATION_QA === '1') {
      const zero = probe('aggregate')
      assert.equal(zero.status, 0, zero.stderr)
      assert.match(zero.stdout, /POST_REVIEW_AGGREGATE_ACTIVATION_UNPROCESSED=0/)
      const eventKey = 'qa-invalid-processed-entry'
      await db.postReviewQueueEvent.create({ data: { eventKey, kind: 'ENTRY', postId: 'isolated-qa', processedAt: new Date() } })
      try {
        const processed = probe('aggregate')
        assert.equal(processed.status, 1, processed.stderr)
        assert.match(processed.stderr, /QUEUE_RECORD_ONLY_STATE_MISMATCH/)
      } finally {
        await db.postReviewQueueEvent.delete({ where: { eventKey } })
      }
      await db.postReviewQueueEvent.create({ data: { eventKey, kind: 'ACK' } })
      try {
        const unexpected = probe('aggregate')
        assert.equal(unexpected.status, 1, unexpected.stderr)
        assert.match(unexpected.stderr, /QUEUE_RECORD_ONLY_STATE_MISMATCH/)
      } finally {
        await db.postReviewQueueEvent.delete({ where: { eventKey } })
      }
      const control = 'post-review-aggregate-control:v2'
      await db.postReviewQueueEvent.create({ data: { eventKey: control, kind: 'CONTROL' } })
      try {
        const initialized = probe('aggregate')
        assert.equal(initialized.status, 1, initialized.stderr)
        assert.match(initialized.stderr, /QUEUE_AGGREGATION_ALREADY_INITIALIZED/)
      } finally {
        await db.postReviewQueueEvent.delete({ where: { eventKey: control } })
      }
      assert.equal(probe('aggregate').status, 0)
      console.log('ACTUAL_POST_REVIEW_AGGREGATE_PROOF_FAIL_CLOSED_PASS')
    }
    console.log('ACTUAL_POST_REVIEW_RECORD_PROOF_FAIL_CLOSED_PASS')
  } finally {
    await db.$disconnect()
  }
})
