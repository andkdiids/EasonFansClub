import 'dotenv/config'
import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

export const columnPhase = '20261210184000_add_shun_escrow_headroom_column'
const migrationName = /^\d{14}_[a-z0-9_]+$/
const sha = /^[a-f0-9]{64}$/
const priorStopped = [
  '20261210185000_add_shun_item_pack_purchase',
  '20261210204000_add_shun_exclusive_challenge',
]

export const pinnedHistoricalRollbackNames = [
  '20260815090000_add_song_ratings',
  '20260816120000_add_want_listen_game',
  '20260820140000_add_want_listen_session_exclusion',
] as const
const pinnedHistoricalRollbacks = new Set<string>(pinnedHistoricalRollbackNames)
const reviewedSql = [
  'SET SESSION lock_wait_timeout = 5;',
  'ALTER TABLE `User` ADD COLUMN `shunEscrowHeadroom` INT NOT NULL DEFAULT 0, ALGORITHM=INSTANT;',
].join('\n')
type Attempt = { name: string; checksum: string; finished: boolean; rolledBack: boolean }
type Column = { type: string; nullable: string; initialValue: string | null; extra: string }

export function columnPhaseState(manifest: Map<string, string>, ledger: Attempt[], columns: Column[]) {
  if (!manifest.has(columnPhase) || [...manifest.keys()].at(-1) !== columnPhase ||
      priorStopped.some(name => manifest.has(name)) ||
      [...manifest].some(([name, checksum]) => !migrationName.test(name) || !sha.test(checksum))) {
    throw new Error('PHASE_A_CANONICAL_HISTORY_INVALID')
  }
  // Compute the peer independently of ledger order. The allowance never applies
  // to a successful checksum mismatch, an active attempt, or the reviewed phase.
  const exactSuccessCounts = new Map<string, number>()
  const pinnedRollbackCounts = new Map<string, number>()
  for (const row of ledger) {
    if (!pinnedHistoricalRollbacks.has(row.name)) continue
    if (row.finished && !row.rolledBack && manifest.get(row.name) === row.checksum) {
      exactSuccessCounts.set(row.name, (exactSuccessCounts.get(row.name) ?? 0) + 1)
    }
    if (!row.finished && row.rolledBack) {
      pinnedRollbackCounts.set(row.name, (pinnedRollbackCounts.get(row.name) ?? 0) + 1)
    }
  }
  const completed = new Set<string>()
  for (const row of ledger) {
    const canonical = manifest.get(row.name)
    const pinned = pinnedHistoricalRollbacks.has(row.name) && !row.finished && row.rolledBack
    const verifiedPeer = pinned && pinnedRollbackCounts.get(row.name) === 1 && exactSuccessCounts.get(row.name) === 1
    if (!canonical || (pinned && !verifiedPeer) ||
        (canonical !== row.checksum && !(verifiedPeer && sha.test(row.checksum))) ||
        (row.finished && row.rolledBack) || (!row.finished && !row.rolledBack) ||
        (row.name === columnPhase && row.rolledBack)) {
      throw new Error('PHASE_A_LEDGER_UNVERIFIED')
    }
    if (!row.rolledBack) {
      if (completed.has(row.name)) throw new Error('PHASE_A_LEDGER_UNVERIFIED')
      completed.add(row.name)
    }
  }
  if ([...manifest.keys()].some(name => name !== columnPhase && !completed.has(name))) {
    throw new Error('PHASE_A_UNRELATED_MIGRATION_PENDING')
  }
  const applied = completed.has(columnPhase)
  if (applied) {
    const column = columns[0]
    if (columns.length !== 1 || !column || column.type !== 'int' || column.nullable !== 'NO' ||
        String(column.initialValue) !== '0' || column.extra !== '') throw new Error('PHASE_A_COLUMN_UNVERIFIED')
    return 'ALREADY_APPLIED'
  }
  if (columns.length !== 0) throw new Error('PHASE_A_COLUMN_UNVERIFIED')
  return 'SOLE_PENDING'
}

