import assert from 'node:assert/strict'
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import sharp from 'sharp'
import { chooseBadgeGifDisplay, meetsBadgeGifBytesGoal, type BadgeGifCandidate } from '../lib/badge-gif-display-policy'
import { buildBadgeGifDetailPoster, buildBadgeGifPoster } from '../lib/badge-gif-processor'
import { decodedBadgeGif, readBadgeGifStructure } from '../lib/badge-gif-decoder'
import { gifCompressionPhase, verifyGifDisplay, type GifAnimation } from '../lib/gif-display-verification'

function animation(value = 27, width = 1): GifAnimation {
  return {
    width, height: 1, loop: null,
    frames: (async function* () {
      yield { rgba: Uint8Array.from([value, 50, 80, 255]), delayCentiseconds: 3 }
      yield { rgba: Uint8Array.from([13, 42, 72, 0]), delayCentiseconds: 7 }
    })(),
  }
}

test('badge policy chooses the smallest verified candidate, including the original, without treating 80% as a gate', async () => {
  const original = { id: 'original', kind: 'ORIGINAL', bytes: 6_000_000 } as const
  const candidates = [
    { id: 'worse', kind: 'LOSSLESS', bytes: 6_010_000 },
    { id: 'wrong-color', kind: 'LOSSLESS', bytes: 4_500_000 },
    original,
    { id: 'tie', kind: 'LOSSLESS', bytes: 6_000_000 },
  ] satisfies BadgeGifCandidate[]
  const attempted: string[] = []
  const result = await chooseBadgeGifDisplay({
    sourceBytes: original.bytes, candidates, decodedSource: async () => animation(), framePixels: 1, maxFrames: 2,
    decodedCandidate: async candidate => {
      attempted.push(candidate.id)
      return animation(candidate.id === 'wrong-color' ? 2 : 27)
    },
  })
  assert.deepEqual(attempted, ['wrong-color', 'original'])
  assert.equal(result?.candidate.id, 'original')
  assert.equal(result?.meetsTarget, false)
  assert.equal(meetsBadgeGifBytesGoal(4_800_000, 6_000_000), true)
  assert.equal(meetsBadgeGifBytesGoal(4_800_001, 6_000_000), false)
})

test('badge cap is strict at 7,000,000 bytes and never enables resize; generic 5 MB policy stays unchanged', async () => {
  const sourceBytes = 9_000_000
  const candidates = [
    { id: 'boundary', kind: 'LOSSLESS', bytes: 7_000_000 },
    { id: 'under', kind: 'LOSSLESS', bytes: 6_999_999 },
  ] satisfies BadgeGifCandidate[]
  const evaluate = (outputs: BadgeGifCandidate[]) => chooseBadgeGifDisplay({
    sourceBytes, candidates: outputs, decodedSource: async () => animation(),
    decodedCandidate: async () => animation(), framePixels: 1, maxFrames: 2,
  })
  assert.equal((await evaluate(candidates))?.candidate.id, 'under')
  assert.equal((await evaluate(candidates))?.meetsTarget, true)
  assert.equal(await evaluate([candidates[0]]), null)
  assert.equal(gifCompressionPhase(5_000_000), 'LOSSLESS')
  await assert.rejects(verifyGifDisplay(animation(), animation(), 6_999_999, { mode: 'RESIZE',
    policy: 'BADGE_ORIGINAL', framePixels: 1, maxFrames: 2 }), /BADGE_GIF_RESIZE_FORBIDDEN/)
  await assert.rejects(verifyGifDisplay(animation(), animation(), 6_999_999, { mode: 'LOSSLESS',
    framePixels: 1, maxFrames: 2 }), /GIF_DISPLAY_TOO_LARGE/)
})

