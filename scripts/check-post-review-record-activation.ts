import 'dotenv/config'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

const migrationName = '20261227030000_post_review_queue_event'
const controlKey = 'post-review-aggregate-control:v2'

type Column = {
  name: string; columnType: string; nullable: string; defaultValue: string | null
  extra: string; charset: string | null; collation: string | null
}
type Index = {
  name: string; nonUnique: bigint | number; seq: bigint | number
  columnName: string; indexType: string; direction: string | null; subPart: bigint | number | null; visibility: string
}

const expectedColumns = [
  ['id', 'bigint', 'NO', null, 'auto_increment', null, null],
  ['eventKey', 'varchar(64)', 'NO', null, '', 'utf8mb4', 'utf8mb4_unicode_ci'],
  ['postId', 'varchar(191)', 'YES', null, '', 'utf8mb4', 'utf8mb4_unicode_ci'],
  ['kind', 'varchar(16)', 'NO', null, '', 'utf8mb4', 'utf8mb4_unicode_ci'],
  ['createdAt', 'datetime(3)', 'NO', 'current_timestamp(3)', 'default_generated', null, null],
  ['processedAt', 'datetime(3)', 'YES', null, '', null, null],
  ['checkpoint', 'varchar(191)', 'YES', null, '', 'utf8mb4', 'utf8mb4_unicode_ci'],
  ['state', 'json', 'YES', null, '', null, null],
]
const expectedIndexes = [
  ['PRIMARY', 0, 1, 'id'],
  ['PostReviewQueueEvent_eventKey_key', 0, 1, 'eventKey'],
  ['PostReviewQueueEvent_pending_idx', 1, 1, 'processedAt'],
  ['PostReviewQueueEvent_pending_idx', 1, 2, 'id'],
  ['PostReviewQueueEvent_post_idx', 1, 1, 'postId'],
  ['PostReviewQueueEvent_post_idx', 1, 2, 'id'],
]

function exact(left: unknown, right: unknown) {
  return JSON.stringify(left) === JSON.stringify(right)
}