export async function readColumnPhaseManifest(root: string) {
  const entries = await readdir(root, { withFileTypes: true })
  const manifest = new Map<string, string>()
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) {
      if (!entry.isFile() || !['README.md', 'migration_lock.toml'].includes(entry.name)) {
        throw new Error('PHASE_A_CANONICAL_HISTORY_INVALID')
      }
      continue
    }
    const sql = await readFile(resolve(root, entry.name, 'migration.sql'))
    if (entry.name === columnPhase && sql.toString('utf8').trimEnd() !== reviewedSql) {
      throw new Error('PHASE_A_CANONICAL_HISTORY_INVALID')
    }
    manifest.set(entry.name, createHash('sha256').update(sql).digest('hex'))
  }
  return manifest
}

async function inspect() {
  const url = new URL(process.env.DATABASE_URL || '')
  if (url.protocol !== 'mysql:') throw new Error('PHASE_A_WRITER_UNVERIFIED')
  const manifest = await readColumnPhaseManifest(resolve('prisma/migrations'))
  const db = new PrismaClient({ log: [] })
  try {
    const [server] = await db.$queryRaw<Array<{ version: string; readOnly: bigint; superReadOnly: bigint; mode: bigint }>>`
      SELECT VERSION() AS version, @@GLOBAL.read_only AS readOnly,
        @@GLOBAL.super_read_only AS superReadOnly, @@lower_case_table_names AS mode
    `
    const version = /^8\.(0|4)\.(\d+)(?:$|[-.])/.exec(server?.version ?? '')
    if (!server || !version || (version[1] === '0' && Number(version[2]) < 29) ||
        Number(server.readOnly) !== 0 || Number(server.superReadOnly) !== 0 ||
        ![0, 1, 2].includes(Number(server.mode))) throw new Error('PHASE_A_WRITER_UNVERIFIED')
    const users = await db.$queryRaw<Array<{ engine: string }>>`
      SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
      AND BINARY (CASE WHEN @@lower_case_table_names = 0 THEN TABLE_NAME ELSE LOWER(TABLE_NAME) END)
        = BINARY (CASE WHEN @@lower_case_table_names = 0 THEN 'User' ELSE 'user' END)
    `
    if (users.length !== 1 || users[0].engine !== 'InnoDB') throw new Error('PHASE_A_WRITER_UNVERIFIED')
    const ledger = await db.$queryRaw<Array<{ name: string; checksum: string; finished: Date | null; rolledBack: Date | null }>>`
      SELECT migration_name AS name, checksum, finished_at AS finished, rolled_back_at AS rolledBack
      FROM _prisma_migrations
    `
    const columns = await db.$queryRaw<Column[]>`
      SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS initialValue, EXTRA AS extra
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
        AND BINARY (CASE WHEN @@lower_case_table_names = 0 THEN TABLE_NAME ELSE LOWER(TABLE_NAME) END)
          = BINARY (CASE WHEN @@lower_case_table_names = 0 THEN 'User' ELSE 'user' END)
        AND COLUMN_NAME = 'shunEscrowHeadroom'
    `
    return columnPhaseState(manifest, ledger.map(row => ({
      ...row, finished: row.finished !== null, rolledBack: row.rolledBack !== null,
    })), columns)
  } finally {
    await db.$disconnect()
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/check-shun-escrow-column-phase.ts')) {
  void inspect().then(state => console.log('SHUN_ESCROW_COLUMN_PHASE=' + state)).catch((error: unknown) => {
    const code = error instanceof Error ? error.message : ''
    console.error('SHUN_ESCROW_COLUMN_PHASE_FAILED=' +
      (/^PHASE_A_(CANONICAL_HISTORY_INVALID|LEDGER_UNVERIFIED|UNRELATED_MIGRATION_PENDING|COLUMN_UNVERIFIED|WRITER_UNVERIFIED)$/.test(code)
        ? code : 'DATABASE_CHECK_FAILED'))
    process.exitCode = 1
  })
}
