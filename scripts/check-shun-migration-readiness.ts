import 'dotenv/config'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { prisma } from '@/lib/prisma'

const columnPhase = '20261210184000_add_shun_escrow_headroom_column'
const challenge = '20261210204000_add_shun_exclusive_challenge'
const pack = '20261210185000_add_shun_item_pack_purchase'
const relevantTables = ['User', 'ShunItemPackPurchase', 'ShunExclusiveChallenge', 'ShunDefenseReceipt', 'ShunEscrowMovement']
const expectedTriggers = ['User_guard_shun_headroom_insert', 'User_guard_shun_headroom_update']

export type MysqlNameMode = 0 | 1 | 2
export function mysqlNameMode(raw: unknown): MysqlNameMode {
  if (raw === 0 || raw === BigInt(0)) return 0
  if (raw === 1 || raw === BigInt(1)) return 1
  if (raw === 2 || raw === BigInt(2)) return 2
  throw new Error('MYSQL_NAME_MODE_UNVERIFIED')
}
export function tableNameMatches(seen: string, expected: string, mode: MysqlNameMode): boolean {
  return mode === 0 ? seen === expected : seen.toLowerCase() === expected.toLowerCase()
}
export function hasShunMigrationGrants(rows: string[], schema: string, mode: MysqlNameMode = 0): boolean {
  if (!/^[a-zA-Z0-9_]+$/.test(schema) || rows.some(line => /^REVOKE\b/i.test(line))) return false
  const user = new Set<string>(), createSchema = new Set<string>()
  for (const line of rows) {
    const match = /^GRANT ([A-Z ,]+) ON (\*\.\*|`[a-zA-Z0-9_]+`\.(?:\*|`User`)) TO /i.exec(line)
    if (!match) continue
    const scope = match[2]
    const isSchema = scope === '*.*' || tableNameMatches(scope, '`' + schema + '`.*', mode)
    if (!isSchema && !tableNameMatches(scope, '`' + schema + '`.`User`', mode)) continue
    for (const part of match[1].toUpperCase().split(',').map(x => x.trim())) {
      user.add(part)
      if (isSchema) createSchema.add(part)
    }
  }
  return (createSchema.has('ALL PRIVILEGES') || ['CREATE', 'ALTER', 'SELECT', 'INSERT', 'UPDATE'].every(p => createSchema.has(p))) &&
    (user.has('ALL PRIVILEGES') || ['ALTER', 'TRIGGER', 'REFERENCES', 'SELECT', 'UPDATE'].every(p => user.has(p)))
}

export type ShunDdlFacts = {
  version: string; readOnly: number; superReadOnly: number; logBin: number; trust: number;
  engine: string; format: string; fulltext: number; versions: number; fields: number;
}
export function shunDdlBlocker(f: ShunDdlFacts): string | null {
  const v = /^8\.(0|4)\.(\d+)(?:$|[-.])/.exec(f.version)
  if (!v || (v[1] === '0' && Number(v[2]) < 29)) return 'MYSQL_VERSION_UNVERIFIED'
  if (f.readOnly !== 0 || f.superReadOnly !== 0) return 'WRITER_UNVERIFIED'
  if (f.logBin !== 0 && (f.logBin !== 1 || f.trust !== 1)) return 'TRIGGER_BINLOG_POLICY_UNVERIFIED'
  if (f.engine !== 'InnoDB' || !['DYNAMIC', 'COMPACT', 'REDUNDANT'].includes(f.format.toUpperCase()) || f.fulltext !== 0) return 'USER_TABLE_NOT_INSTANT_ELIGIBLE'
  if (!Number.isInteger(f.versions) || f.versions < 0 || f.versions >= 64 ||
      !Number.isInteger(f.fields) || f.fields < 1 || f.fields >= 1022) return 'INSTANT_DICTIONARY_CAPACITY_UNVERIFIED'
  return null
}

