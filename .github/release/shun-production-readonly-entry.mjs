// The workflow appends this entry to the unmodified, reviewed ledger reader
// and the already tested schema inspector. No release or data changes.
import { spawnSync as shunSpawnSync } from 'node:child_process'


const shunLegacyColumnScopes = new Set(['user', 'checkin', 'notification'])

function shunKnownColumnLabels(schemaText) {
  const labels = new Map()
  for (const model of schemaText.matchAll(/^model (User|CheckIn|Notification) \{([\s\S]*?)^\}/gm)) {
    const fields = new Map()
    for (const line of model[2].split('\n')) {
      const f = /^\s*(\w+)\s+(?:String|Boolean|Int|BigInt|Float|Decimal|DateTime|Json|Bytes|[A-Z]\w+)(?:[?\s]|$)/.exec(line)
      if (!f || !/^[A-Za-z_]\w{0,63}$/.test(f[1])) continue
      const name = /@map\("([A-Za-z_]\w{0,63})"\)/.exec(line)?.[1] ?? f[1]
      fields.set(name.toLowerCase(), name)
    }
    labels.set(model[1].toLowerCase(), fields)
  }
  return labels
}

function shunSummarizeColumnActions(table, change, labels) {
  const key = table.toLowerCase()
  if (!shunLegacyColumnScopes.has(key)) return []
  const fields = labels.get(key)
  // Tokenize quotes and punctuation first; commas in SQL defaults or types are not clause boundaries.
  const clauses = []
  let offset = 0, depth = 0, quote = ''
  const backtick = String.fromCharCode(96)
  for (let i = 0; i < change.length; i++) {
    const c = change[i]
    if (quote) {
      if (c === '\\' && quote !== backtick) i++
      else if (c === quote && change[i + 1] === quote) i++
      else if (c === quote) quote = ''
    } else if (c === "'" || c === '"' || c === backtick) quote = c
    else if (c === '(') depth++
    else if (c === ')') { if (--depth < 0) return [[key, 'UNKNOWN', 'na']] }
    else if (c === ',' && depth === 0) { clauses.push(change.slice(offset, i)); offset = i + 1 }
  }
  if (quote || depth !== 0 || clauses.length > 24) return [[key, 'UNKNOWN', 'na']]
  clauses.push(change.slice(offset))
  const action = new RegExp('^(ADD|DROP|MODIFY|ALTER|RENAME|CHANGE)(?:\\s+COLUMN)?\\s+' + backtick + '([A-Za-z_]\\w{0,63})' + backtick, 'i')
  return clauses.map(part => {
    const source = part.trim()
    const m = action.exec(source)
    if (!m) return [key, 'UNKNOWN', 'na']
    const op = m[1].toUpperCase()
    if (op === 'RENAME' || op === 'CHANGE') return [key, 'UNKNOWN', 'na']
    return [key, op, fields?.get(m[2].toLowerCase()) ?? 'unrecognized']
  })
}

