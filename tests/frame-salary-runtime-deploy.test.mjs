import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const req = createRequire(import.meta.url)
const read = file => readFileSync(new URL('../' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const salary = 'FRAME_CREATOR_WEEKLY_SALARY_V2'
const safety = read('scripts/deploy-safety.sh')
const deploy = read('scripts/deploy-production-git.sh')
const rollback = read('scripts/rollback-production-git.sh')
const bash = process.env.FRAME_SALARY_TEST_BASH || 'bash'
const floor = 'fedddab1c078be545a9414eddd09bf70c46fd0e6'

test('start gate rejects unapproved change, stale floor, or anything but the protected skip-db stage', () => {
  const cases = [
    ['0', '1', 'skip-db', '1', floor, floor, 0],
    ['0', '1', 'full', '1', floor, floor, 1],
    ['0', '1', 'skip-db', '0', floor, floor, 1],
    ['0', '1', 'skip-db', '1', 'a'.repeat(40), floor, 1],
    ['0', '0', 'full', '0', floor, floor, 0],
    ['1', '1', 'full', '0', floor, floor, 0],
    ['1', '0', 'skip-db', '0', floor, floor, 0],
    ['1', '0', 'skip-db', '1', floor, floor, 1],
  ]
  for (const [start, target, mode, permit, live, required, exit] of cases) {
    const r = spawnSync(bash, ['-s', '--', start, target, mode, permit, live, required], { input: safety + '\ndeploy_frame_salary_first_enable_allowed "$@"\n', encoding: 'utf8' })
    assert.equal(r.status, exit, r.stderr || String(r.error))
  }
  assert.ok(deploy.indexOf('deploy_frame_salary_first_enable_allowed') < deploy.indexOf('log_step "4/8"'))
  const guarded = deploy.lastIndexOf('FIRST_CREATOR_SALARY_PREFLIGHT=PASS')
  assert.ok(deploy.indexOf('scheduler-preview 2026-12-21') < guarded)
  assert.ok(guarded < deploy.lastIndexOf('atomic_switch "${release_dir}"'))
})

test('only Web receives runtime ON and both recovery paths propagate verifiable explicit OFF', () => {
  const { apps } = req('../ecosystem.config.js')
  assert.deepEqual(apps.filter(a => salary in a.env).map(a => [a.name, a.env[salary]]), [['easonfansclub', '1']])
  assert.match(deploy, /FRAME_CREATOR_WEEKLY_SALARY_V2: app\.env\?\.FRAME_CREATOR_WEEKLY_SALARY_V2 === "1" \? "1" : "0"/)
  assert.match(deploy, /deploy_frame_salary_web_proc_matches "\$pm2_pid" "\$salary_target_flag"/)
  assert.match(rollback, /deploy_frame_salary_web_proc_matches "\$pid" 0/)
  const build = rollback.split('<<\'NODE\'\n')[1].split('\nNODE\n')[0]
  const config = { apps: [{ name: 'easonfansclub', env: { OTHER_FEATURE: 'unchanged', FRAME_CREATOR_WEEKLY_SALARY_V2: '1' } },
    { name: 'instagram-sync-worker', env: { OTHER_FEATURE: 'worker unchanged' } }] }
  let output
  runInNewContext(build, { process: { argv: ['node', '-', 'owned-path', floor, '3000', 'true'], exit() { assert.fail('reload config rejected') } },
    URL,
    require: name => {
      if (name === './ecosystem.config.js') return config
      if (name === 'dotenv') return { parse: () => ({ DATABASE_URL: 'mysql://fixture@127.0.0.1/isolated' }) }
      if (name === 'node:fs') return { readFileSync: () => '', writeFileSync: (file, text, options) => {
        assert.equal(file, 'owned-path'); assert.equal(options.mode, 0o600); output = JSON.parse(text)
      } }
      assert.fail('unexpected config dependency')
    },
  })
  assert.deepEqual(output.apps.map(a => a.name), ['easonfansclub'])
  assert.equal(output.apps[0].env[salary], '0')
  assert.equal(output.apps[0].env.OTHER_FEATURE, 'unchanged')
  assert.equal(output.apps[0].env.DEPLOY_SHA, floor)
})

// Execute the actual last pre-switch block with no filesystem, PM2, database or cron writes.
test('a failed fresh scheduler preflight returns without switching current', () => {
  const match = /if \[ "\$salary_explicit_approval" = 1 \]; then[\s\S]*?release_switched=true/.exec(deploy)
  assert.ok(match)
  const mock = `
    die() { printf '%s\\n' "$1"; exit 20; }
    check_health() { return 0; }
    read_pm2_snapshot() { pm2_pid=9; }
    deploy_frame_salary_web_proc_matches() { return 0; }
    readlink() { echo /synthetic-shared-env; }
    timeout() { [ "$policy_result" = pass ]; }
    atomic_switch() { echo SYNTHETIC_SWITCH; }
    salary_explicit_approval=1
    previous_target=.
    previous_sha="${floor}"
    shared_env_real=/synthetic-shared-env
    PM2_APP_NAME=easonfansclub
    release_dir=/synthetic-release
    policy_result=$1
  `
  const cwd = mkdtempSync(join(tmpdir(), 'salary-preflight-unit-'))
  try {
    for (const choice of ['fail', 'pass']) {
      const result = spawnSync(bash, ['-s', '--', choice], { cwd, input: mock + '\n' + match[0], encoding: 'utf8' })
    if (choice === 'fail') {
      assert.equal(result.status, 20, result.stderr)
      assert.match(result.stdout, /no runtime switch attempted/)
      assert.doesNotMatch(result.stdout, /SYNTHETIC_SWITCH/)
    } else {
      assert.equal(result.status, 0, result.stderr)
      assert.match(result.stdout, /FIRST_CREATOR_SALARY_PREFLIGHT=PASS[\s\S]*SYNTHETIC_SWITCH/)
      }
    }
  } finally { rmdirSync(cwd) }
})
