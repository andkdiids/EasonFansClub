import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const require = createRequire(import.meta.url)
const bash = process.env.TEST_DEPLOY_BASH || 'bash'
const forward = path => path.replaceAll('\\', '/')
const keys = ['POST_REVIEW_AGGREGATE_RECORD_EVENTS', 'POST_REVIEW_AGGREGATE_ENABLED', 'POST_REVIEW_AGGREGATE_ARCHIVE_ENABLED']
const envFor = tuple => Object.fromEntries(keys.map((key, i) => [key, tuple[i] === '1' ? 'true' : 'false']))
const appsFor = (one = {}, two = {}) => [
  { name: 'easonfansclub', env: one }, { name: 'instagram-sync-worker', env: two },
]
const current = readFileSync('scripts/deploy-production-git.sh', 'utf8')
const workflow = readFileSync('.github/workflows/deploy.yml', 'utf8')
const rollback = readFileSync('scripts/rollback-production-git.sh', 'utf8')

test('resumed aggregate candidate matches both real writers; archive remains false', () => {
  const apps = require('../ecosystem.config.js').apps
  for (const name of ['easonfansclub', 'instagram-sync-worker']) {
    const app = apps.find(item => item.name === name)
    assert.ok(app)
    for (const [key, value] of Object.entries(envFor('110'))) assert.equal(app.env[key], value)
  }
})

test('exact reviewed first recording transition requires explicit same-live SHA and skip-db; no early aggregation', () => {
  const sha = 'a'.repeat(40)
  const other = 'b'.repeat(40)
  const commands = [
    'set -eu', 'source scripts/deploy-safety.sh',
    'sha="$1"; other="$2"',
    'deploy_post_review_record_transition_allowed 000 100 skip-db 1 "$sha" "$sha"',
    'if deploy_post_review_record_transition_allowed 000 100 full 1 "$sha" "$sha"; then exit 10; fi',
    'if deploy_post_review_record_transition_allowed 000 100 skip-db 0 "$sha" "$sha"; then exit 11; fi',
    'if deploy_post_review_record_transition_allowed 000 100 skip-db 1 "$sha" "$other"; then exit 12; fi',
    'if deploy_post_review_record_transition_allowed 000 110 skip-db 1 "$sha" "$sha"; then exit 13; fi',
    'if deploy_post_review_record_transition_allowed 100 101 skip-db 1 "$sha" "$sha"; then exit 14; fi',
    'if deploy_post_review_record_transition_allowed 100 100 skip-db 1 "$sha" "$sha"; then exit 15; fi',
    'deploy_post_review_record_transition_allowed 100 110 skip-db 0 "$sha" "$sha" 1',
    'if deploy_post_review_record_transition_allowed 000 110 skip-db 0 "$sha" "$sha" 1; then exit 16; fi',
    'if deploy_post_review_record_transition_allowed 100 110 full 0 "$sha" "$sha" 1; then exit 17; fi',
    'if deploy_post_review_record_transition_allowed 100 110 skip-db 0 "$sha" "$sha" 0; then exit 18; fi',
    'if deploy_post_review_record_transition_allowed 100 110 skip-db 0 "$sha" "$other" 1; then exit 19; fi',
    'if deploy_post_review_record_transition_allowed 100 110 skip-db 1 "$sha" "$sha" 1; then exit 20; fi',
    'if deploy_post_review_record_transition_allowed 000 100 skip-db 1 "$sha" "$sha" 1; then exit 21; fi',
    'if deploy_post_review_record_transition_allowed 110 111 skip-db 0 "$sha" "$sha" 1; then exit 22; fi',
    'if deploy_post_review_record_transition_allowed 110 000 skip-db 0 "$sha" "$sha" 0; then exit 23; fi',
    'deploy_post_review_record_transition_allowed 110 100 skip-db 0 "$sha" "$sha" 0',
    'deploy_post_review_record_transition_allowed 110 110 full 0 "$sha" "$sha" 0',
    'deploy_post_review_record_transition_allowed 100 100 full 0 "$sha" "$sha"',
    'deploy_post_review_record_transition_allowed 100 000 skip-db 0 "$sha" "$sha"',
    'deploy_post_review_record_transition_allowed 000 000 full 0 "$sha" "$sha"',
  ]
  const result = spawnSync(bash, ['-c', commands.join('\n'), 'test', sha, other], { encoding: 'utf8' })
  assert.equal(result.status, 0, String(result.error || result.stderr || result.stdout))
})

