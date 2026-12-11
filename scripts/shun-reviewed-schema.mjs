import { compareSchema, parseMigrationSql } from '../.github/release/production-migration-ledger-diagnostic-v2.mjs'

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
  const freshRows = rows => rows.filter(o => fresh.has(normTable(o.table)))
  const identity = o => [normTable(o.table), o.kind, o.kind === 'TABLE' ? normTable(o.name) : o.name].join(':')
  const expectedRows = freshRows(result.expected)
  const actualRows = freshRows(result.actual)
  const expectedIds = new Set(expectedRows.map(identity))
  if (expectedRows.map(identity).sort().join(',') !== actualRows.map(identity).sort().join(',')) {
    const error = new Error('DARK_SHUN_SHAPE_EXTRA_OBJECTS')
    const columns = new Set(expectedRows.filter(o => o.kind === 'COLUMN').map(o => normTable(o.table) + ':' + o.name))
    error.shunExtraObjects = actualRows.filter(o => !expectedIds.has(identity(o))).slice(0, 12).map(o => {
      const table = tables.find(name => normTable(name) === normTable(o.table))
      const index = o.kind === 'INDEX'
      const safeColumns = index && o.columns.length <= 10 && o.columns.every(name => columns.has(normTable(o.table) + ':' + name))
      return [table, o.kind, /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(o.name) ? o.name : 'REDACTED',
        index ? (o.unique ? 'unique' : 'nonunique') : 'na', safeColumns ? o.columns.join(',') : 'na'].join(':')
    })
    throw error
  }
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
  verifyReviewedShunMetadata(manifest, await readShunSchemaRows(db, names), lowerCaseTableNames)
  const slots = names.map(() => 'LOWER(?)').join(', ')
  const engines = await db.$queryRawUnsafe(
    'SELECT TABLE_NAME AS name, ENGINE AS engine FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN (' + slots + ')',
    ...names,
  )
  const eq = (a, b) => lowerCaseTableNames === 0 ? a === b : a.toLowerCase() === b.toLowerCase()
  must(names.every(n => engines.filter(x => eq(x.name, n) && x.engine === 'InnoDB').length === 1),
    'DARK_SHUN_SHAPE_ENGINE_UNVERIFIED')
}

function shunSchemaKey(table, name) {
  return table + '\u0000' + name
}
async function readShunSchemaRows(db, tableNames) {
  const actual = { tables: [], columns: [], indexes: [], foreignKeys: [], checks: [] }
  if (!tableNames.length) return actual
  const inTables = tableNames.map(() => 'LOWER(?)').join(', ')
  const tables = await db.$queryRawUnsafe(
    `SELECT TABLE_NAME AS name, TABLE_TYPE AS type FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN (${inTables})`,
    ...tableNames,
  )
  actual.tables = tables.map(row => ({ name: String(row.name), type: String(row.type).toUpperCase() }))

  const columns = await db.$queryRawUnsafe(
    `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS name, DATA_TYPE AS dataType, COLUMN_TYPE AS columnType, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS defaultValue FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN (${inTables})`,
    ...tableNames,
  )
  actual.columns = columns.map(row => ({
    table: String(row.tableName), name: String(row.name), dataType: String(row.dataType),
    columnType: String(row.columnType), nullable: String(row.nullable).toUpperCase(),
    defaultValue: row.defaultValue === null ? null : String(row.defaultValue),
  }))

  const stats = await db.$queryRawUnsafe(
    `SELECT TABLE_NAME AS tableName, INDEX_NAME AS name, NON_UNIQUE AS nonUnique, SEQ_IN_INDEX AS sequence, COLUMN_NAME AS columnName FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN (${inTables}) ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
    ...tableNames,
  )
  const indexGroups = new Map()
  for (const row of stats) {
    const key = shunSchemaKey(String(row.tableName), String(row.name))
    const list = indexGroups.get(key) ?? []
    list.push(row)
    indexGroups.set(key, list)
  }
  actual.indexes = [...indexGroups].map(([key, rows]) => {
    const [table, name] = key.split('\u0000')
    rows.sort((a, b) => Number(a.sequence) - Number(b.sequence))
    return { table, name, unique: Number(rows[0]?.nonUnique) === 0, columns: rows.map(row => row.columnName === null ? null : String(row.columnName)) }
  })

  const fkRows = await db.$queryRawUnsafe(
    `SELECT TABLE_NAME AS tableName, CONSTRAINT_NAME AS name, COLUMN_NAME AS columnName, ORDINAL_POSITION AS sequence, REFERENCED_TABLE_NAME AS referencedTable, REFERENCED_COLUMN_NAME AS referencedColumn FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN (${inTables}) AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`,
    ...tableNames,
  )
  const rules = await db.$queryRawUnsafe(
    `SELECT TABLE_NAME AS tableName, CONSTRAINT_NAME AS name, DELETE_RULE AS onDelete, UPDATE_RULE AS onUpdate FROM INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND LOWER(TABLE_NAME) IN (${inTables})`,
    ...tableNames,
  )
  const ruleMap = new Map(rules.map(row => [shunSchemaKey(String(row.tableName), String(row.name)), row]))
  const fkGroups = new Map()
  for (const row of fkRows) {
    const key = shunSchemaKey(String(row.tableName), String(row.name))
    const list = fkGroups.get(key) ?? []
    list.push(row)
    fkGroups.set(key, list)
  }
  actual.foreignKeys = [...fkGroups].map(([key, rows]) => {
    const [table, name] = key.split('\u0000')
    rows.sort((a, b) => Number(a.sequence) - Number(b.sequence))
    const rule = ruleMap.get(key)
    return {
      table, name,
      columns: rows.map(row => String(row.columnName)),
      referencedTable: String(rows[0]?.referencedTable ?? ''),
      referencedColumns: rows.map(row => String(row.referencedColumn ?? '')),
      onDelete: String(rule?.onDelete ?? 'UNKNOWN').toUpperCase(),
      onUpdate: String(rule?.onUpdate ?? 'UNKNOWN').toUpperCase(),
    }
  })

  const checks = await db.$queryRawUnsafe(
    `SELECT tc.TABLE_NAME AS tableName, tc.CONSTRAINT_NAME AS name, cc.CHECK_CLAUSE AS expression FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc JOIN INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc ON cc.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME = tc.CONSTRAINT_NAME WHERE tc.CONSTRAINT_SCHEMA = DATABASE() AND LOWER(tc.TABLE_NAME) IN (${inTables}) AND tc.CONSTRAINT_TYPE = 'CHECK'`,
    ...tableNames,
  )
  actual.checks = checks.map(row => ({ table: String(row.tableName), name: String(row.name), expression: String(row.expression) }))
  return actual
}
