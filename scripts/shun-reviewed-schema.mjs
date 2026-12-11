import { compareSchema, parseMigrationSql, readActualSchema } from '../.github/release/production-migration-ledger-diagnostic-v2.mjs'

const tables = ['ShunDefenseReceipt', 'ShunEscrowMovement', 'ShunExclusiveChallenge', 'ShunItemPackPurchase']
const touched = [
  'PointLog.action', 'ShunItemDefinition.code', 'ShunItemEntry.code', 'ShunItemEntry.type',
  'ShunItemGiftIntent.code', 'ShunItemGiftIntent.senderCode', 'ShunItemGrantTaskItem.code',
  'ShunItemInventory.code', 'ShunItemPending.code', 'ShunItemRoundEffect.code',
]

function must(value, reason) { if (!value) throw new Error(reason) }

export function reviewedShunMetadata(packSql, challengeSql) {
  const marker = '-- Phase A created the release headroom column;'
  const parts = challengeSql.split(marker)
  must(parts.length === 2, 'DARK_SHUN_SHAPE_MANIFEST_UNVERIFIED')
  // A parse-only transform of the already checksum-verified DDL. Never send
  // this output to MySQL; the new triggers are checked by the existing guard.
  const pack = parseMigrationSql(packSql
    .replace(/\bMODIFY (?=`[A-Za-z_])/g, 'ADD COLUMN ')
    .replace(/, ALGORITHM=INPLACE, LOCK=NONE;/g, ';'))
  const challenge = parseMigrationSql(parts[0])
  const manifest = Object.fromEntries(Object.keys(pack).map(key => [key, [...pack[key], ...challenge[key]]]))
  must([...manifest.tables].sort().join(',') === tables.join(','), 'DARK_SHUN_SHAPE_MANIFEST_UNVERIFIED')
  const added = new Set(tables)
  const existing = manifest.columns.filter(c => !added.has(c.table))
  must(existing.map(c => c.table + '.' + c.name).sort().join(',') === touched.join(',') &&
    existing.every(c => c.type.startsWith('enum(')), 'DARK_SHUN_SHAPE_MANIFEST_UNVERIFIED')
  return manifest
}

export function verifyReviewedShunMetadata(manifest, actual, lowerCaseTableNames) {
  must([0, 1, 2].includes(lowerCaseTableNames), 'DARK_SHUN_SHAPE_CASE_MODE_UNVERIFIED')
  const result = compareSchema(manifest, actual, { lowerCaseTableNames })
  must(result.match === 'YES', 'DARK_SHUN_SHAPE_MISMATCH')
  const normTable = x => lowerCaseTableNames === 0 ? x : x.toLowerCase()
  const fresh = new Set(tables.map(normTable))
  const keys = rows => rows.filter(o => fresh.has(normTable(o.table))).map(o =>
    [normTable(o.table), o.kind, o.name].join(':')).sort()
  must(keys(result.expected).join(',') === keys(result.actual).join(','), 'DARK_SHUN_SHAPE_EXTRA_OBJECTS')
  for (const column of manifest.columns.filter(c => c.type.startsWith('enum('))) {
    const row = actual.columns.find(c => normTable(c.table) === normTable(column.table) && c.name === column.name)
    // Preserve the configured storage order; MySQL enum ordinals matter.
    const members = type => Array.from(type.matchAll(/'([A-Z_]+)'/gi), m => m[1].toUpperCase()).join(',')
    must(row && members(row.columnType) === members(column.type), 'DARK_SHUN_SHAPE_ENUM_ORDER_UNVERIFIED')
  }
  return true
}

export async function inspectReviewedShunMetadata(db, packSql, challengeSql, lowerCaseTableNames) {
  const manifest = reviewedShunMetadata(packSql, challengeSql)
  const names = [...new Set([...manifest.tables, ...manifest.columns.map(c => c.table),
    'User', 'ShunMasterRound', 'SiteSetting', 'ShunItemConfigVersion', 'ShunItemDaily'])]
  verifyReviewedShunMetadata(manifest, await readActualSchema(db, names), lowerCaseTableNames)
  const slots = names.map(() => 'LOWER(?)').join(', ')
  const engines = await db.$queryRawUnsafe(
    'SELECT TABLE_NAME AS name, ENGINE AS engine FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN (' + slots + ')',
    ...names,
  )
  const eq = (a, b) => lowerCaseTableNames === 0 ? a === b : a.toLowerCase() === b.toLowerCase()
  must(names.every(n => engines.filter(x => eq(x.name, n) && x.engine === 'InnoDB').length === 1),
    'DARK_SHUN_SHAPE_ENGINE_UNVERIFIED')
}
