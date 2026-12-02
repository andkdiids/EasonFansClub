/**
 * FRIEND_RELATION_V3 production logical backup.
 *
 * STRICTLY READ-ONLY against the database: every statement is a SELECT. The
 * script only writes local backup files. It captures the three historical
 * relation models together with the block list and the per-user validity
 * snapshot, so the backup alone is enough to restore the exact pre-migration
 * relation state.
 *
 * Usage:
 *   FRIEND_V3_DATABASE_URL='mysql://...' npx tsx scripts/database-migration/friend-relation-v3-backup.ts --out-dir /path/to/dir
 *
 * Output files:
 *   <dir>/friendship.tsv.gz
 *   <dir>/friend-follow.tsv.gz
 *   <dir>/follow.tsv.gz
 *   <dir>/block.tsv.gz
 *   <dir>/user-validity.tsv.gz
 *   <dir>/manifest.json
 */
import { createHash } from 'node:crypto'
import { createGzip } from 'node:zlib'
import { createWriteStream } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { PrismaClient } from '@prisma/client'

type PairRow = { a: string; b: string; createdAt: Date | null }
type UserValidityRow = { id: string; status: string; isDeleted: number; hasProfile: number }

function requireOutDir(): string {
  const args = process.argv.slice(2)
  const outArg = args.findIndex((value) => value === '--out-dir')
  const dir = outArg >= 0 ? args[outArg + 1] : null
  if (!dir) {
    console.error('--out-dir is required')
    process.exit(2)
  }
  return dir
}

const outDir = requireOutDir()

const prisma = new PrismaClient({
  datasources: { db: { url: process.env.FRIEND_V3_DATABASE_URL || process.env.DATABASE_URL } },
})

async function readRows<T>(sql: string, chunk = 20000): Promise<T[]> {
  const out: T[] = []
  let offset = 0
  for (;;) {
    const rows = await prisma.$queryRawUnsafe<T[]>(`${sql} LIMIT ${chunk} OFFSET ${offset}`)
    if (!rows.length) break
    for (const row of rows) out.push(row)
    if (rows.length < chunk) break
    offset += chunk
  }
  return out
}

function stamp(value: Date | null | undefined): string {
  return value instanceof Date ? value.toISOString() : ''
}

async function writeGzipLines(filePath: string, header: string, lines: string[]) {
  const hash = createHash('sha256')
  const source = Readable.from([`${header}\n`, ...lines.map((line) => `${line}\n`)])
  source.on('data', (chunk: Buffer) => hash.update(chunk))
  await pipeline(source, createGzip({ level: 9 }), createWriteStream(filePath))
  return hash.digest('hex')
}

async function main() {
  const startedAt = new Date()
  await mkdir(outDir, { recursive: true })

  const [friendshipRows, friendFollowRows, followRows, blockRows, userRows] = await Promise.all([
    readRows<PairRow>('SELECT userAId AS a, userBId AS b, createdAt AS createdAt FROM `Friendship`'),
    readRows<PairRow>('SELECT followerId AS a, followedId AS b, createdAt AS createdAt FROM `FriendFollow`'),
    readRows<PairRow>('SELECT followerId AS a, followingId AS b, createdAt AS createdAt FROM `Follow`'),
    readRows<PairRow>('SELECT blockerId AS a, blockedId AS b, createdAt AS createdAt FROM `Block`'),
    readRows<UserValidityRow>(
      `SELECT u.id AS id, u.status AS status, u.isDeleted AS isDeleted,
              CASE WHEN p.userId IS NULL THEN 0 ELSE 1 END AS hasProfile
       FROM \`User\` u LEFT JOIN \`Profile\` p ON p.userId = u.id`,
    ),
  ])

  const files: Array<{ name: string; rows: number; sha256: string }> = []

  files.push({
    name: 'friendship.tsv.gz',
    rows: friendshipRows.length,
    sha256: await writeGzipLines(
      join(outDir, 'friendship.tsv.gz'),
      'userAId\tuserBId\tcreatedAt',
      friendshipRows.map((row) => `${row.a}\t${row.b}\t${stamp(row.createdAt)}`),
    ),
  })

  files.push({
    name: 'friend-follow.tsv.gz',
    rows: friendFollowRows.length,
    sha256: await writeGzipLines(
      join(outDir, 'friend-follow.tsv.gz'),
      'followerId\tfollowedId\tcreatedAt',
      friendFollowRows.map((row) => `${row.a}\t${row.b}\t${stamp(row.createdAt)}`),
    ),
  })

  files.push({
    name: 'follow.tsv.gz',
    rows: followRows.length,
    sha256: await writeGzipLines(
      join(outDir, 'follow.tsv.gz'),
      'followerId\tfollowingId\tcreatedAt',
      followRows.map((row) => `${row.a}\t${row.b}\t${stamp(row.createdAt)}`),
    ),
  })

  files.push({
    name: 'block.tsv.gz',
    rows: blockRows.length,
    sha256: await writeGzipLines(
      join(outDir, 'block.tsv.gz'),
      'blockerId\tblockedId\tcreatedAt',
      blockRows.map((row) => `${row.a}\t${row.b}\t${stamp(row.createdAt)}`),
    ),
  })

  files.push({
    name: 'user-validity.tsv.gz',
    rows: userRows.length,
    sha256: await writeGzipLines(
      join(outDir, 'user-validity.tsv.gz'),
      'userId\tstatus\tisDeleted\thasProfile',
      userRows.map((row) => `${row.id}\t${row.status}\t${row.isDeleted ? 1 : 0}\t${row.hasProfile ? 1 : 0}`),
    ),
  })

  const manifest = {
    feature: 'FRIEND_RELATION_V3',
    kind: 'LOGICAL_RELATION_BACKUP',
    startedAt: startedAt.toISOString(),
    finishedAt: new Date().toISOString(),
    databaseIdentifier: process.env.FRIEND_V3_DB_IDENTIFIER || null,
    productionRelease: process.env.PRODUCTION_RELEASE_SHA || null,
    readOnlyGuarantee: 'Only SELECT statements were issued against the database.',
    restoreInstructions: [
      '1. DELETE FROM `OpeningMessageQuota` (the table created by this migration; it holds no pre-existing data).',
      '2. DELETE FROM `Friendship` WHERE createdAt >= <backfill-window-start> to remove rows created by the backfill.',
      '3. DELETE FROM `FriendFollow` WHERE createdAt >= <backfill-window-start> to remove rows created by the backfill.',
      '4. DELETE FROM `Follow` WHERE createdAt >= <backfill-window-start> to remove rows created by the backfill.',
      '5. The historical rows are preserved by the backfill design (INSERT IGNORE only), so restoring the',
      '   pre-migration state requires removing only the rows whose createdAt falls inside the backfill window.',
    ],
    files,
  }

  await writeFile(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  console.log(JSON.stringify(manifest, null, 2))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
