import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveAvatarFrameForAvatar } from '../lib/avatar-frame'
import { ADMIN_FRAME_SCALE, constrainAdminFrameGeometry, previewAdminFrame, readAdminFrameGeometry, writeAdminFrameGeometry } from '../lib/avatar-frame-admin-geometry'

const legacy = { avatarScale: 0.79, frameScale: 1.27, avatarOffsetX: -11.25, avatarOffsetY: 16.5 }
const near = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-8, [actual, expected].join(' != '))

test('editing metadata without touching geometry retains all legacy placement fields', () => {
  const geometry = readAdminFrameGeometry(legacy)
  assert.deepEqual(writeAdminFrameGeometry(geometry, legacy), legacy)
  for (const size of [24, 32, 40, 48, 64, 96, 144]) {
    assert.deepEqual(previewAdminFrame(size, geometry, legacy), resolveAvatarFrameForAvatar(size, legacy))
  }
})

test('positive editor offsets move the frame, not the fixed avatar, at every size', () => {
  const geometry = { scale: 1.85, x: 17.5, y: -9 }
  const saved = writeAdminFrameGeometry(geometry, legacy)
  near(readAdminFrameGeometry(saved).scale, geometry.scale)
  for (const size of [24, 32, 40, 48, 64, 96, 144]) {
    const box = resolveAvatarFrameForAvatar(size, saved)
    assert.equal(box.avatarSize, size)
    near(box.frameSize, size * 1.85)
    near(box.frameLeft + box.frameSize / 2 - size / 2, size * 0.175)
    near(box.frameTop + box.frameSize / 2 - size / 2, -size * 0.09)
  }
})

test('frame-only zoom keeps center offsets and does not reinterpret App placement fields', () => {
  for (const scale of [ADMIN_FRAME_SCALE.min, 0.85, 2.9, ADMIN_FRAME_SCALE.max]) {
    const input = { scale, x: 6, y: -6 }
    const output = readAdminFrameGeometry(writeAdminFrameGeometry(input, legacy))
    near(output.scale, input.scale)
    near(output.x, input.x)
    near(output.y, input.y)
  }
  assert.deepEqual(constrainAdminFrameGeometry({ scale: NaN, x: 500, y: -500 }), { scale: 1, x: 50, y: -50 })
})
