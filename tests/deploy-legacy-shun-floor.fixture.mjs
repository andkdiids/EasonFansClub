import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { assembleLegacyWriter } from '../scripts/assemble-shun-legacy-writer.mjs'

const bash = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : 'bash'
const oid = 'a'.repeat(40)
const old = 'b'.repeat(40)
const newer = 'c'.repeat(40)
const toBash = p => process.platform === 'win32' ? '/' + p[0].toLowerCase() + p.slice(2).replaceAll('\\','/') : p
const current = readFileSync('scripts/deploy-safety.sh', 'utf8')
const first = current.indexOf('# BEGIN SHUN RELEASE FLOOR POLICY\n')
const last = current.indexOf('# END SHUN RELEASE FLOOR POLICY\n')
const policy = current.slice(first, last)
const locks = {
  deploy: 'flock -n 9 || die "Another production deployment is already in progress."',
  rollback: 'flock -w 360 9 || die "Timed out waiting for the deployment lock."',
}
const open = 'exec 9<>"${APP_DIR}/.deploy.lock"'

function fixture(run) {
  const scratch = mkdtempSync(path.join(tmpdir(), 'ecfc-shun-floor-'))
  try {
    mkdirSync(path.join(scratch, 'shared'))
    mkdirSync(path.join(scratch, 'scripts'))
    writeFileSync(path.join(scratch, '.deploy.lock'), '')
    run(scratch)
  } finally { rmSync(scratch, { recursive: true, force: true }) }
}
function shell(scratch, input, env) {
  return spawnSync(bash, ['-s', '--', toBash(scratch)], { input, encoding:'utf8', env:{ ...process.env, ...env } })
}

test('legacy dispatch compiles under exactly one existing lock and never enters body or owned cleanup on denial', () => fixture(scratch => {
  writeFileSync(path.join(scratch, 'scripts', 'deploy-safety.sh'), current)
  for (const [mode, line] of Object.entries(locks)) {
    const script = path.join(scratch, 'scripts', (mode === 'deploy' ? 'deploy' : 'rollback') + '-production-git.sh')
    const candidate = [
      'set -Eeuo pipefail', 'APP_DIR="$1"', 'owned=no',
      'trap \'if [[ "$owned" == yes ]]; then echo CLEANUP; fi\' EXIT',
      'die() { echo DENIED >&2; exit 1; }',
      'flock() { echo LOCK; if type -P flock >/dev/null; then command flock "$@"; fi; }',
      'timeout() { printf "%s\\trefs/heads/main\\n" "$TEST_HEAD"; }',
      open, line, 'owned=yes', 'echo WOULD_MUTATE', '',
    ].join('\n')
    writeFileSync(script, candidate)
    const assembled = assembleLegacyWriter(mode, scratch, oid, scratch)
    execFileSync(bash, ['-n'], { input: assembled })
    const ok = shell(scratch, assembled, { TEST_HEAD: oid })
    assert.equal(ok.status, 0, ok.stderr)
    assert.deepEqual(ok.stdout.trim().split('\n'), ['LOCK','WOULD_MUTATE','CLEANUP'])
    for (const [head, marker] of [[old,null], [oid,''], [oid,'ECFC_SHUN_ESCROW_FLOOR_V1\n'+newer+'\n']]) {
      const floor = path.join(scratch,'shared','.shun-rollback-floor-v1')
      if (marker === null) rmSync(floor, {force:true})
      else writeFileSync(floor, marker)
      const blocked = shell(scratch, assembled, { TEST_HEAD: head })
      assert.equal(blocked.status, 1, blocked.stderr)
      assert.equal(blocked.stdout.trim(), 'LOCK')
      rmSync(floor, {force:true})
    }
    assert.throws(() => assembleLegacyWriter(mode, scratch, 'bad', scratch), /UNVERIFIED_LEGACY_WRITER/)
    mkdirSync(path.join(scratch, 'approved','scripts'), {recursive:true})
    writeFileSync(path.join(scratch, 'approved','scripts',path.basename(script)), candidate)
    writeFileSync(path.join(scratch, 'approved','scripts','deploy-safety.sh'), current)
    writeFileSync(script, 'echo PRELOCK_WRITE\n'+candidate)
    assert.throws(() => assembleLegacyWriter(mode, scratch, oid, path.join(scratch,'approved')), /UNVERIFIED_LEGACY_PREFIX/)
    writeFileSync(script, candidate.replace(line, line+'\n'+open+'\n'+line))
    assert.throws(() => assembleLegacyWriter(mode, scratch, oid, scratch), /UNVERIFIED_LEGACY_LOCK/)
  }
}))
test('compatible recovery accepts only certified targets; malformed or duplicate record never opens the gate', () => fixture(scratch => {
  const floor = path.join(scratch,'shared','.shun-rollback-floor-v1')
  const canUse = target => shell(scratch, 'set -eu\n'+policy+'\ndeploy_shun_release_floor_allows "$1" compatible '+target+'\n')
  assert.equal(canUse(old).status, 0)
  writeFileSync(floor, 'ECFC_SHUN_ESCROW_FLOOR_V1\n'+newer+'\n')
  assert.equal(canUse(newer).status, 0)
  assert.equal(canUse(old).status, 1)
  for (const bad of ['', 'wrong-version\n'+newer+'\n', 'ECFC_SHUN_ESCROW_FLOOR_V1\n'+newer+'\n'+newer+'\n']) {
    writeFileSync(floor, bad)
    assert.equal(canUse(newer).status, 1)
  }
}))
test('protected writers stream only the assembled legacy programs and retain current stop/write ordering', () => {
  const deploy = readFileSync('scripts/deploy-production-git.sh', 'utf8')
  const roll = readFileSync('scripts/rollback-production-git.sh', 'utf8')
  assert.match(deploy, /flock -n 9[\s\S]+deploy_require_expected_production_sha "\$\{current_link\}"[\s\S]+deploy_shun_release_floor_allows "\$\{APP_DIR\}" compatible "\$\{DEPLOY_SHA\}"[\s\S]+stop_legacy_web_app/)
  assert.match(roll, /flock -w 360 9[\s\S]+deploy_shun_release_floor_allows "\$\{APP_DIR\}" compatible "\$rollback_sha"[\s\S]+deploy_atomic_switch/)
  for (const name of ['production-release-approved','production-server-rc-v3']) {
    const yml = readFileSync('.github/workflows/'+name+'.yml', 'utf8')
    assert.match(yml, /node scripts\/assemble-shun-legacy-writer\.mjs deploy candidate "\$GITHUB_SHA"/)
    assert.match(yml, /node scripts\/assemble-shun-legacy-writer\.mjs rollback candidate "\$GITHUB_SHA"/)
    assert.doesNotMatch(yml, /cat candidate\/scripts\/deploy-safety\.sh/)
  }
})