function emitShunLegacyDiff(release, env) {
  const pkg = createRequire(path.join(release, 'package.json'))
  const prismaCli = pkg.resolve('prisma/build/index.js')
  const schema = path.join(release, 'prisma', 'schema.prisma')
  const diff = shunSpawnSync(process.execPath,
    [prismaCli, 'migrate', 'diff', '--from-schema-datasource', schema, '--to-schema-datamodel', schema, '--script', '--exit-code'],
    { cwd: release, encoding: 'utf8', timeout: 65000, maxBuffer: 512000, env: { ...process.env, DATABASE_URL: env } })
  requireThat(!diff.error && (diff.status === 0 || diff.status === 2), 'SHUN_PRODUCTION_DIFF_UNVERIFIED')
  const clean = stripComments(diff.stdout ?? '').trim()
  if (diff.status === 0) {
    requireThat(clean.length === 0, 'SHUN_PRODUCTION_DIFF_UNVERIFIED')
    console.log('SHUN_LEGACY_DIFF_COUNT=0')
    return
  }
  const ops = splitSqlStatements(clean)
  requireThat(ops.length > 0 && ops.length <= 160, 'SHUN_PRODUCTION_DIFF_UNVERIFIED')
  const quote = String.fromCharCode(96)
  const identifier = quote + '([A-Za-z_][A-Za-z0-9_]{0,63})' + quote
  const table = new RegExp('^(ALTER|CREATE|DROP) TABLE ' + identifier + '([\\s\\S]*)$', 'i')
  const index = new RegExp('^(CREATE (?:UNIQUE )?|DROP )INDEX ' + identifier + ' ON ' + identifier, 'i')
  const foreign = new RegExp('^(?:DROP FOREIGN KEY|ADD CONSTRAINT) ' + identifier + '(?: FOREIGN KEY.*)?$', 'i')
  const rows = []
  const columns = []
  const columnLabels = shunKnownColumnLabels(fs.readFileSync(schema, 'utf8'))
  for (const statement of ops) {
    const t = table.exec(statement.trim())
    const k = index.exec(statement.trim())
    if (t) {
      const change = t[3].trim()
      const fk = foreign.exec(change)
      rows.push([t[1].toUpperCase(), t[2], fk ? fk[1] : 'na'])
      if (t[1].toUpperCase() === 'ALTER' && !fk) columns.push(...shunSummarizeColumnActions(t[2], change, columnLabels))
    } else if (k) {
      rows.push([k[1].trim().replace(/ /g, '_').toUpperCase(), k[3], k[2]])
    } else {
      rows.push(['UNKNOWN','na','na'])
    }
  }
  console.log('SHUN_LEGACY_DIFF_SHA256=' + createHash('sha256').update(clean).digest('hex'))
  console.log('SHUN_LEGACY_DIFF_REVIEW_SHA512=' + createHash('sha512').update('ecfc-shun-legacy-review-v1\0').update(clean).digest('hex'))
  console.log('SHUN_LEGACY_DIFF_COUNT=' + rows.length)
  for (const row of rows) console.log('SHUN_LEGACY_DIFF_OBJECT=' + row.join(':'))
  for (const row of columns) console.log('SHUN_LEGACY_DIFF_COLUMN=' + row.join(':'))
}

function shunNotificationColumnChecks(rows) {
  const by = new Map(rows.map(row => [row.column_name, row]))
  const type = by.get('type'), title = by.get('title'), link = by.get('link'), time = by.get('updatedAt')
  const text = row => Boolean(row && ['varchar', 'tinytext', 'text', 'mediumtext', 'longtext'].includes(row.data_type) &&
    Number(row.char_len) >= 191 && ['utf8mb4', 'utf8mb3', 'utf8'].includes(row.charset) && !/GENERATED/i.test(row.extra ?? ''))
  return {
    type: Boolean(type?.data_type === 'enum' && /(?:\(|,)'SYSTEM'(?:,|\))/.test(type.column_type) &&
      type.nullable === 'NO' && !/GENERATED/i.test(type.extra ?? '')),
    title: text(title) && title.nullable === 'NO',
    link: text(link) && link.nullable === 'YES',
    updatedAt: Boolean(time?.data_type === 'datetime' && time.nullable === 'NO' && !/\b(?:VIRTUAL|STORED) GENERATED\b/i.test(time.extra ?? '')),
  }
}

async function verifyShunNotificationColumns(db, lowerCaseTableNames) {
  const matchTable = Number(lowerCaseTableNames) === 0 ? 'BINARY TABLE_NAME = BINARY ?' : 'LOWER(TABLE_NAME) = LOWER(?)'
  const rows = await db.$queryRawUnsafe(
    "SELECT COLUMN_NAME AS column_name, DATA_TYPE AS data_type, COLUMN_TYPE AS column_type, IS_NULLABLE AS nullable, CHARACTER_MAXIMUM_LENGTH AS char_len, CHARACTER_SET_NAME AS charset, EXTRA AS extra FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND " + matchTable + " AND BINARY COLUMN_NAME IN ('type','title','link','updatedAt')",
    'Notification'
  )
  const checks = shunNotificationColumnChecks(rows)
  for (const [name, verified] of Object.entries(checks)) {
    console.log('SHUN_NOTIFICATION_COLUMN=' + name + ':' + (verified ? 'VERIFIED' : 'UNVERIFIED'))
  }
  requireThat(rows.length === 4 && Object.values(checks).every(Boolean), 'SHUN_NOTIFICATION_METADATA_UNVERIFIED')
}

