import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

test('direct-conversation handlers retain accurate same-timestamp ACKs and legacy client cursors', () => {
  const fixture = path.resolve('tests/fixtures/direct-conversation-sequence-http.mjs')
  const result = spawnSync(process.execPath, [fixture], { encoding: 'utf8', timeout: 20_000 })
  assert.ifError(result.error)
  assert.equal(result.status, 0, [result.stdout, result.stderr].join('\n'))
})
