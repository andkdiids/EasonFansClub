import assert from 'node:assert/strict'
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import sharp from 'sharp'
import { inspectFrameEffectPng, spoolFrameEffectPng } from '../lib/avatar-frame-effect-png-upload'
import { normalizeAvatarFrameEffects } from '../lib/avatar-frame-effects'
import { issueFrameEffectPngReceipt, verifyFrameEffectPngReceipt } from '../lib/avatar-frame-effect-png-receipt'
import { parseTemplateEffects } from '../lib/avatar-frame-effects-server'

async function withFile(run: (path: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'frame-effect-png-test-'))
  const path = join(dir, 'upload.png')
  try { await run(path) }
  finally { await unlink(path).catch(() => {}); await rmdir(dir) }
}

function request(buffer: Uint8Array, contentType = 'image/png') {
  return new Request('https://example.invalid/api/admin/avatar-frames/effect-png', {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: new Blob([Uint8Array.from(buffer)]),
  })
}

test('original wide and tall PNG bytes, transparent margins and intrinsic dimensions survive upload', async () => {
  for (const [width, height] of [[512, 512], [1024, 512], [512, 1024], [1920, 480], [480, 1920]]) {
    const input = await sharp({ create: { width, height, channels: 4, background: { r: 210, g: 30, b: 50, alpha: 0 } } })
      .png().toBuffer()
    await withFile(async path => {
      const bytes = await spoolFrameEffectPng(request(input), path)
      assert.equal(bytes, input.length)
      assert.deepEqual(await inspectFrameEffectPng(path, bytes), { width, height, hasTransparentPixels: true, alphaBounds: null })
      assert.deepEqual(await readFile(path), input)
    })
  }
})

test('visible-pixel guide excludes transparent margin without cropping any source pixels', async () => {
  const mark = await sharp({ create: { width: 3, height: 4, channels: 4, background: 'red' } }).png().toBuffer()
  const input = await sharp({ create: { width: 32, height: 16, channels: 4, background: '#0000' } })
    .composite([{ input: mark, left: 21, top: 6 }]).png().toBuffer()
  await withFile(async path => {
    const bytes = await spoolFrameEffectPng(request(input), path)
    assert.deepEqual(await inspectFrameEffectPng(path, bytes), { width: 32, height: 16, hasTransparentPixels: true,
      alphaBounds: { left: 21, top: 6, width: 3, height: 4 } })
    assert.deepEqual(await readFile(path), input)
  })
})

test('MIME spoofing, missing trailer, invalid file contents and resource limits fail closed', async () => {
  const valid = await sharp({ create: { width: 4, height: 8, channels: 3, background: 'red' } }).png().toBuffer()
  await withFile(async path => {
    await assert.rejects(spoolFrameEffectPng(request(valid, 'image/jpeg'), path), { status: 415 })
  })
  for (const buffer of [Buffer.from('fake PNG'), valid.subarray(0, valid.length - 2), Buffer.concat([valid, Buffer.from('after IEND')])]) {
    await withFile(async path => {
      const bytes = await spoolFrameEffectPng(request(buffer), path)
      await assert.rejects(inspectFrameEffectPng(path, bytes), { status: 422 })
    })
  }
  const prior = process.env.AVATAR_FRAME_EFFECT_PNG_DECODE_PIXELS
  process.env.AVATAR_FRAME_EFFECT_PNG_DECODE_PIXELS = '20'
  try {
    await withFile(async path => {
      const bytes = await spoolFrameEffectPng(request(valid), path)
      await assert.rejects(inspectFrameEffectPng(path, bytes), { status: 413 })
    })
  } finally {
    if (prior === undefined) delete process.env.AVATAR_FRAME_EFFECT_PNG_DECODE_PIXELS
    else process.env.AVATAR_FRAME_EFFECT_PNG_DECODE_PIXELS = prior
  }
})

