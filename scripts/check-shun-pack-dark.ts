import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { columnPhase, columnPhaseState, readColumnPhaseManifest } from './check-shun-escrow-column-phase'
import { inspectShunPackMigration } from './check-shun-migration-readiness'

export const reviewedShunPackMigrations = {
  '20261210185000_add_shun_item_pack_purchase': '315c43c6f0f9b076e28350eca03c6bb9f9785923dbb5c6d7ea2ebdfc882c08d6',
  '20261210204000_add_shun_exclusive_challenge': 'b9df8b1845f65a7e7ad7bcf14f57c6ddf6b6ccf2637f2f5be6f837095d9c2830',
} as const
const reviewedA = '218d66417ac53be8a1bca2c95eb9c484870e9f04e03b50102dab1b0b62e9ca74'

export function verifyDarkShunLedger(manifest: Map<string, string>, ledger: Parameters<typeof columnPhaseState>[1],
  columns: Parameters<typeof columnPhaseState>[2]) {
  const reviewedB = Object.keys(reviewedShunPackMigrations)
  if (manifest.get(columnPhase) !== reviewedA || [...manifest.keys()].slice(-2).join(',') !== reviewedB.join(',')
      || Object.entries(reviewedShunPackMigrations).some(([name, hash]) => manifest.get(name) !== hash)) {
    throw new Error('DARK_SHUN_CANONICAL_UNVERIFIED')
  }
  const phaseBRows = ledger.filter(row => reviewedB.includes(row.name))
  const prior = new Map([...manifest].filter(([name]) => !reviewedB.includes(name)))
  if (columnPhaseState(prior, ledger.filter(row => !reviewedB.includes(row.name)), columns) !== 'ALREADY_APPLIED') {
    throw new Error('DARK_SHUN_PHASE_A_NOT_APPLIED')
  }
  if (!phaseBRows.length) return 'SOLE_REVIEWED_B_PENDING'
  if (phaseBRows.length !== reviewedB.length || new Set(phaseBRows.map(row => row.name)).size !== reviewedB.length
    || phaseBRows.some(row => !row.finished || row.rolledBack || row.checksum !== manifest.get(row.name))) {
    throw new Error('DARK_SHUN_PRIOR_B_ATTEMPT')
  }
  return 'ALL_REVIEWED_B_APPLIED'
}

async function inspectDarkDeployment() {
  if (new URL(process.env.DATABASE_URL ?? '').protocol !== 'mysql:') throw new Error('DARK_SHUN_WRITER_UNVERIFIED')
  const manifest = await readColumnPhaseManifest('prisma/migrations')
  const db = new PrismaClient({ log: [] })
  try {
    const ledger = await db.$queryRaw<Array<{ name: string; checksum: string; finished: Date | null; rolledBack: Date | null }>>`
      SELECT migration_name AS name, checksum, finished_at AS finished, rolled_back_at AS rolledBack FROM _prisma_migrations
    `
    const columns = await db.$queryRaw<Parameters<typeof columnPhaseState>[2]>`
      SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS initialValue, EXTRA AS extra
      FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
        AND BINARY (CASE WHEN @@lower_case_table_names = 0 THEN TABLE_NAME ELSE LOWER(TABLE_NAME) END)
           = BINARY (CASE WHEN @@lower_case_table_names = 0 THEN 'User' ELSE 'user' END)
        AND COLUMN_NAME = 'shunEscrowHeadroom'
    `
    const state = verifyDarkShunLedger(manifest, ledger.map(row => ({
      ...row, finished: row.finished !== null, rolledBack: row.rolledBack !== null,
    })), columns)
    const inspected = await inspectShunPackMigration(db)
    if (inspected !== (state === 'ALL_REVIEWED_B_APPLIED' ? 'ALREADY_APPLIED' : 'READ_ONLY_CHECKS_PASSED')) {
      throw new Error('DARK_SHUN_STATE_UNVERIFIED')
    }
    if (state === 'ALL_REVIEWED_B_APPLIED') {
      const triggers = await db.$queryRaw<Array<{ statement: string }>>`
        SELECT ACTION_STATEMENT AS statement FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
        AND TRIGGER_NAME IN ('User_guard_shun_headroom_insert', 'User_guard_shun_headroom_update')
      `
      const normalized = (sql: string) => sql.toLowerCase().replace(/[\s`;]+/g, '')
      const expected = normalized("SET NEW.shunEscrowHeadroom = CASE WHEN NEW.shunEscrowHeadroom >= 0 AND NEW.points + NEW.shunEscrowHeadroom <= 2147483647 THEN NEW.shunEscrowHeadroom ELSE JSON_EXTRACT(CONCAT('SHUN_ESCROW_HEADROOM_VIOLATION:', NEW.shunEscrowHeadroom), '$') END")
      if (triggers.length !== 2 || triggers.some(row => normalized(row.statement) !== expected)) {
        throw new Error('DARK_SHUN_TRIGGER_BODY_UNVERIFIED')
      }
    }
    return state
  } finally {
    await db.$disconnect()
  }
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/check-shun-pack-dark.ts')) {
  void inspectDarkDeployment().then(state => console.log('SHUN_PACK_DARK=' + state)).catch((error: unknown) => {
    const code = error instanceof Error ? error.message : ''
    console.error('SHUN_PACK_DARK_FAILED=' + (/^(?:DARK_SHUN|PHASE_A)_[A-Z_]+$/.test(code) ? code : 'METADATA_UNVERIFIED'))
    process.exitCode = 1
  })
}