export async function inspectShunPackMigration(db = prisma) {
  const [casing] = await db.$queryRaw<Array<{ mode: bigint | number }>>`
    SELECT @@lower_case_table_names AS mode
  `
  const mode = mysqlNameMode(casing?.mode)
  const ledger = await db.$queryRaw<Array<{ name: string; finished: Date | null }>>`
    SELECT migration_name AS name, finished_at AS finished FROM _prisma_migrations
    WHERE migration_name IN (${challenge}, ${pack}) AND rolled_back_at IS NULL
  `
  const columns = await db.$queryRaw<Array<{ name: string; type: string; nullable: string; initialValue: string | null }>>`
    SELECT COLUMN_NAME AS name, DATA_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS initialValue
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND BINARY (CASE WHEN @@lower_case_table_names = 0 THEN TABLE_NAME ELSE LOWER(TABLE_NAME) END)
      = BINARY (CASE WHEN @@lower_case_table_names = 0 THEN 'User' ELSE 'user' END)
      AND COLUMN_NAME = 'shunEscrowHeadroom'
  `
  const phaseA = await db.$queryRaw<Array<{ checksum: string; finished: Date | null; rolledBack: Date | null }>>`
    SELECT checksum, finished_at AS finished, rolled_back_at AS rolledBack FROM _prisma_migrations
    WHERE migration_name = ${columnPhase}
  `
  const phaseAChecksum = createHash('sha256').update(await readFile('prisma/migrations/' + columnPhase + '/migration.sql')).digest('hex')
  const installed = columns[0]
  if (phaseA.length !== 1 || !phaseA[0].finished || phaseA[0].rolledBack || phaseA[0].checksum !== phaseAChecksum ||
      columns.length !== 1 || !installed || installed.type !== 'int' || installed.nullable !== 'NO' ||
      String(installed.initialValue) !== '0') throw new Error('PHASE_A_UNVERIFIED')
  const artifacts = await db.$queryRaw<Array<{ name: string; engine: string; format: string }>>`
    SELECT TABLE_NAME AS name, ENGINE AS engine, ROW_FORMAT AS format
    FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND ( (@@lower_case_table_names = 0 AND BINARY TABLE_NAME IN
        ('User', 'ShunItemPackPurchase', 'ShunExclusiveChallenge', 'ShunDefenseReceipt', 'ShunEscrowMovement')) OR
      (@@lower_case_table_names IN (1, 2) AND BINARY LOWER(TABLE_NAME) IN
        ('user', 'shunitempackpurchase', 'shunexclusivechallenge', 'shundefensereceipt', 'shunescrowmovement')) )
  `
  const triggers = await db.$queryRaw<Array<{ name: string; kind: string; timing: string; tbl: string }>>`
    SELECT TRIGGER_NAME AS name, EVENT_MANIPULATION AS kind, ACTION_TIMING AS timing, EVENT_OBJECT_TABLE AS tbl
    FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE()
      AND TRIGGER_NAME IN ('User_guard_shun_headroom_insert', 'User_guard_shun_headroom_update')
  `
  if (ledger.length === 2 && new Set(ledger.map(x => x.name)).size === 2 && ledger.every(x => x.finished)) {
    const c = columns[0]
    if (columns.length !== 1 || !c || c.type !== 'int' || c.nullable !== 'NO' || String(c.initialValue) !== '0' ||
        !relevantTables.every(n => artifacts.some(t => tableNameMatches(t.name, n, mode))) ||
        !expectedTriggers.every((n, i) => triggers.some(t => tableNameMatches(t.name, n, mode) && tableNameMatches(t.tbl, 'User', mode) && t.timing === 'BEFORE' && t.kind === (i === 0 ? 'INSERT' : 'UPDATE')))) {
      throw new Error('APPLIED_SCHEMA_UNVERIFIED')
    }
    return 'ALREADY_APPLIED'
  }
  const t = artifacts[0]
  if (ledger.length || triggers.length || artifacts.length !== 1 || !t || !tableNameMatches(t.name, 'User', mode)) throw new Error('PARTIAL_SCHEMA_OR_LEDGER')
  const [server] = await db.$queryRaw<Array<{ schemaName: string; roleName: string; version: string; ro: bigint; sro: bigint; bin: bigint; trust: bigint }>>`
    SELECT DATABASE() AS schemaName, CURRENT_ROLE() AS roleName, VERSION() AS version,
      @@GLOBAL.read_only AS ro, @@GLOBAL.super_read_only AS sro,
      @@GLOBAL.log_bin AS bin, @@GLOBAL.log_bin_trust_function_creators AS trust
  `
  if (!server || server.roleName !== 'NONE') throw new Error('EFFECTIVE_GRANTS_UNVERIFIED')
  let grants: Array<Record<string, string>>
  try {
    grants = await db.$queryRawUnsafe<Array<Record<string, string>>>('SHOW GRANTS FOR CURRENT_USER()')
  } catch {
    throw new Error('EFFECTIVE_GRANTS_UNVERIFIED')
  }
  if (!hasShunMigrationGrants(grants.flatMap(Object.values), server.schemaName, mode)) throw new Error('EFFECTIVE_GRANTS_UNVERIFIED')
  // Phase B adds tables and trigger guards only. No INSTANT column change
  // remains, so it needs no elevated InnoDB dictionary read.
  const reason = shunDdlBlocker({ version: server.version, readOnly: Number(server.ro), superReadOnly: Number(server.sro),
    logBin: Number(server.bin), trust: Number(server.trust), engine: t.engine ?? '', format: t.format ?? '',
    fulltext: 0, versions: 0, fields: 1 })
  if (reason) throw new Error(reason)
  return 'READ_ONLY_CHECKS_PASSED'
}

if (process.argv[1]?.replace(/\\/g, '/').endsWith('/check-shun-migration-readiness.ts')) {
  const safe = /^(?:PHASE_A_UNVERIFIED|MYSQL_NAME_MODE_UNVERIFIED|APPLIED_SCHEMA_UNVERIFIED|PARTIAL_SCHEMA_OR_LEDGER|EFFECTIVE_GRANTS_UNVERIFIED|INSTANT_DICTIONARY_METADATA_UNAVAILABLE|MYSQL_VERSION_UNVERIFIED|WRITER_UNVERIFIED|TRIGGER_BINLOG_POLICY_UNVERIFIED|USER_TABLE_NOT_INSTANT_ELIGIBLE|INSTANT_DICTIONARY_CAPACITY_UNVERIFIED)$/
  void inspectShunPackMigration().then(result => console.log('SHUN_MIGRATION_PREFLIGHT=' + result)).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : ''
    console.error('SHUN_MIGRATION_PREFLIGHT_FAILED=' + (safe.test(message) ? message : 'METADATA_QUERY_FAILED'))
    process.exitCode = 1
  }).finally(() => prisma.$disconnect().catch(() => undefined))
}
