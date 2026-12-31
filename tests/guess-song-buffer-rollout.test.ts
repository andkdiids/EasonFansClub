import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'

test('Listen prepared clock rollout retains single GET, enables server-proven buffer recovery on Web only and preserves Web-only owner draft opt-in', () => {
  const require = createRequire(import.meta.url)
  const { apps } = require('../ecosystem.config.js') as { apps: Array<{ name: string; env: Record<string, string> }> }
  const web = apps.filter(app => app.name === 'easonfansclub')
  const worker = apps.filter(app => app.name === 'instagram-sync-worker')
  assert.equal(web.length, 1)
  assert.equal(worker.length, 1)
  assert.equal(web[0].env.GUESS_SONG_SINGLE_GET_AUDIO, '1')
  assert.equal(web[0].env.GUESS_SONG_PREPARED_PLAYBACK, '1')
  assert.equal(web[0].env.GUESS_SONG_BUFFER_RECOVERY, '1')
  assert.equal(web[0].env.POST_DRAFT_LIFECYCLE_V2, '1')
  assert.equal(worker[0].env.POST_DRAFT_LIFECYCLE_V2, '0')
  assert.notEqual(worker[0].env.GUESS_SONG_SINGLE_GET_AUDIO, '1')
  assert.notEqual(worker[0].env.GUESS_SONG_PREPARED_PLAYBACK, '1')
  assert.notEqual(worker[0].env.GUESS_SONG_BUFFER_RECOVERY, '1')
})
