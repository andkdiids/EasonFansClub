import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const APP_ROOT = '/home/apps/easonfansclub'
const SHA = /^[a-f0-9]{40}$/
function databaseIdentityMatches(configured, observed, schemaPresent, mode) {
  return schemaPresent && typeof configured === 'string' && configured.length > 0 && typeof observed === 'string' &&
    (mode === 0 ? configured === observed : /^[\x00-\x7f]+$/.test(configured) &&
      /^[\x00-\x7f]+$/.test(observed) && configured.toLowerCase() === observed.toLowerCase())
}
function readReleaseEnvironment(release) {
  const shared = path.join(APP_ROOT, 'shared', '.env')
  const target = fs.realpathSync(shared)
  must(fs.realpathSync(path.join(release, '.env')) === target, 'DB_CONTEXT_UNVERIFIED')
  const requireFromRelease = createRequire(path.join(release, 'package.json'))
  const dotenv = requireFromRelease('dotenv')
  const databaseUrl = dotenv.parse(bytes(target, 1024 * 1024)).DATABASE_URL
  must(typeof databaseUrl === 'string' && databaseUrl.length > 0, 'DB_CONTEXT_UNVERIFIED')
  const url = new URL(databaseUrl)
  must(url.protocol === 'mysql:' && url.hostname && url.pathname.length > 1, 'DB_CONTEXT_UNVERIFIED')
  const databaseName = decodeURIComponent(url.pathname.slice(1))
  must(databaseName.length > 0 && !/[\0/\\]/.test(databaseName), 'DB_CONTEXT_UNVERIFIED')
  return { databaseUrl, target: { databaseName } }
}

const NAME = /^\d{14}_[a-z0-9_]+$/
export const PHASE = '20261210184000_add_shun_escrow_headroom_column'
const HEX = /^[a-f0-9]{64}$/
const MAX = 1500
const MAX_SQL = 2 * 1024 * 1024
const ROOT = 'prisma/migrations'
const SQL = 'SET SESSION lock_wait_timeout = 5;\nALTER TABLE \x60User\x60 ADD COLUMN \x60shunEscrowHeadroom\x60 INT NOT NULL DEFAULT 0, ALGORITHM=INSTANT;\n'

