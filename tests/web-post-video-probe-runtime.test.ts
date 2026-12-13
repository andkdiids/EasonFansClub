import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import test from 'node:test'
import { resolveWebPostVideoProbe } from '../lib/web-post-video-probe-runtime'

test('bundled executable is selected only when available; explicit overrides and disable are respected', () => {
  const existing = process.execPath
  assert.equal(resolveWebPostVideoProbe({}, () => existing), existing)
  assert.equal(resolveWebPostVideoProbe({ WEB_POST_VIDEO_PROCESSOR_READY: '0' }, () => existing), null)
  assert.equal(resolveWebPostVideoProbe({ WEB_POST_VIDEO_FFPROBE_PATH: 'ffprobe' }, () => existing), null)
  assert.equal(resolveWebPostVideoProbe({ WEB_POST_VIDEO_FFPROBE_PATH: resolve('no-such-video-probe') }, () => existing), null)
  assert.equal(resolveWebPostVideoProbe({ WEB_POST_VIDEO_FFPROBE_PATH: existing }, () => undefined), existing)
  assert.equal(resolveWebPostVideoProbe({}, () => process.cwd()), null)
  assert.equal(resolveWebPostVideoProbe({}, () => { throw new Error('missing optional binary') }), null)
})

test('release supplies a real ffprobe and invokes it without system PATH lookup', () => {
  const binary = resolveWebPostVideoProbe({})
  assert.ok(binary)
  const result = spawnSync(binary, ['-version'], { timeout: 5_000, encoding: 'utf8', shell: false })
  assert.equal(result.status, 0, result.error?.message)
  assert.match(result.stdout, /^ffprobe version/m)
})