test('real GIF frame pipe matches independent Sharp compositing and raw timing', async () => {
  const root = await mkdtemp(join(tmpdir(), 'badge-gif-decode-'))
  const input = join(root, 'animation.gif')
  try {
    const width = 40, height = 32, frames = 3
    const pixels = Buffer.alloc(width * height * frames * 4)
    for (let i = 0; i < frames; i++) for (let y = 3; y < 22; y++) for (let x = 2 + i * 5; x < 22 + i * 5; x++) {
      const p = ((i * height + y) * width + x) * 4
      pixels[p + i] = 255
      pixels[p + 3] = 255
    }
    await sharp(pixels, { raw: { width, height: height * frames, channels: 4, pageHeight: height } })
      .gif({ loop: 3, delay: [30, 70, 100], dither: 0, keepDuplicateFrames: true }).toFile(input)
    const budget = { framePixels: 10_000, maxFrames: 8, sourceBytes: 100_000, timeoutMs: 10_000 }
    const gif = await readBadgeGifStructure(input, budget)
    assert.deepEqual([gif.width, gif.height, gif.loop, ...gif.delays], [40, 32, 2, 3, 7, 10])
    assert.equal(gif.bytes, (await readFile(input)).byteLength)
    const reference = await sharp(input, { animated: true, failOn: 'warning' }).ensureAlpha().raw().toBuffer()
    const original: GifAnimation = { width, height, loop: gif.loop, frames: (async function* () {
      const stride = width * height * 4
      for (let i = 0; i < frames; i++) yield {
        delayCentiseconds: gif.delays[i], rgba: reference.subarray(i * stride, (i + 1) * stride),
      }
    })() }
    const result = await verifyGifDisplay(original, decodedBadgeGif(input, ffmpeg.path, gif, budget.timeoutMs), gif.bytes,
      { mode: 'LOSSLESS', policy: 'BADGE_ORIGINAL', framePixels: budget.framePixels, maxFrames: budget.maxFrames })
    assert.deepEqual([result.transparent, result.frames, result.durationCentiseconds], [true, 3, 20])
  } finally {
    await unlink(input).catch(() => {})
    await rmdir(root)
  }
})


test('GIF thumbnail uses the last completed frame and preserves alpha', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'badge-gif-tail-test-'))
  const path = join(dir, 'tail.gif')
  try {
    await sharp(Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 0, 0, 0, 0]),
      { raw: { width: 2, height: 2, channels: 4, pageHeight: 1 } })
      .gif({ delay: [30, 70], loop: 2, keepDuplicateFrames: true, dither: 0 }).toFile(path)
    const poster = await buildBadgeGifPoster(path, ffmpeg.path,
      { framePixels: 100, maxFrames: 8, sourceBytes: 100_000, timeoutMs: 5_000 }, AbortSignal.timeout(12_000))
    const raw = await sharp(poster).ensureAlpha().raw().toBuffer()
    assert.deepEqual(Array.from(raw.subarray(0, 4)), [0, 0, 255, 255])
    assert.equal(raw[7], 0)
  } finally {
    await unlink(path).catch(() => {})
    await rmdir(dir).catch(() => {})
  }
})

test('detail still retains native 512x384 geometry, terminal alpha, and unchanged 192 gallery policy', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'badge-gif-hd-test-'))
  const path = join(dir, 'detail.gif')
  const width=512,height=384,stride=width*height*4
  const rgba=Buffer.alloc(stride*2)
  for(let frame=0;frame<2;frame++)for(let y=0;y<height;y++)for(let x=0;x<width/2;x++){
    const i=frame*stride+(y*width+x)*4
    rgba[i+frame]=255;rgba[i+3]=255
  }
  try {
    await sharp(rgba,{raw:{width,height:height*2,channels:4,pageHeight:height}})
      .gif({delay:[30,70],loop:2,keepDuplicateFrames:true,dither:0}).toFile(path)
    const budget={framePixels:width*height,maxFrames:8,sourceBytes:7_000_000,timeoutMs:5000}
    const signal=AbortSignal.timeout(12000)
    const small=await buildBadgeGifPoster(path,ffmpeg.path,budget,signal)
    const full=await buildBadgeGifDetailPoster(path,ffmpeg.path,budget,signal)
    const a=await sharp(small).metadata(),b=await sharp(full).metadata()
    assert.deepEqual([a.width,a.height,b.width,b.height],[192,144,width,height])
    const raw=await sharp(full).ensureAlpha().raw().toBuffer()
    assert.deepEqual([...raw.subarray(0,4)],[0,255,0,255])
    assert.equal(raw[(width-1)*4+3],0)
  } finally { await unlink(path).catch(()=>{}); await rmdir(dir) }
})
