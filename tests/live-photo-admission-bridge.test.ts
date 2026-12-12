
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import test from 'node:test'

test('Live Photo bridge pauses real authenticated handlers and the worker, then restores pending work', () => {
  const result = spawnSync(process.execPath, [
    '--test',
    '--test-timeout=10000',
    resolve('tests/fixtures/live-photo-admission-bridge.mjs'),
  ], { encoding: 'utf8', timeout: 15_000, env: {
    NODE_ENV: 'test',
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    TMPDIR: process.env.TMPDIR,
  } })
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.match(result.stdout, /pass 1/)
  assert.match(result.stdout, /skipped 0/)
})
