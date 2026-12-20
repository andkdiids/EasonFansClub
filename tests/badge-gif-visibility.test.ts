import assert from 'node:assert/strict'
import test from 'node:test'
import { canGrantBadgeGifMotion } from '../lib/badge-gif-visibility'
import { createBadgeGifWebStorage, createBadgeGifWorkerStorage } from '../lib/badge-gif-private-storage'

test('signed motion grants follow public, hidden, secret and grayed badge privacy rules', () => {
  const active = { isActive: true, isEnabled: true, visibility: 'PUBLIC' }
  assert.equal(canGrantBadgeGifMotion(null, active, null), true)
  assert.equal(canGrantBadgeGifMotion(null, { ...active, isEnabled: false }, null), false)
  for (const visibility of ['HIDDEN', 'SECRET']) {
    assert.equal(canGrantBadgeGifMotion(undefined, { ...active, visibility }, null), false)
    assert.equal(canGrantBadgeGifMotion(null, { ...active, visibility }, { status: 'ACTIVE' }), false)
    assert.equal(canGrantBadgeGifMotion('viewer', { ...active, visibility }, null), false)
    assert.equal(canGrantBadgeGifMotion('owner', { ...active, visibility }, { status: 'ACTIVE', isHidden: true }), true)
    assert.equal(canGrantBadgeGifMotion('owner', { ...active, visibility }, { status: 'GRAYED' }), false)
  }
  assert.equal(canGrantBadgeGifMotion('owner', active, { status: 'GRAYED' }), false)
})

test('Web and Worker expose only their own GIF storage operations', async () => {
  const web = createBadgeGifWebStorage()
  const worker = createBadgeGifWorkerStorage()
  assert.deepEqual(Object.keys(web).sort(), ['signDisplay', 'storeSource'])
  assert.deepEqual(Object.keys(worker).sort(), ['openSource', 'storeDisplay'])
  const id = 'a'.repeat(36)
  const raw = 'badge-gif/raw/' + id + '/original.gif'
  const ready = 'badge-gif/ready/' + id + '/' + id + '/display.gif'
  await assert.rejects(web.signDisplay(raw), /BADGE_GIF_FOLDER_MISMATCH/)
  assert.throws(() => web.storeSource(ready, 'untouched', 100), /BADGE_GIF_FOLDER_MISMATCH/)
  await assert.rejects(worker.openSource(ready, 100, new AbortController().signal), /BADGE_GIF_FOLDER_MISMATCH/)
  assert.throws(() => worker.storeDisplay(raw, 'untouched', 100), /BADGE_GIF_FOLDER_MISMATCH/)
})