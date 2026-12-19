import assert from 'node:assert/strict'
import test from 'node:test'
import { canGrantBadgeGifMotion } from '../lib/badge-gif-visibility'
import { badgeGifPrivateStorageConfig, createBadgeGifPrivateStorage } from '../lib/badge-gif-private-storage'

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

test('dedicated motion storage never falls back to the static COS bucket; raw objects cannot be signed for detail', async () => {
  const fake = {
    BADGE_GIF_PRIVATE_COS_BUCKET: 'private-fixture-123456',
    BADGE_GIF_PRIVATE_COS_REGION: 'ap-guangzhou',
    BADGE_GIF_PRIVATE_COS_SECRET_ID: 'not-a-network-credential',
    BADGE_GIF_PRIVATE_COS_SECRET_KEY: 'no-test-network',
  }
  assert.equal(badgeGifPrivateStorageConfig({ TENCENT_COS_BUCKET: 'public-123456' }), null)
  assert.equal(badgeGifPrivateStorageConfig({ ...fake, TENCENT_COS_BUCKET: fake.BADGE_GIF_PRIVATE_COS_BUCKET }), null)
  const privateConfig = badgeGifPrivateStorageConfig(fake)
  assert.ok(privateConfig)
  const storage = createBadgeGifPrivateStorage(privateConfig)
  assert.ok(storage)
  await assert.rejects(storage.signDisplay('badge-gif/raw/' + 'a'.repeat(36) + '/original.gif'), /BADGE_GIF_FOLDER_MISMATCH/)
})