test('flag and reboot-snapshot proof reject missing members, mismatched or stale writer values', () => {
  const root = mkdtempSync(join(tmpdir(), 'ecfc-post-review-flags-'))
  const config = join(root, 'ecosystem.config.js')
  const dump = join(root, 'dump.pm2')
  const run = (fn, ...args) => spawnSync(bash, ['-c', 'source scripts/deploy-safety.sh; "$@"', 'test', fn, ...args], {
    encoding: 'utf8', env: { ...process.env, PM2_HOME: forward(root) },
  })
  function flags(apps) {
    writeFileSync(config, 'module.exports = ' + JSON.stringify({ apps }))
    return run('deploy_post_review_flags', forward(root))
  }
  function persisted(apps, app, tuple) {
    writeFileSync(dump, JSON.stringify(apps))
    return run('deploy_post_review_dump_matches', app, tuple)
  }
  try {
    assert.equal(flags(appsFor()).stdout, '000', 'dark historical absent flags normalize to false')
    assert.equal(flags(appsFor(envFor('100'), envFor('100'))).stdout, '100')
    assert.equal(flags(appsFor(envFor('110'), envFor('110'))).stdout, '110')
    assert.notEqual(flags(appsFor(envFor('100'), envFor('110'))).status, 0)
    assert.notEqual(flags(appsFor(envFor('100'), envFor('000'))).status, 0)
    assert.notEqual(flags(appsFor({ [keys[0]]: '1' }, { [keys[0]]: '1' })).status, 0)
    assert.notEqual(flags([{ name: 'easonfansclub', env: envFor('100') }]).status, 0)
    assert.notEqual(flags([...appsFor(envFor('100'), envFor('100')), { name: 'unrelated-worker', env: envFor('100') }]).status, 0)
    const sound = appsFor(envFor('100'), envFor('100'))
    assert.equal(persisted(sound, 'easonfansclub', '100').status, 0)
    assert.equal(persisted(sound, 'instagram-sync-worker', '100').status, 0)
    const stale = [{ name: 'easonfansclub', env: envFor('100'), [keys[0]]: 'false' }, sound[1]]
    assert.notEqual(persisted(stale, 'easonfansclub', '100').status, 0)
    assert.notEqual(persisted([sound[0]], 'instagram-sync-worker', '100').status, 0)
    assert.notEqual(persisted([...sound, sound[1]], 'instagram-sync-worker', '100').status, 0)
    assert.notEqual(persisted(appsFor(), 'easonfansclub', '000').status, 0)
    assert.equal(persisted(appsFor(envFor('000'), envFor('000')), 'easonfansclub', '000').status, 0)
    const active = appsFor(envFor('110'), envFor('110'))
    assert.equal(persisted(active, 'easonfansclub', '110').status, 0)
    assert.equal(persisted(active, 'instagram-sync-worker', '110').status, 0)
    assert.notEqual(persisted(active, 'instagram-sync-worker', '100').status, 0)
  } finally {
    for (const file of [config, dump]) if (existsSync(file)) unlinkSync(file)
    rmdirSync(root)
  }
})

test('real isolated child process environments prove exact three flag values', { skip: process.platform !== 'linux' }, async () => {
  const darkEnv = { ...process.env }
  for (const key of keys) delete darkEnv[key]
  const dark = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { env: darkEnv, stdio: 'ignore' })
  const writer = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { env: { ...darkEnv, ...envFor('100') }, stdio: 'ignore' })
  const darkClosed = once(dark, 'close')
  const writerClosed = once(writer, 'close')
  const active = spawn(process.execPath, ['-e', 'setTimeout(()=>{},60000)'], { env: { ...darkEnv, ...envFor('110') }, stdio: 'ignore' })
  const activeClosed = once(active, 'close')
  const probe = (pid, tuple, allowance = '') => spawnSync(bash, ['-c', 'source scripts/deploy-safety.sh; deploy_post_review_proc_matches "$1" "$2" "$3"', 'test', String(pid), tuple, allowance], { encoding: 'utf8' }).status
  try {
    await Promise.all([once(dark, 'spawn'), once(writer, 'spawn'), once(active, 'spawn')])
    assert.equal(probe(writer.pid, '100'), 0)
    assert.notEqual(probe(writer.pid, '000'), 0)
    assert.notEqual(probe(writer.pid, '110'), 0)
    assert.equal(probe(active.pid, '110'), 0)
    assert.notEqual(probe(active.pid, '100'), 0)
    assert.notEqual(probe(active.pid, '111'), 0)
    assert.equal(probe(dark.pid, '000', 'allow-absent'), 0)
    assert.notEqual(probe(dark.pid, '000'), 0)
    assert.notEqual(probe(dark.pid, '100', 'allow-absent'), 0)
  } finally {
    dark.kill()
    writer.kill()
    active.kill()
    await Promise.all([darkClosed, writerClosed, activeClosed])
  }
})

