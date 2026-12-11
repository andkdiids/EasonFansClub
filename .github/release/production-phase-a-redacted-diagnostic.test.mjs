import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PHASE, classify, compareFiles, inspect, prepare } from './production-phase-a-redacted-diagnostic.mjs'

const BASE = '20261201000000_known_historical'
const raw = Buffer.from('SELECT 1;\n'), phase = Buffer.from('SET SESSION lock_wait_timeout = 5;\nALTER TABLE \x60User\x60 ADD COLUMN \x60shunEscrowHeadroom\x60 INT NOT NULL DEFAULT 0, ALGORITHM=INSTANT;\n')
const hash = (b, a = 'sha256') => createHash(a).update(b).digest('hex')
const blob = b => hash(Buffer.concat([Buffer.from('blob ' + b.length + '\0'), b]), 'sha1')
const row = (name = BASE, checksum = hash(raw), completed = 1n, rolledBack = 0n) =>
  ({ name, checksum, checksumBytes: Buffer.from(checksum).toString('hex').toUpperCase(), completed, rolledBack })
const files = () => new Map([[BASE, { candidate: raw, live: raw, oldId: blob(raw) }], [PHASE, { candidate: phase, live: null, oldId: null }]])
const column = { type: 'int', nullable: 'NO', initialValue: '0', extra: '' }

test('strict guard: absent, applied, unfinished, rolled back, duplicate, wrong type and untracked column', () => {
  assert.equal(classify(files(), [row()], []).guard, 'SOLE_PENDING')
  assert.equal(classify(files(), [row()], [column]).guard, 'COLUMN_UNVERIFIED')
  assert.equal(classify(files(), [row(), row(PHASE, hash(phase))], [column]).guard, 'ALREADY_APPLIED')
  for (const [done, rolled] of [[0n, 0n], [0n, 1n], [1n, 1n]]) {
    const r = classify(files(), [row(), row(PHASE, hash(phase), done, rolled)], [column])
    assert.equal(r.guard, 'LEDGER_UNVERIFIED')
    assert.equal(r.phase, 'UNVERIFIED')
  }
  assert.equal(classify(files(), [row(), row()], []).counts.DUPLICATE_SUCCESS, 1)
  assert.equal(classify(files(), [], []).guard, 'UNRELATED_MIGRATION_PENDING')
  assert.equal(classify(files(), [row(), row(PHASE, hash(phase))], [{ ...column, type: 'int unsigned' }]).shape, 'UNVERIFIED')
})
test('records LF/CRLF and exact inert pairing without accepting drift or leaking private fields', () => {
  const actual = files()
  actual.get(BASE).live = Buffer.from('SELECT 1;\r\n')
  const secret = 'arbitrary-control-secret'
  const unknown = '20990101000000_unknown_private_name'
  const r = classify(actual, [row(), row(BASE, hash(actual.get(BASE).live), 0n, 1n),
    row(unknown, secret), { ...row(BASE, secret, 0n, 0n), checksumBytes: 'BAD' }], [])
  assert.equal(r.counts.CANDIDATE_ROLLED_BACK_CRLF, 1)
  assert.equal(r.counts.LIVE_SUCCESS_LF, 1)
  assert.equal(r.counts.ROLLED_BACK_PAIRED_EXACT_SUCCESS, 1)
  assert.equal(r.counts.LIVE_FILE_DIFFERS_FROM_REVIEWED_GIT, 1)
  assert.equal(r.counts.UNKNOWN_LEDGER_NAME, 1)
  assert.equal(r.counts.DRIVER_BYTES_UNVERIFIED, 1)
  assert.equal(r.guard, 'LEDGER_UNVERIFIED')
  for (const v of [secret, hash(raw), 'SELECT 1', unknown, 'BAD']) assert.ok(!JSON.stringify(r).includes(v))
})
test('real synthetic Git ↔ checkout ↔ package is exact; live bytes independently compared', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'ecfc-phase-a-synthetic-'))
  try {
    const source = path.join(root, 'git'), pkg = path.join(root, 'package'), release = path.join(root, 'release')
    for (const dir of [source, pkg, release]) mkdirSync(dir)
    const git = (...args) => execFileSync('git', args, { cwd: source, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
    const migration = (target, name, data) => {
      const dir = path.join(target, 'prisma/migrations', name)
      mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, 'migration.sql'), data)
    }
    git('init'); git('config', 'core.autocrlf', 'false')
    git('config', 'user.name', 'Synthetic'); git('config', 'user.email', 'invalid@example.invalid')
    migration(source, BASE, raw); git('add', '.'); git('commit', '-m', 'old')
    const old = git('rev-parse', 'HEAD')
    migration(source, PHASE, phase); git('add', '.'); git('commit', '-m', 'phase')
    const candidate = git('rev-parse', 'HEAD')
    prepare(source, pkg, candidate, old)
    migration(release, BASE, Buffer.from('SELECT 1;\r\n'))
    const compared = compareFiles(release, pkg, candidate, old)
    assert.equal(classify(compared.files, [row()], [], compared.extraLive).counts.LIVE_FILE_DIFFERS_FROM_REVIEWED_GIT, 1)
    assert.throws(() => compareFiles(release, pkg, old, candidate), /PACKAGE_UNVERIFIED/)
    writeFileSync(path.join(pkg, 'candidate', BASE, 'migration.sql'), 'tampered')
    assert.throws(() => compareFiles(release, pkg, candidate, old), /PACKAGE_UNVERIFIED/)
    const second = path.join(root, 'second'); mkdirSync(second)
    migration(source, BASE, Buffer.from('SELECT 1;\r\n'))
    assert.throws(() => prepare(source, second, candidate, old), /CHECKOUT_UNVERIFIED/)
  } finally { rmSync(root, { recursive: true, force: true }) }
})
test('Prisma client reads only fixed, noninterpolated metadata; wrong DB or writer fails closed', async () => {
  const answers = [[{ selectedDatabase: 'synthetic', version: '8.0.46', readOnly: 0n, superReadOnly: 0n, mode: 1n }],
    [{ name: 'synthetic' }], [{ engine: 'InnoDB' }], [row()], []]
  const queries = []
  const db = { $queryRaw(strings, ...args) {
    assert.equal(args.length, 0); queries.push(strings[0]); return answers.shift()
  } }
  assert.equal((await inspect(db, { databaseName: 'synthetic' })).rows.length, 1)
  assert.equal(queries.length, 5)
  assert.ok(queries.every(q => /^SELECT /.test(q) && !/\b(logs|started_at|FROM\s+User)\b/i.test(q)))
  assert.match(queries[3], /HEX\(CAST\(checksum AS BINARY\)\)/)
  assert.match(queries[3], /FROM _prisma_migrations LIMIT 1501/)
  await assert.rejects(inspect({ $queryRaw: () => [{ version: '5.7.44' }] }, { databaseName: 'synthetic' }), /DB_CONTEXT_UNVERIFIED/)
})
test('dispatch has only bounded fixed redacted reader behind shared lock and exact main pin', () => {
  const yml = readFileSync(new URL('../workflows/production-shun-phase-a-redacted-diagnostic.yml', import.meta.url), 'utf8')
  assert.match(yml, /environment: Production/)
  assert.equal([...yml.matchAll(/- name: Remove confined temporary production directory/g)].length, 1)
  assert.match(yml, /candidate_sha:\n[\s\S]+expected_production_sha:[\s\S]+required: true/)
  assert.match(yml, /StrictHostKeyChecking=yes/)
  assert.match(yml, /flock -s -n 9[\s\S]+ls-remote --exit-code origin refs\/heads\/main[\s\S]+timeout --kill-after=3s 45s node .* collect/)
  assert.doesNotMatch(yml, /LEDGER_CHECKSUMS|migrate deploy|^  push:/m)
})

