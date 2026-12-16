import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import assert from 'node:assert/strict'

for (const mode of ['skip-db', 'full', 'shun-pack-dark', 'compatible-successor', 'compatible-successor-full'] as const) test(mode + ': Git cache recovery imports only the exact protected delta; rejects stale or corrupt input', { skip: process.platform !== 'linux' }, () => {
  const acceptsSuccessor = mode === 'compatible-successor' || mode === 'compatible-successor-full'
  const requestedMode = mode === 'compatible-successor-full' ? 'full' : mode === 'compatible-successor' ? 'skip-db' : mode
  const tmp = mkdtempSync(join(tmpdir(), 'ecfc-prewarm-'))
  const src = join(tmp, 'source')
  const app = join(tmp, 'app')
  const repo = join(app, 'repo')
  const live = join(app, 'releases', 'current-release')
  const bundle = join(tmp, 'candidate.bundle')
  function git(cwd: string, ...args: string[]): string {
    const result = spawnSync('git', ['-C', cwd, ...args], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    return result.stdout.trim()
  }
  try {
    mkdirSync(src)
    mkdirSync(live, { recursive: true })
    mkdirSync(join(app, 'shared'))
    git(src, 'init', '--quiet')
    git(src, 'config', 'user.email', 'fixture@example.invalid')
    git(src, 'config', 'user.name', 'Fixture')
    writeFileSync(join(src, 'app.txt'), 'live')
    if (acceptsSuccessor) {
      mkdirSync(join(src, 'scripts'))
      writeFileSync(join(src, 'scripts', 'shun-pack-dark.version'), 'shun-pack-dark-v1\n')
    }
    git(src, 'add', '.')
    git(src, 'commit', '-qm', 'base')
    const base = git(src, 'rev-parse', 'HEAD')
    git(src, 'clone', '-q', '--no-local', src, repo)
    git(repo, 'remote', 'set-url', 'origin', 'https://github.com/andkdiids/EasonFansClub.git')
    writeFileSync(join(live, '.deployed-sha'), base + '\n')
    writeFileSync(join(app, '.deploy.lock'), '')
    symlinkSync(live, join(app, 'current'))
    if (acceptsSuccessor) {
      mkdirSync(join(live, 'scripts'))
      writeFileSync(join(live, 'scripts', 'shun-pack-dark.version'), 'shun-pack-dark-v1\n')
      writeFileSync(join(live, '.shun-pack-servicing'), 'shun-pack-servicing-v1 ' + base + '\n')
      writeFileSync(join(app, 'shared', '.shun-rollback-floor-v1'), 'ECFC_SHUN_ESCROW_FLOOR_V1\n' + base + '\n')
    }
    if (mode === 'shun-pack-dark') {
      mkdirSync(join(src, 'scripts'))
      writeFileSync(join(src, 'scripts', 'shun-pack-dark.version'), 'shun-pack-dark-v1\n')
      git(src, 'add', 'scripts')
    } else {
      writeFileSync(join(src, 'app.txt'), 'ordinary UI update')
      git(src, 'add', 'app.txt')
    }
    git(src, 'commit', '-qm', 'target')
    const target = git(src, 'rev-parse', 'HEAD')
    git(src, 'bundle', 'create', bundle, 'HEAD', '^' + base)
    const input = readFileSync(bundle)
    const digest = createHash('sha256').update(input).digest('hex')
    const source = readFileSync('scripts/deploy-safety.sh', 'utf8') + '\n' +
      readFileSync('scripts/prewarm-production-git.sh', 'utf8').replace('app_dir=/home/apps/easonfansclub', 'app_dir=$FIXTURE_APP')
    function receive(expected = base, sha = target, sha256 = digest, dbMode: string = requestedMode) {
      return spawnSync('bash', ['-c', source, '--', expected, sha, 'andkdiids/EasonFansClub', sha256, dbMode], {
        input, encoding: 'utf8', env: { ...process.env, FIXTURE_APP: app },
      })
    }
    const badDigest = receive(base, target, 'a'.repeat(64))
    assert.notEqual(badDigest.status, 0)
    assert.match(badDigest.stderr, /SERVER_GIT_SOURCE_RECOVERY=FAILED:BUNDLE_DIGEST/)
    writeFileSync(join(live, '.deployed-sha'), 'b'.repeat(40) + '\n')
    const stale = receive()
    assert.notEqual(stale.status, 0)
    assert.match(stale.stderr, /SERVER_GIT_SOURCE_RECOVERY=FAILED:LIVE_SHA/)
    writeFileSync(join(live, '.deployed-sha'), base + '\n')
    assert.notEqual(receive(base, 'b'.repeat(40)).status, 0)
    assert.notEqual(spawnSync('git', ['-C', repo, 'cat-file', '-e', target]).status, 0)
    assert.notEqual(receive(base, target, digest, 'shun-column-only').status, 0)
    assert.notEqual(spawnSync('git', ['-C', repo, 'cat-file', '-e', target]).status, 0)
    if (acceptsSuccessor) {
      const certificate = join(live, '.shun-pack-servicing')
      writeFileSync(certificate, 'invalid\n')
      const denied = receive()
      assert.notEqual(denied.status, 0)
      assert.match(denied.stderr, /SERVER_GIT_SOURCE_RECOVERY=FAILED:TARGET_FLOOR/)
      assert.notEqual(spawnSync('git', ['-C', repo, 'cat-file', '-e', target]).status, 0)
      writeFileSync(certificate, 'shun-pack-servicing-v1 ' + base + '\n')
    }
    const result = receive()
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /SERVER_GIT_SOURCE_RECOVERY=VERIFIED/)
    assert.equal(git(repo, 'rev-parse', target + '^{commit}'), target)
    assert.equal(git(repo, 'rev-parse', 'HEAD'), base)
    assert.equal(readFileSync(join(live, '.deployed-sha'), 'utf8'), base + '\n')
    assert.equal(receive().status, 0)
    assert.notEqual(receive(base, target, digest, mode === 'shun-pack-dark' ? 'full' : 'shun-pack-dark').status, 0)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