test('receipts are private and bound to the admin, key, dimensions and expiry', () => {
  const prior = process.env.JWT_SECRET
  process.env.JWT_SECRET = 'test-only-avatar-frame-overlay-signing-secret'
  try {
    const key = 'avatar-frame-effect-png/2026-12/12345678-1234-1234-1234-123456789abc.png'
    const data = { owner: 'admin', key, width: 1024, height: 512 }
    const now = 1_800_000_000_000
    const receipt = issueFrameEffectPngReceipt(data, now)
    assert.ok(receipt)
    assert.equal(verifyFrameEffectPngReceipt(receipt, data, now), true)
    assert.equal(verifyFrameEffectPngReceipt(receipt, { ...data, width: 512 }, now), false)
    assert.equal(verifyFrameEffectPngReceipt(receipt, { ...data, owner: 'other' }, now), false)
    assert.equal(verifyFrameEffectPngReceipt(receipt, data, now + 86_400_000), false)
    const layer = { id: 'one', assetUrl: 'https://example-123.cos.ap-guangzhou.myqcloud.com/' + key,
      sourceWidth: data.width, sourceHeight: data.height, uploadReceipt: receipt }
    const normal = normalizeAvatarFrameEffects({ enabled: true, effects: [], pngOverlays: [layer, layer] })
    assert.equal(normal.pngOverlays?.length, 1)
    assert.equal(normal.pngOverlays?.[0]?.uploadReceipt, undefined)
    assert.equal(normalizeAvatarFrameEffects({ enabled: true, effects: [], pngOverlays: [{ ...layer, assetUrl: 'https://other.invalid/image.png' }] }).pngOverlays?.length, 0)
    assert.deepEqual(normalizeAvatarFrameEffects({ enabled: true, effects: [] }), { enabled: true, effects: [], version: 1 })
  } finally {
    if (prior === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = prior
  }
})

test('admin save rejects unverified layers, strips upload proof and preserves old overlays on legacy edit', () => {
  const env = {
    JWT_SECRET: 'test-only-avatar-frame-overlay-signing-secret',
    TENCENT_COS_SECRET_ID: 'fake-local-no-network',
    TENCENT_COS_SECRET_KEY: 'fake-local-no-network',
    TENCENT_COS_REGION: 'ap-guangzhou',
    TENCENT_COS_BUCKET: 'test-overlay-123',
    AVATAR_FRAME_EFFECT_PNG_UPLOAD: '1',
  }
  const existing = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]))
  Object.assign(process.env, env)
  try {
    const key = 'avatar-frame-effect-png/2026-12/12345678-1234-1234-1234-123456789abc.png'
    const data = { owner: 'admin', key, width: 1024, height: 512 }
    const layer = { id: 'first', assetUrl: 'https://test-overlay-123.cos.ap-guangzhou.myqcloud.com/' + key, sourceWidth: 1024, sourceHeight: 512 }
    const config = { enabled: true, effects: [] }
    assert.equal(parseTemplateEffects({ ...config, pngOverlays: [layer] }, { owner: 'admin' }), null)
    const proof = issueFrameEffectPngReceipt(data)
    const request = { ...config, pngOverlays: [{ ...layer, uploadReceipt: proof }] }
    assert.equal(parseTemplateEffects(request, { owner: 'different-admin' }), null)
    const saved = parseTemplateEffects(request, { owner: 'admin' })
    assert.ok(saved)
    assert.equal(JSON.stringify(saved).includes('uploadReceipt'), false)
    process.env.AVATAR_FRAME_EFFECT_PNG_UPLOAD = '0'
    assert.equal(parseTemplateEffects(request, { owner: 'admin' }), null)
    const parsed = parseTemplateEffects({ ...config, pngOverlays: [{ ...layer, angle: 15 }] }, { owner: 'admin', previous: saved })
    assert.equal(normalizeAvatarFrameEffects(parsed).pngOverlays?.[0]?.angle, 15)
    assert.equal(normalizeAvatarFrameEffects(parseTemplateEffects(config, { owner: 'admin', previous: saved })).pngOverlays?.length, 1)
  } finally {
    for (const [key, value] of Object.entries(existing)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