test('actual workflow blocks and remote Bash heredocs parse; output only controlled envelopes', () => {
  const yml = readFileSync(new URL('../workflows/production-shun-phase-a-redacted-diagnostic.yml', import.meta.url), 'utf8')
  const bash = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash'
  const lines = yml.split(/\r?\n/)
  assert.ok(lines.every(line => !line || !line.trim() || /^\s|^[A-Za-z]+:/.test(line)), 'stray YAML top-level line')
  const scripts = []
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)run: \|$/.exec(lines[i])
    if (!m) continue
    const block = []
    const indent = m[1].length + 2
    for (++i; i < lines.length && (!lines[i].trim() || lines[i].startsWith(' '.repeat(indent))); i++) {
      block.push(lines[i].slice(indent))
    }
    i--
    scripts.push(block.join('\n'))
  }
  assert.equal(scripts.length, 9)
  let remoteBlock
  let checkedHeredocs = 0
  function parses(script) {
    execFileSync(bash, ['-n'], { input: script + '\n', stdio: ['pipe', 'pipe', 'pipe'] })
  }
  for (const script of scripts) {
    parses(script)
    const innerLines = script.split('\n')
    for (let i = 0; i < innerLines.length; i++) {
      const declaration = /<<'(REMOTE|REMOTE_CLEANUP)'\s*$/.exec(innerLines[i])
      if (!declaration) continue
      const end = innerLines.indexOf(declaration[1], i + 1)
      assert.ok(end > i, 'missing remote heredoc terminator')
      const remote = innerLines.slice(i + 1, end).join('\n')
      parses(remote)
      if (declaration[1] === 'REMOTE') remoteBlock = remote
      checkedHeredocs++
    }
  }
  assert.equal(checkedHeredocs, 2)
  assert.ok(remoteBlock)
  const envelope = remoteBlock.slice(remoteBlock.indexOf('report="$('))
  assert.match(envelope, /PHASE_A_REDACTED_DIAGNOSTIC_FAILED=\[A-Z_\]\+/)
  assert.match(envelope, /"\$\{#report\}" -le 50000/)
  assert.match(envelope, /\|\s*wc -l/)
  assert.match(envelope, /\|\s*tr -d '\\r'/)
  assert.equal(envelope.split('\n').at(-1), 'printf \'%s\\n\' "$report"')
})

test('diagnostic transport keeps legacy RC artifact untouched and unshipped', () => {
  const yml = readFileSync(new URL('../workflows/production-shun-phase-a-redacted-diagnostic.yml', import.meta.url), 'utf8')
  assert.equal([...yml.matchAll(/production-migration-ledger-diagnostic-v2\.mjs/g)].length, 1)
  assert.match(yml, /production-migration-ledger-diagnostic-v2\.mjs" validate-host/)
})
