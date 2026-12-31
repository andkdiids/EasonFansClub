import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
const requireConfig = createRequire(import.meta.url)

test('PNG upload activation is Web-only and preserves independent production rollout gates', () => {
  const { apps } = requireConfig('../ecosystem.config.js') as { apps: Array<{ name: string; env: Record<string,string> }> }
  const web = apps.find(app => app.name === 'easonfansclub')
  const worker = apps.find(app => app.name === 'instagram-sync-worker')
  assert.ok(web && worker)
  assert.equal(web.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD, '1')
  assert.equal(worker.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD, undefined)
  assert.equal(web.env.POST_DRAFT_LIFECYCLE_V2, '1')
  assert.equal(worker.env.POST_DRAFT_LIFECYCLE_V2, '0')
  assert.equal(web.env.GUESS_SONG_SINGLE_GET_AUDIO, '1')
  assert.equal(web.env.GUESS_SONG_PREPARED_PLAYBACK, '1')
  assert.equal(web.env.GUESS_SONG_BUFFER_RECOVERY, '1')
  assert.notEqual(worker.env.GUESS_SONG_BUFFER_RECOVERY, '1')
})
