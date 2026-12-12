
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Live Photo COS adapter waits for SDK acknowledgment and retains ambiguous write debt', () => {
  const result = spawnSync(process.execPath, [
    '--test', '--test-timeout=10000', resolve('tests/fixtures/live-photo-cos-timeout-loopback.mjs'),
  ], { encoding: 'utf8', timeout: 15_000, env: {
    NODE_ENV: 'test',
    PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, NODE_PATH: process.env.NODE_PATH,
    TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR,
  } })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /pass 1/)
  assert.match(result.stdout, /skipped 0/)
})
