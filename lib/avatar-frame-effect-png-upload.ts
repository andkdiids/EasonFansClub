import { createWriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { Readable, Transform, type ReadableOptions } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import sharp from 'sharp'

export class FrameEffectPngUploadError extends Error {
  constructor(readonly status: number, message: string) { super(message) }
}

const sizeProtection = () => numberEnv('AVATAR_FRAME_EFFECT_PNG_SPOOL_BYTES', 128 * 1024 * 1024, 512 * 1024 * 1024)
const pixelProtection = () => numberEnv('AVATAR_FRAME_EFFECT_PNG_DECODE_PIXELS', 32_000_000, 64_000_000)
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function numberEnv(name: string, fallback: number, ceiling: number) {
  const value = Number(process.env[name])
  return Number.isSafeInteger(value) && value > 0 && value <= ceiling ? value : fallback
}

export async function spoolFrameEffectPng(request: Request, path: string) {
  if (!request.body || request.headers.get('content-type')?.toLowerCase() !== 'image/png') {
    throw new FrameEffectPngUploadError(415, '请选择 PNG 特效文件')
  }
  const max = sizeProtection()
  const declared = request.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > max)) {
    throw new FrameEffectPngUploadError(413, '上传达到服务器当前资源保护阈值')
  }
  let bytes = 0
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length
      if (bytes > max) callback(new FrameEffectPngUploadError(413, '上传达到服务器当前资源保护阈值'))
      else callback(null, chunk)
    },
  })
  const body = request.body as unknown as Parameters<typeof Readable.fromWeb>[0]
  const opts: ReadableOptions = { highWaterMark: 64 * 1024 }
  await pipeline(Readable.fromWeb(body, opts), counter, createWriteStream(path, { flags: 'wx' }), {
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]),
  })
  if (!bytes || (declared !== null && Number(declared) !== bytes)) throw new FrameEffectPngUploadError(422, 'PNG 文件不完整')
  return bytes
}

export async function inspectFrameEffectPng(path: string, bytes: number) {
  const invalid = () => new FrameEffectPngUploadError(422, 'PNG 文件无效、损坏或包含动画')
  const file = await open(path, 'r')
  try {
    const header = Buffer.alloc(24)
    if ((await file.read(header, 0, header.length, 0)).bytesRead !== header.length ||
        !header.subarray(0, 8).equals(pngSignature) || header.readUInt32BE(8) !== 13 ||
        header.toString('ascii', 12, 16) !== 'IHDR') throw invalid()
    const width = header.readUInt32BE(16)
    const height = header.readUInt32BE(20)
    const pixelLimit = pixelProtection()
    if (!width || !height || width > pixelLimit / height) {
      throw new FrameEffectPngUploadError(413, '解码达到服务器当前资源保护阈值')
    }
    const chunk = Buffer.alloc(8)
    let position = 8
    let end = false
    for (let seen = 0; position < bytes && seen < 100_000; seen++) {
      if ((await file.read(chunk, 0, 8, position)).bytesRead !== 8) throw invalid()
      const length = chunk.readUInt32BE(0)
      const kind = chunk.toString('ascii', 4, 8)
      position += 12 + length
      if (position > bytes || kind === 'acTL' || kind === 'fcTL' || kind === 'fdAT') throw invalid()
      if (kind === 'IEND') {
        end = length === 0 && position === bytes
        break
      }
    }
    if (!end) throw invalid()
    try {
      const image = sharp(path, { failOn: 'warning', limitInputPixels: pixelLimit, sequentialRead: true }).timeout({ seconds: 20 })
      const dimensions = await image.metadata()
      if (dimensions.format !== 'png' || dimensions.width !== width || dimensions.height !== height) throw invalid()
      // Single channel only; retain the complete source canvas in storage.
      const alpha = await image.toColourspace('srgb').ensureAlpha().extractChannel('alpha').raw().toBuffer()
      if (alpha.length !== width * height) throw invalid()
      let left = width, top = height, right = -1, bottom = -1, hasTransparentPixels = false
      for (let y = 0, index = 0; y < height; y++) for (let x = 0; x < width; x++, index++) {
        const a = alpha[index]
        if (a !== 255) hasTransparentPixels = true
        if (a === 0) continue
        if (x < left) left = x
        if (x > right) right = x
        if (y < top) top = y
        bottom = y
      }
      return {
        width, height, hasTransparentPixels,
        alphaBounds: right < 0 ? null : { left, top, width: right - left + 1, height: bottom - top + 1 },
      }
    } catch {
      throw invalid()
    }
  } finally {
    await file.close()
  }
}