function must(ok, reason) { if (!ok) throw new Error(reason) }
function bytes(file, max = MAX_SQL) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false })
  must(stat?.isFile() && stat.size <= max, 'FILE_UNVERIFIED')
  return fs.readFileSync(file)
}
function directory(file) { must(fs.lstatSync(file, { throwIfNoEntry: false })?.isDirectory(), 'FILE_UNVERIFIED') }
function git(cwd, args) { return execFileSync('git', args, { cwd, maxBuffer: 16 * MAX_SQL, stdio: ['ignore', 'pipe', 'pipe'] }) }
function blobId(b) { return createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex') }
function migrationNames(root) {
  directory(root)
  const entries = fs.readdirSync(root, { withFileTypes: true })
  must(entries.length <= MAX && entries.every(e => e.isDirectory() ? NAME.test(e.name) :
    e.isFile() && ['README.md', 'migration_lock.toml'].includes(e.name)), 'TREE_UNVERIFIED')
  return entries.filter(e => e.isDirectory()).map(e => e.name).sort()
}
function migration(root, name) {
  must(NAME.test(name), 'TREE_UNVERIFIED')
  const dir = path.join(root, name)
  directory(dir)
  must(fs.readdirSync(dir).length === 1, 'TREE_UNVERIFIED')
  const b = bytes(path.join(dir, 'migration.sql'))
  must(Buffer.from(b.toString('utf8')).equals(b), 'FILE_UNVERIFIED')
  return b
}
function gitMigrations(cwd, sha) {
  must(SHA.test(sha), 'GIT_UNVERIFIED')
  const output = git(cwd, ['ls-tree', '-rz', sha, '--', ROOT]).toString('utf8')
  const records = new Map()
  for (const row of output.split('\0').filter(Boolean)) {
    if (/^100644 blob [a-f0-9]{40}\tprisma\/migrations\/(?:README\.md|migration_lock\.toml)$/.test(row)) continue
    const m = /^100644 blob ([a-f0-9]{40})\tprisma\/migrations\/(\d{14}_[a-z0-9_]+)\/migration\.sql$/.exec(row)
    must(m && !records.has(m[2]), 'GIT_UNVERIFIED')
    records.set(m[2], m[1])
  }
  must(records.size > 0 && records.size < MAX, 'GIT_UNVERIFIED')
  return records
}
export function prepare(cwd, out, candidate, old) {
  must(SHA.test(old) && SHA.test(candidate) && candidate !== old, 'GIT_UNVERIFIED')
  must(git(cwd, ['rev-parse', 'HEAD']).toString().trim() === candidate &&
    git(cwd, ['rev-parse', old]).toString().trim() === old, 'GIT_UNVERIFIED')
  const a = gitMigrations(cwd, candidate), b = gitMigrations(cwd, old)
  must(a.has(PHASE) && !b.has(PHASE) && a.size === b.size + 1 &&
    [...b.keys()].every(n => a.has(n)), 'GIT_UNVERIFIED')
  const root = path.join(cwd, ROOT)
  must(migrationNames(root).join() === [...a.keys()].sort().join(), 'GIT_UNVERIFIED')
  // Package exact checkout bytes only after independently comparing with the immutable Git blob ID.
  fs.mkdirSync(path.join(out, 'candidate'), { mode: 0o700 })
  for (const [n, id] of a) {
    const data = migration(root, n)
    must(blobId(data) === id, 'CHECKOUT_UNVERIFIED')
    const dest = path.join(out, 'candidate', n)
    fs.mkdirSync(dest, { mode: 0o700 })
    fs.writeFileSync(path.join(dest, 'migration.sql'), data, { mode: 0o600, flag: 'wx' })
  }
  fs.writeFileSync(path.join(out, 'phase-manifest.json'), JSON.stringify({ candidate, old, blobs: [...a], oldBlobs: [...b] }), { mode: 0o600, flag: 'wx' })
}

function hashForms(b) {
  const raw = b.toString('utf8')
  return [raw, raw.replaceAll('\r\n', '\n'), raw.replaceAll('\n', '\r\n')].map(s => {
    const d = createHash('sha256').update(s).digest()
    return [d.toString('hex'), [...d].map(n => n.toString(16)).join('')]
  })
}
function match(forms, v) {
  if (HEX.test(v)) {
    const index = forms.findIndex(([hex]) => hex === v)
    return ['RAW','LF','CRLF'][index] ?? 'NO_MATCH'
  }
  return /^[a-f0-9]{32,63}$/.test(v) && forms.some(([, legacy]) => legacy === v)
    ? 'LEGACY_ONLY' : 'NO_MATCH'
}
function attestRelease(root, old) {
  const releases = path.join(root, 'releases')
  directory(releases)
  const release = fs.realpathSync(path.join(root, 'current'))
  must(path.dirname(release) === releases, 'LIVE_RELEASE_UNVERIFIED')
  must(bytes(path.join(release, '.deployed-sha'), 256).toString().trim() === old, 'LIVE_RELEASE_UNVERIFIED')
  return release
}
export function compareFiles(release, pkg, candidate, old) {
  const spec = JSON.parse(bytes(path.join(pkg, 'phase-manifest.json')).toString())
  const a = new Map(spec.blobs), b = new Map(spec.oldBlobs)
  must(candidate === spec.candidate && old === spec.old && a.size <= MAX &&
    a.size === spec.blobs.length && b.size === spec.oldBlobs.length &&
    a.has(PHASE) && !b.has(PHASE) && a.size === b.size + 1 &&
    [...b.keys()].every(n => a.has(n)) &&
    [...a, ...b].every(([n, id]) => NAME.test(n) && SHA.test(id)), 'PACKAGE_UNVERIFIED')
  const archived = path.join(pkg, 'candidate')
  must(migrationNames(archived).join() === [...a.keys()].sort().join(), 'PACKAGE_UNVERIFIED')
  directory(path.join(release, 'prisma'))
  const live = path.join(release, ROOT)
  const liveNames = new Set(migrationNames(live))
  const files = new Map()
  for (const [n, id] of a) {
    const cand = migration(archived, n)
    must(blobId(cand) === id, 'PACKAGE_UNVERIFIED')
    if (n === PHASE) must(cand.equals(Buffer.from(SQL)), 'PACKAGE_UNVERIFIED')
    const prod = liveNames.has(n) ? migration(live, n) : null
    files.set(n, { candidate: cand, live: prod, oldId: b.get(n) ?? null })
    liveNames.delete(n)
  }
  return { files, extraLive: liveNames.size }
}
export function classify(files, rows, columns, extraLive = 0) {
  must(Array.isArray(rows) && rows.length <= MAX && Array.isArray(columns), 'LEDGER_UNVERIFIED')
  const output = { counts: {}, names: {} }
  const note = (bucket, name) => {
    output.counts[bucket] = (output.counts[bucket] ?? 0) + 1
    if (files.has(name)) {
      const list = output.names[bucket] ??= []
      if (!list.includes(name)) list.push(name)
    }
  }
  if (extraLive) output.counts.EXTRA_LIVE_FILE = extraLive
  const f = new Map()
  for (const [n, { candidate, live, oldId }] of files) {
    must(NAME.test(n), 'TREE_UNVERIFIED')
    if (oldId && blobId(candidate) !== oldId) note('PROTECTED_GIT_HISTORY_DIFFERS', n)
    if (oldId && !live) note('LIVE_FILE_MISSING', n)
    if (live && oldId && blobId(live) !== oldId) note('LIVE_FILE_DIFFERS_FROM_REVIEWED_GIT', n)
    if (live && !candidate.equals(live)) note('LIVE_FILE_DIFFERS_FROM_CANDIDATE', n)
    if (live && n === PHASE) note('UNEXPECTED_PHASE_A_LIVE_FILE', n)
    f.set(n, { candidate: hashForms(candidate), live: live && hashForms(live) })
  }
  const done = new Map(), validCompleted = new Set(), rolled = []
  let unverified = false, phaseCount = 0, invalidPhase = false
  for (const r of rows) {
    if (!f.has(r.name)) { note('UNKNOWN_LEDGER_NAME'); unverified = true; continue }
    const n = r.name
    if (n === PHASE) phaseCount++
    const completed = Number(r.completed), rolledBack = Number(r.rolledBack)
    must((r.completed === 0n || r.completed === 1n || r.completed === 0 || r.completed === 1 || typeof r.completed === 'boolean') &&
      (r.rolledBack === 0n || r.rolledBack === 1n || r.rolledBack === 0 || r.rolledBack === 1 || typeof r.rolledBack === 'boolean'), 'LEDGER_UNVERIFIED')
    const isDone = completed === 1 && rolledBack === 0
    const isRolled = completed === 0 && rolledBack === 1
    if (isDone) {
      done.set(n, (done.get(n) ?? 0) + 1)
      if (done.get(n) > 1) { note('DUPLICATE_SUCCESS', n); unverified = true }
    } else if (isRolled) rolled.push(n)
    else { note(completed ? 'CONTRADICTORY' : 'UNFINISHED', n); unverified = true }
    if (n === PHASE && !isDone) { note('PHASE_A_NON_SUCCESS', n); invalidPhase = true; unverified = true }
    const typed = typeof r.checksum === 'string' && typeof r.checksumBytes === 'string' &&
      /^[0-9A-F]{0,128}$/.test(r.checksumBytes) && Buffer.from(r.checksum, 'utf8').toString('hex').toUpperCase() === r.checksumBytes
    if (!typed) { note('DRIVER_BYTES_UNVERIFIED', n); unverified = true; continue }
    const { candidate, live } = f.get(n)
    const cand = match(candidate, r.checksum)
    const state = isDone ? 'SUCCESS' : isRolled ? 'ROLLED_BACK' : 'OTHER'
    note('CANDIDATE_' + state + '_' + cand, n)
    if (live) note('LIVE_' + state + '_' + match(live, r.checksum), n)
    if (cand === 'RAW' && isDone) validCompleted.add(n)
    if (cand !== 'RAW') unverified = true
  }
  for (const n of rolled) {
    note(n !== PHASE && done.get(n) === 1 && validCompleted.has(n) ? 'ROLLED_BACK_PAIRED_EXACT_SUCCESS' : 'ROLLED_BACK_NO_EXACT_SUCCESS_PAIR', n)
  }
  const pending = [...files.keys()].filter(n => n !== PHASE && !done.has(n))
  for (const n of pending) note('HISTORICAL_MISSING_SUCCESS', n)
  const c = columns[0]
  const shape = columns.length === 0 ? 'ABSENT' : columns.length === 1 && c.type === 'int' &&
    c.nullable === 'NO' && String(c.initialValue) === '0' && c.extra === '' ? 'EXACT' : 'UNVERIFIED'
  const phase = phaseCount === 0 ? 'ABSENT' : invalidPhase || phaseCount !== 1 ||
    !validCompleted.has(PHASE) ? 'UNVERIFIED' : 'EXACT_SUCCESS'
  const guard = unverified ? 'LEDGER_UNVERIFIED' : pending.length ? 'UNRELATED_MIGRATION_PENDING' :
    phase === 'ABSENT' && shape === 'ABSENT' ? 'SOLE_PENDING' :
    phase === 'EXACT_SUCCESS' && shape === 'EXACT' ? 'ALREADY_APPLIED' : 'COLUMN_UNVERIFIED'
  for (const names of Object.values(output.names)) names.sort()
  // Names for successful common cases aren't required to interpret counts.
  for (const bucket of ['CANDIDATE_SUCCESS_RAW','LIVE_SUCCESS_RAW']) delete output.names[bucket]
  return { guard, phase, shape, ...output }
}

export async function inspect(db, target) {
  const [writer] = await db.$queryRaw`SELECT DATABASE() AS selectedDatabase, VERSION() AS version,
    @@GLOBAL.read_only AS readOnly, @@GLOBAL.super_read_only AS superReadOnly, @@lower_case_table_names AS mode`
  const schemas = await db.$queryRaw`SELECT SCHEMA_NAME AS name FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = DATABASE()`
  const version = /^8\.(0|4)\.(\d+)(?:$|[-.])/.exec(writer?.version ?? '')
  must(version && (version[1] !== '0' || Number(version[2]) >= 29) &&
    Number(writer.readOnly) === 0 && Number(writer.superReadOnly) === 0 && [0, 1, 2].includes(Number(writer.mode)) &&
    databaseIdentityMatches(target.databaseName, writer.selectedDatabase,
      schemas.length === 1 && schemas[0].name === writer.selectedDatabase, Number(writer.mode)), 'DB_CONTEXT_UNVERIFIED')
  const users = await db.$queryRaw`SELECT ENGINE AS engine FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()
    AND BINARY (CASE WHEN @@lower_case_table_names = 0 THEN TABLE_NAME ELSE LOWER(TABLE_NAME) END)
      = BINARY (CASE WHEN @@lower_case_table_names = 0 THEN 'User' ELSE 'user' END)`
  must(users.length === 1 && users[0].engine === 'InnoDB', 'DB_CONTEXT_UNVERIFIED')
  const rows = await db.$queryRaw`SELECT migration_name AS name, checksum,
    HEX(CAST(checksum AS BINARY)) AS checksumBytes, finished_at IS NOT NULL AS completed, rolled_back_at IS NOT NULL AS rolledBack
    FROM _prisma_migrations LIMIT 1501`
  const columns = await db.$queryRaw`SELECT COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS initialValue, EXTRA AS extra
    FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()
    AND BINARY (CASE WHEN @@lower_case_table_names = 0 THEN TABLE_NAME ELSE LOWER(TABLE_NAME) END)
      = BINARY (CASE WHEN @@lower_case_table_names = 0 THEN 'User' ELSE 'user' END)
    AND COLUMN_NAME = 'shunEscrowHeadroom'`
  return { rows, columns }
}

function snapshotProcesses(root, release, old) {
  const rows = JSON.parse(execFileSync('pm2', ['jlist'], { timeout: 8000, maxBuffer: 8 * MAX_SQL,
    stdio: ['ignore', 'pipe', 'pipe'] }).toString())
  return ['easonfansclub', 'instagram-sync-worker'].map(name => {
    const matches = rows.filter(row => row.name === name)
    const app = matches[0], pid = app?.pid
    must(matches.length === 1 && Number.isSafeInteger(pid) && pid > 0 &&
      app.pm2_env?.status === 'online' && app.pm2_env.pm_cwd === path.join(root, 'current') &&
      app.pm2_env.DEPLOY_SHA === old && fs.readlinkSync('/proc/' + pid + '/cwd') === release, 'LIVE_RELEASE_UNVERIFIED')
    const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8')
    const started = stat.slice(stat.lastIndexOf(') ') + 2).split(' ')[19]
    must(/^\d+$/.test(started), 'LIVE_RELEASE_UNVERIFIED')
    return pid + ':' + started
  }).join(',')
}
async function collect(pkg, root, candidate, old) {
  must(root === APP_ROOT && SHA.test(candidate) && SHA.test(old) && candidate !== old, 'LIVE_RELEASE_UNVERIFIED')
  const release = attestRelease(root, old)
  const identity = snapshotProcesses(root, release, old)
  const { files, extraLive } = compareFiles(release, pkg, candidate, old)
  const { databaseUrl, target } = readReleaseEnvironment(release)
  process.env.DATABASE_URL = databaseUrl
  const requireFromRelease = createRequire(path.join(release, 'package.json'))
  const { PrismaClient } = requireFromRelease('@prisma/client')
  const db = new PrismaClient({ log: [] })
  let report
  try {
    const { rows, columns } = await inspect(db, target)
    report = classify(files, rows, columns, extraLive)
  } finally { await db.$disconnect() }
  must(attestRelease(root, old) === release &&
    snapshotProcesses(root, release, old) === identity, 'LIVE_RELEASE_UNVERIFIED')
  console.log('PHASE_A_REDACTED_DIAGNOSTIC=' + JSON.stringify(report))
}
const ERRORS = new Set(['FILE_UNVERIFIED','TREE_UNVERIFIED','GIT_UNVERIFIED','CHECKOUT_UNVERIFIED','PACKAGE_UNVERIFIED',
  'LEDGER_UNVERIFIED','DB_CONTEXT_UNVERIFIED','LIVE_RELEASE_UNVERIFIED','MODE_UNVERIFIED'])
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, ...args] = process.argv.slice(2)
  Promise.resolve().then(async () => {
    if (mode === 'prepare' && args.length === 4) { prepare(...args); console.log('PHASE_A_GIT_CHECKOUT=VERIFIED') }
    else if (mode === 'collect' && args.length === 4) await collect(...args)
    else throw new Error('MODE_UNVERIFIED')
  }).catch(error => {
    console.log('PHASE_A_REDACTED_DIAGNOSTIC_FAILED=' + (ERRORS.has(error?.message) ? error.message : 'CONTROLLED_FAILURE'))
    process.exitCode = 1
  })
}
