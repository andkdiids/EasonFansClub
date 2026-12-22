import assert from 'node:assert/strict'
import test from 'node:test'
import { effectPngBox, effectPngDragOffset } from '../lib/avatar-frame-effect-png-geometry'

test('uses the full source canvas and the same normalized center at every avatar size', () => {
  for (const [sourceWidth, sourceHeight] of [[512,512],[1024,512],[512,1024],[1920,480],[480,1920]]) {
    for (const frameSize of [24,48,128,160]) {
      const box = effectPngBox(frameSize, {sourceWidth, sourceHeight, offsetX:-7.25, offsetY:12.75, scale:1.4, angle:33, opacity:0.7})
      assert.ok(Math.abs(box.width / box.height - sourceWidth / sourceHeight) < 1e-9)
      assert.ok(Math.abs(box.centerX / frameSize - 0.4275) < 1e-9)
      assert.ok(Math.abs(box.centerY / frameSize - 0.6275) < 1e-9)
      assert.ok(Math.abs(Math.max(box.width, box.height) / frameSize - 1.4) < 1e-9)
    }
  }
})

test('drag is normalized to the actual drawn frame and keeps hundredth precision', () => {
  assert.equal(effectPngDragOffset(-7.25, 4, 160), -4.75)
  assert.equal(effectPngDragOffset(-7.25, 2, 80), -4.75)
  assert.equal(effectPngDragOffset(2, 1, 0), 2)
})