test('first recording uses the actual compatible dark release code and immutable migration bytes', () => {
  const root = mkdtempSync(join(tmpdir(), 'ecfc-post-review-source-'))
  const prior = join(root, 'prior'), candidate = join(root, 'candidate')
  const migration = 'prisma/migrations/20261227030000_post_review_queue_event/migration.sql'
  const helper = 'lib/post-review-aggregate.ts'
  const dirs = []
  const files = []
  const setup = base => {
    for (const part of ['', 'lib', 'prisma', 'prisma/migrations', 'prisma/migrations/20261227030000_post_review_queue_event']) {
      const path = join(base, part); mkdirSync(path); dirs.push(path)
    }
    for (const relative of [migration, helper]) {
      const path = join(base, relative); writeFileSync(path, readFileSync(relative)); files.push(path)
    }
  }
  const compatible = () => spawnSync(bash, ['-c', 'source scripts/deploy-safety.sh; deploy_post_review_dark_source_compatible "$1" "$2"', 'test', forward(prior), forward(candidate)], { encoding: 'utf8' }).status
  try {
    setup(prior); setup(candidate)
    assert.equal(compatible(), 0)
    writeFileSync(join(prior, helper), 'not reviewed')
    assert.notEqual(compatible(), 0)
  } finally {
    for (const file of files) unlinkSync(file)
    for (const dir of dirs.reverse()) rmdirSync(dir)
    rmdirSync(root)
  }
})

test('official workflow and existing deploy lock protect both activation stages; internal rollback reloads both, external Web-only cannot cross flags', () => {
  assert.match(workflow, /first_post_review_record_enable:[\s\S]*?default: false/)
  assert.match(workflow, /FIRST_POST_REVIEW_RECORD_ENABLE" == 1[\s\S]*?workflow_dispatch[\s\S]*?skip-db[\s\S]*?EXPECTED_PRODUCTION_SHA/)
  assert.match(workflow, /"FIRST_POST_REVIEW_RECORD_ENABLE=\$\{FIRST_POST_REVIEW_RECORD_ENABLE\}"/)
  assert.match(workflow, /first_post_review_aggregate_enable:[\s\S]*?default: false/)
  assert.match(workflow, /FIRST_POST_REVIEW_RECORD_ENABLE" == 1 && "\$FIRST_POST_REVIEW_AGGREGATE_ENABLE" == 1/)
  assert.match(workflow, /FIRST_POST_REVIEW_AGGREGATE_ENABLE" == 1[\s\S]*?workflow_dispatch[\s\S]*?skip-db[\s\S]*?EXPECTED_PRODUCTION_SHA/)
  assert.match(workflow, /"FIRST_POST_REVIEW_AGGREGATE_ENABLE=\$\{FIRST_POST_REVIEW_AGGREGATE_ENABLE\}"/)
  assert.match(current, /deploy_post_review_live_flags_match 100[\s\S]*?deploy_post_review_dump_matches instagram-sync-worker 100/)
  assert.match(current, /scripts\/check-post-review-record-activation\.ts aggregate/)
  assert.match(current, /deploy_post_review_record_transition_allowed "\$post_review_previous" "\$post_review_candidate" "\$db_mode"/)
  const proof = current.indexOf('scripts/check-post-review-record-activation.ts')
  assert.ok(proof > 0 && proof < current.indexOf('packet_http_initial_drain_in_progress=true'))
  assert.match(current, /\.\.\.app\.env,[\s\S]*?\.\.\.postReviewFlags,\s*MATERIAL_REDEMPTION_POPUP_ENABLED: materialReminder,\s*NODE_ENV: 'production',/)
  assert.match(current, /deploy_post_review_proc_matches "\$pm2_pid" "\$post_review_target"/)
  assert.match(current, /deploy_post_review_dump_matches "\$app_name" "\$post_review_target"/)
  assert.match(current, /reload_release_processes[\s\S]*?deploy_post_review_live_flags_match "\$post_review_target"[\s\S]*?deploy_post_review_dump_matches instagram-sync-worker/)
  assert.match(current, /verify_restored_release[\s\S]*?reload_release_processes "\$\{release_sha\}"/)
  assert.ok(rollback.indexOf('POST_REVIEW_RECORD_ROLLBACK_REQUIRES_BOTH_WRITERS') < rollback.indexOf('deploy_atomic_switch "$rollback_target"'))
  const checker = readFileSync('scripts/check-post-review-record-activation.ts', 'utf8')
  assert.doesNotMatch(checker, /\bdb\.\$executeRaw|\bdb\.\w+\.(?:create|update|delete|upsert)(?:Many)?\(/)
  assert.equal([...checker.matchAll(/db\.\$queryRaw[^`]*`\s*SELECT/g)].length, 7, 'exact seven actual SELECT-only checks across both stages')
  assert.match(checker, /db\.post\.count\(\{ where: pendingPostReviewWhere \}\)/)
  assert.match(checker, /db\.user\.count\(\{ where: postReviewerWhere \}\)/)
  const projector = readFileSync('lib/post-review-aggregate.ts', 'utf8')
  assert.match(projector, /const MAX_BOOTSTRAP_POSTS = 2000/)
  assert.match(projector, /const MAX_REVIEWERS = 256/)
  assert.match(checker, /pendingPostCount > 2000 \|\| reviewerCount > 256/)
  assert.match(checker, /INFORMATION_SCHEMA\.COLUMNS/)
  assert.match(checker, /INFORMATION_SCHEMA\.STATISTICS/)
  assert.match(checker, /FROM _prisma_migrations/)
  assert.match(checker, /QUEUE_AGGREGATION_ALREADY_INITIALIZED/)
})