test('normal Shun deployment carries the existing listing through consecutive compatible releases', { skip: process.platform !== 'linux' }, () => fixture(scratch => {
  const script = current + [
    'set -Eeuo pipefail',
    'app="$1"',
    'repo="$app/repo"',
    'mkdir -p "$repo/scripts" "$app/releases"',
    'git -C "$repo" init --quiet',
    'git -C "$repo" config user.name ReleaseTest',
    'git -C "$repo" config user.email fixture@example.invalid',
    "printf 'shun-pack-dark-v1\\n' > \"$repo/scripts/shun-pack-dark.version\"",
    'git -C "$repo" add scripts',
    'git -C "$repo" commit --quiet -m first',
    'old="$(git -C "$repo" rev-parse HEAD)"',
    'git -C "$repo" commit --quiet --allow-empty -m second',
    'next="$(git -C "$repo" rev-parse HEAD)"',
    'git -C "$repo" commit --quiet --allow-empty -m third',
    'last="$(git -C "$repo" rev-parse HEAD)"',
    'for sha in "$old" "$next" "$last"; do',
    '  dir="$app/releases/$sha"',
    '  mkdir -p "$dir/scripts"',
    '  cp "$repo/scripts/shun-pack-dark.version" "$dir/scripts/"',
    "  printf '%s\\n' \"$sha\" > \"$dir/.deployed-sha\"",
    '  deploy_issue_dark_pack_servicing "$dir" "$sha"',
    'done',
    'a="$app/releases/$old"; b="$app/releases/$next"; c="$app/releases/$last"',
    'ln -s "$a" "$app/current"',
    "printf '%s\\n%s\\n' \"$a\" \"$old\" > \"$b/.rollback-target\"",
    "printf '%s\\n%s\\n' \"$b\" \"$next\" > \"$c/.rollback-target\"",
    'vault="$app/shared/.shun-rollback-floor-v1"',
    'if deploy_publish_shun_release_pair "$app" "$a" "$b" "$old" "$next"; then exit 66; fi',
    'exec 9<>"$app/.deploy.lock"',
    'flock -n 9',
    'deploy_shun_normal_successor skip-db "$repo" "$a" "$old" "$next"',
    'if deploy_shun_normal_successor skip-db "$repo" "$b" "$next" "$old"; then exit 66; fi',
    'if deploy_shun_normal_successor shun-column-only "$repo" "$a" "$old" "$next"; then exit 66; fi',
    'if deploy_publish_shun_release_pair "$app" "$a" "$c" "$old" "$last"; then exit 66; fi',
    '[[ ! -e "$vault" ]]',
    'deploy_publish_shun_release_pair "$app" "$a" "$b" "$old" "$next"',
    'deploy_shun_release_floor_allows "$app" compatible "$old"',
    'deploy_shun_release_floor_allows "$app" compatible "$next"',
    'if deploy_shun_release_floor_allows "$app" compatible "$last"; then exit 66; fi',
    'if deploy_shun_release_floor_allows "$app" legacy; then exit 66; fi',
    'ln -sfn "$b" "$app/current"',
    'deploy_shun_normal_successor full "$repo" "$b" "$next" "$last"',
    'deploy_publish_shun_release_pair "$app" "$b" "$c" "$next" "$last"',
    'deploy_shun_release_floor_allows "$app" compatible "$next"',
    'deploy_shun_release_floor_allows "$app" compatible "$last"',
    'if deploy_shun_release_floor_allows "$app" compatible "$old"; then exit 66; fi',
    '',
  ].join('\n')
  const result = shell(scratch, script)
  assert.equal(result.status, 0, result.stderr)
}))