async function main() {
  const phase = process.argv[2] || 'record'
  if (phase !== 'record' && phase !== 'aggregate') throw Error('INVALID_POST_REVIEW_ACTIVATION_PHASE')
  const url = process.env.DATABASE_URL
  if (!url || new URL(url).protocol !== 'mysql:') throw Error('MYSQL_CONFIGURATION_REQUIRED')
  // This dedicated proof performs SELECTs only and never emits a database URL,
  // connection error message, recipient identity, post content, or ledger logs.
  const db = new PrismaClient({ datasources: { db: { url } }, log: [] })
  try {
    const table = await db.$queryRaw<Array<{ engine: string; collation: string; tableType: string }>>`
      SELECT ENGINE AS engine, TABLE_COLLATION AS collation, TABLE_TYPE AS tableType
      FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'PostReviewQueueEvent'
    `
    if (table.length !== 1 || table[0].engine?.toLowerCase() !== 'innodb'
        || table[0].collation !== 'utf8mb4_unicode_ci' || table[0].tableType !== 'BASE TABLE') throw Error('QUEUE_TABLE_SHAPE_MISMATCH')

    const columns = await db.$queryRaw<Column[]>`
      SELECT COLUMN_NAME AS name, COLUMN_TYPE AS columnType, IS_NULLABLE AS nullable,
        COLUMN_DEFAULT AS defaultValue, EXTRA AS extra, CHARACTER_SET_NAME AS charset, COLLATION_NAME AS collation
      FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'PostReviewQueueEvent'
      ORDER BY ORDINAL_POSITION
    `
    const actualColumns = columns.map(c => [
      c.name, c.columnType.toLowerCase(), c.nullable, c.defaultValue?.toLowerCase() ?? null,
      // MySQL 8 emits DEFAULT_GENERATED for expression defaults; the exact
      // default itself is independently verified, and ON UPDATE isn't allowed.
      c.name === 'createdAt' && c.extra === '' ? 'default_generated' : c.extra.toLowerCase(),
      c.charset, c.collation,
    ])
    if (!exact(actualColumns, expectedColumns)) throw Error('QUEUE_COLUMNS_MISMATCH')

    const indexes = await db.$queryRaw<Index[]>`
      SELECT INDEX_NAME AS name, NON_UNIQUE AS nonUnique, SEQ_IN_INDEX AS seq, COLUMN_NAME AS columnName,
        INDEX_TYPE AS indexType, COLLATION AS direction, SUB_PART AS subPart, IS_VISIBLE AS visibility
      FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'PostReviewQueueEvent'
    `
    if (indexes.some(i => i.indexType !== 'BTREE' || i.direction !== 'A' || i.subPart !== null || i.visibility !== 'YES')) {
      throw Error('QUEUE_INDEX_SHAPE_MISMATCH')
    }
    const order = (a: (string | number)[], b: (string | number)[]) => String(a[0]).localeCompare(String(b[0])) || Number(a[2]) - Number(b[2])
    const actualIndexes = indexes.map(i => [i.name, Number(i.nonUnique), Number(i.seq), i.columnName]).sort(order)
    if (!exact(actualIndexes, [...expectedIndexes].sort(order))) throw Error('QUEUE_INDEXES_MISMATCH')

    const checksum = createHash('sha256').update(await readFile(resolve('prisma/migrations', migrationName, 'migration.sql'))).digest('hex')
    const ledger = await db.$queryRaw<Array<{ checksum: string; finishedAt: Date | null; rolledBackAt: Date | null; steps: bigint | number }>>`
      SELECT checksum, finished_at AS finishedAt, rolled_back_at AS rolledBackAt, applied_steps_count AS steps
      FROM _prisma_migrations WHERE migration_name = ${migrationName}
    `
    if (ledger.length !== 1 || ledger[0].checksum !== checksum || !ledger[0].finishedAt
        || ledger[0].rolledBackAt || Number(ledger[0].steps) !== 1) throw Error('QUEUE_MIGRATION_LEDGER_MISMATCH')
    const control = await db.$queryRaw<Array<{ total: bigint | number }>>`
      SELECT COUNT(*) AS total FROM PostReviewQueueEvent WHERE eventKey = ${controlKey}
    `
    // A prior failed rollout may have recorded real entries/exits before
    // rollback. Keep them; do not require an empty event table or backfill.
    if (Number(control[0]?.total) !== 0) throw Error('QUEUE_AGGREGATION_ALREADY_INITIALIZED')
    console.log('POST_REVIEW_RECORD_ACTIVATION_SCHEMA=PASS')
    console.log('POST_REVIEW_RECORD_ACTIVATION_LEDGER=PASS')
    console.log('POST_REVIEW_RECORD_ACTIVATION_CONTROL=ABSENT')
    if (phase === 'aggregate') {
      // Same actual Post/reviewer definitions as the durable projector. This
      // is a read-only activation snapshot, not a frozen production count;
      // the worker will independently recompute from its transactional view.
      const { pendingPostReviewWhere, postReviewerWhere } = await import('../lib/post-review-aggregate')
      const [processed, pendingEvents, pendingPostCount, reviewerCount] = await db.$transaction([
        db.$queryRaw<Array<{ total: bigint | number }>>`
          SELECT COUNT(*) AS total FROM PostReviewQueueEvent WHERE processedAt IS NOT NULL
        `,
        db.$queryRaw<Array<{ total: bigint | number; invalid: bigint | number }>>`
          SELECT COUNT(*) AS total,
            COUNT(CASE WHEN kind NOT IN ('ENTRY','EXIT') OR postId IS NULL THEN 1 END) AS invalid
          FROM PostReviewQueueEvent WHERE processedAt IS NULL
        `,
        db.post.count({ where: pendingPostReviewWhere }),
        db.user.count({ where: postReviewerWhere }),
      ], { isolationLevel: 'RepeatableRead' })
      if (Number(processed[0]?.total) !== 0 || Number(pendingEvents[0]?.invalid) !== 0) {
        throw Error('QUEUE_RECORD_ONLY_STATE_MISMATCH')
      }
      // Precisely the existing worker bootstrap limits; do not introduce a
      // new minimum natural-event count or unrelated historical data gate.
      if (pendingPostCount > 2000 || reviewerCount > 256) throw Error('QUEUE_BOOTSTRAP_LIMIT_EXCEEDED')
      console.log('POST_REVIEW_AGGREGATE_ACTIVATION_RECORD_STATE=PASS')
      console.log('POST_REVIEW_AGGREGATE_ACTIVATION_UNPROCESSED=' + Number(pendingEvents[0].total))
      console.log('POST_REVIEW_AGGREGATE_ACTIVATION_PENDING=' + pendingPostCount)
      console.log('POST_REVIEW_AGGREGATE_ACTIVATION_REVIEWERS=' + reviewerCount)
    }
  } finally {
    await db.$disconnect().catch(() => undefined)
  }
}

void main().catch((error: unknown) => {
  // Only our controlled fixed reason codes may be logged, never raw engine
  // diagnostics, credentials or connection details.
  const code = error instanceof Error && /^[A-Z][A-Z0-9_]{2,80}$/.test(error.message) ? error.message : 'READONLY_QUERY_FAILED'
  console.error('POST_REVIEW_RECORD_ACTIVATION_READONLY_CHECK_FAILED=' + code)
  process.exitCode = 1
})
