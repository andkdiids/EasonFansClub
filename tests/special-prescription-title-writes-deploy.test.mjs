import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const bash = process.env.TEST_DEPLOY_BASH || 'bash'
const forward = (path) => path.replaceAll('\\', '/')

test('official title writes use an explicit exact compatible reader and a persistent rollback floor', () => {
  const root = mkdtempSync(join(tmpdir(), 'ecfc-rx-title-floor-'))
  const older = join(root, 'older')
  const compatible = join(root, 'compatible')
  const shared = join(root, 'shared')
  const marker = join(compatible, 'scripts', 'special-prescription-title-reader.version')
  const floor = join(shared, 'special-prescription-title-reader-floor')
  try {
    for (const dir of [older, compatible, join(compatible, 'scripts'), shared]) mkdirSync(dir)
    writeFileSync(marker, 'LYRIC_TITLE_READER_V1\n')
    const result = spawnSync(bash, ['-c', [
      'set -eu',
      'source scripts/deploy-safety.sh',
      'older="$1"; compatible="$2"; shared="$3"; sha="$4"',
      'deploy_prescription_title_floor_allows "$shared" "$older"',
      'if deploy_prescription_title_writes_first_enable_allowed full 1 "$sha" "$sha" "$compatible" "$compatible"; then exit 21; fi',
      'if deploy_prescription_title_writes_first_enable_allowed skip-db 0 "$sha" "$sha" "$compatible" "$compatible"; then exit 22; fi',
      'if deploy_prescription_title_writes_first_enable_allowed skip-db 1 "$sha" "$sha" "$older" "$compatible"; then exit 23; fi',
      'if deploy_prescription_title_writes_first_enable_allowed skip-db 1 "$sha" 0000000000000000000000000000000000000000 "$compatible" "$compatible"; then exit 24; fi',
      'deploy_prescription_title_writes_first_enable_allowed skip-db 1 "$sha" "$sha" "$compatible" "$compatible"',
      'if deploy_prescription_title_floor_install "$shared" "$older"; then exit 25; fi',
      'deploy_prescription_title_floor_install "$shared" "$compatible"',
      'deploy_prescription_title_floor_install "$shared" "$compatible"',
      'if deploy_prescription_title_floor_allows "$shared" "$older"; then exit 26; fi',
      'deploy_prescription_title_floor_allows "$shared" "$compatible"',
      'printf %s unknown > "$shared/special-prescription-title-reader-floor"',
      'if deploy_prescription_title_floor_allows "$shared" "$compatible"; then exit 27; fi',
    ].join('\n'), 'test', forward(older), forward(compatible), forward(shared), 'a'.repeat(40)], { encoding: 'utf8' })
    assert.equal(result.status, 0, String(result.error || result.stderr || result.stdout))
  } finally {
    for (const file of [marker, floor]) if (existsSync(file)) unlinkSync(file)
    for (const dir of [join(compatible, 'scripts'), compatible, older, shared, root]) if (existsSync(dir)) rmdirSync(dir)
  }
})

test('production floor runs before activation, cannot be skipped on restore, and does not alter salary or Worker configuration', () => {
  const cfg = require('../ecosystem.config.js')
  const web = cfg.apps.find((app) => app.name === 'easonfansclub')
  const worker = cfg.apps.find((app) => app.name === 'instagram-sync-worker')
  assert.equal(web.env.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES, '1')
  assert.equal(web.env.DAILY_PRESCRIPTION_SPECIAL_V2, '1')
  assert.equal(web.env.FRAME_CREATOR_WEEKLY_SALARY_V2, '1')
  assert.equal(worker.env.DAILY_PRESCRIPTION_LYRIC_TITLE_WRITES, undefined)
  const deploy = readFileSync('scripts/deploy-production-git.sh', 'utf8')
  const rollback = readFileSync('scripts/rollback-production-git.sh', 'utf8')
  const workflow = readFileSync('.github/workflows/deploy.yml', 'utf8')
  assert.match(deploy, /deploy_prescription_title_floor_allows "\$shared_dir" "\$release_dir"/)
  assert.match(deploy, /rollback_release\(\) \{\s+deploy_prescription_title_floor_allows "\$shared_dir" "\$previous_target"/)
  assert.equal(deploy.indexOf('SPECIAL_PRESCRIPTION_TITLE_READER_FLOOR=LYRIC_TITLE_READER_V1') < deploy.indexOf('atomic_switch "${release_dir}"'), true)
  assert.match(rollback, /deploy_prescription_title_floor_allows "\$\{APP_DIR\}\/shared" "\$rollback_target"/)
  assert.match(rollback, /deploy_prescription_title_writes_proc_matches "\$pid" "\$title_writes_restore"/)
  assert.match(workflow, /first_special_prescription_title_writes:[\s\S]*?default: false/)
  assert.match(workflow, /FIRST_SPECIAL_PRESCRIPTION_TITLE_WRITES" == 1[\s\S]+workflow_dispatch[\s\S]+skip-db/)
})