async function runShunProductionReadonly() {
  const listingReview = process.argv[2] === 'legacy-diff-listing'
  const expectedLive = listingReview ? 'c5f96216fe5cb5144ec3be27a8d00fdf22155890' : 'bbcd86d0a3f4ebe9f1ce89cb0b98275857b93bca'
  if (process.platform !== 'linux' || fs.realpathSync(APP_ROOT) !== APP_ROOT || process.cwd() !== APP_ROOT) throw new DiagnosticFailure('SHUN_PRODUCTION_PATH_UNVERIFIED')
  const releases = path.join(APP_ROOT, 'releases')
  const current = path.join(APP_ROOT, 'current')
  requireThat(fs.lstatSync(current).isSymbolicLink() && fs.realpathSync(releases) === releases, 'SHUN_PRODUCTION_PATH_UNVERIFIED')
  const release = fs.realpathSync(current)
  requireThat(path.dirname(release) === releases, 'SHUN_PRODUCTION_PATH_UNVERIFIED')
  const sha = lstatRegular(path.join(release, '.deployed-sha'), 'SHUN_PRODUCTION_SHA_UNVERIFIED', 64)
  requireThat(sha.toString() === expectedLive + '\n', 'SHUN_PRODUCTION_SHA_UNVERIFIED')
  const migrationChecks = [
    ['20261210185000_add_shun_item_pack_purchase', '315c43c6f0f9b076e28350eca03c6bb9f9785923dbb5c6d7ea2ebdfc882c08d6'],
    ['20261210204000_add_shun_exclusive_challenge', 'b9df8b1845f65a7e7ad7bcf14f57c6ddf6b6ccf2637f2f5be6f837095d9c2830'],
  ]
  const sql = migrationChecks.map(([name, hash]) => {
    const migration = safeMigrationDirectory(release, name)
    requireThat(migration.sha256 === hash, 'SHUN_PRODUCTION_MIGRATIONS_UNVERIFIED')
    return migration.sql
  })
  const { databaseUrl, target } = readReleaseEnvironment(release)
  if (process.argv[2] === 'legacy-diff' || listingReview) {
    emitShunLegacyDiff(release, databaseUrl)
    requireThat(fs.realpathSync(current) === release, 'SHUN_PRODUCTION_SHA_UNVERIFIED')
    console.log('SHUN_PRODUCTION_CURRENT=' + expectedLive)
    return
  }
  requireThat(!process.argv[2] || ['transaction-shape', 'notification-shape'].includes(process.argv[2]), 'SHUN_PRODUCTION_MODE_INVALID')
  process.env.DATABASE_URL = databaseUrl
  const { PrismaClient } = createRequire(path.join(release, 'package.json'))('@prisma/client')
  const db = new PrismaClient({ log: [] })
  try {
    await db.$connect()
    const context = await readDatabaseContext(db, target, ['User', 'ShunItemPackPurchase', 'ShunExclusiveChallenge', 'ShunDefenseReceipt', 'ShunEscrowMovement'])
    requireThat(context.identityVerified && context.ledgerTableVisible, 'SHUN_PRODUCTION_DATABASE_UNVERIFIED')
    if (process.argv[2] === 'notification-shape') {
      await verifyShunNotificationColumns(db, context.lowerCaseTableNames)
      requireThat(fs.realpathSync(current) === release, 'SHUN_PRODUCTION_SHA_UNVERIFIED')
      console.log('SHUN_PRODUCTION_CURRENT=' + expectedLive)
      console.log('SHUN_NOTIFICATION_METADATA_READONLY=VERIFIED')
      return
    }
    for (const [name, hash] of migrationChecks) {
      const rows = await db.$queryRawUnsafe('SELECT checksum, finished_at, rolled_back_at FROM _prisma_migrations WHERE migration_name = ?', name)
      requireThat(rows.length === 1 && rows[0].checksum === hash && rows[0].finished_at != null && rows[0].rolled_back_at === null, 'SHUN_PRODUCTION_MIGRATIONS_UNVERIFIED')
    }
    await inspectReviewedShunMetadata(db, sql[0], sql[1], context.lowerCaseTableNames)
    requireThat(fs.realpathSync(current) === release, 'SHUN_PRODUCTION_SHA_UNVERIFIED')
    console.log('SHUN_PRODUCTION_CURRENT=' + expectedLive)
    console.log('SHUN_PACK_REVIEWED_SCHEMA_READONLY=VERIFIED')
  } finally {
    await db.$disconnect()
  }
}
runShunProductionReadonly().catch(error => {
  const code = error instanceof DiagnosticFailure || /^DARK_SHUN_SHAPE_[A-Z_]+$/.test(error?.message)
    ? error.message : 'UNVERIFIED'
  console.error('SHUN_PACK_REVIEWED_SCHEMA_READONLY_FAILED=' + code)
  if (code === 'DARK_SHUN_SHAPE_EXTRA_OBJECTS' && Array.isArray(error.shunExtraObjects)) {
    for (const object of error.shunExtraObjects) console.error('SHUN_PACK_REVIEWED_SCHEMA_EXTRA_OBJECT=' + object)
  }
  process.exitCode = 1
})
