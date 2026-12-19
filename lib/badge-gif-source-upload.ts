import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { BADGE_GIF_MAX_SOURCE_BYTES } from './badge-gif-private-storage'

export class BadgeGifUploadError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code) }
}

export async function spoolBadgeGifSource(request: Request, path: string, maxBytes = BADGE_GIF_MAX_SOURCE_BYTES) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > BADGE_GIF_MAX_SOURCE_BYTES) throw new Error('INVALID_BADGE_GIF_UPLOAD_BUDGET')
  if (!request.body || request.headers.get('content-type')?.toLowerCase() !== 'image/gif') {
    throw new BadgeGifUploadError(415, 'BADGE_GIF_REQUIRED')
  }
  const declared = request.headers.get('content-length')
  if (declared !== null && (!/^\d+$/.test(declared) || !Number.isSafeInteger(Number(declared)) || Number(declared) > maxBytes)) {
    throw new BadgeGifUploadError(413, 'BADGE_GIF_SOURCE_BUDGET')
  }
  const signature = Buffer.alloc(6)
  const hash = createHash('sha256')
  let bytes = 0
  const tally = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      const before = bytes
      bytes += chunk.byteLength
      if (bytes > maxBytes) return done(new BadgeGifUploadError(413, 'BADGE_GIF_SOURCE_BUDGET'))
      if (before < signature.length) {
        chunk.copy(signature, before, 0, Math.min(signature.length - before, chunk.length))
        if (bytes >= signature.length && !['GIF87a', 'GIF89a'].includes(signature.toString('ascii'))) {
          return done(new BadgeGifUploadError(422, 'BADGE_GIF_SIGNATURE_INVALID'))
        }
      }
      hash.update(chunk)
      done(null, chunk)
    },
  })
  await pipeline(
    Readable.fromWeb(request.body as Parameters<typeof Readable.fromWeb>[0], { highWaterMark: 64 * 1024 }),
    tally, createWriteStream(path, { flags: 'wx', mode: 0o600 }),
    { signal: AbortSignal.any([request.signal, AbortSignal.timeout(90_000)]) },
  )
  if (bytes < 14 || (declared !== null && Number(declared) !== bytes)) throw new BadgeGifUploadError(422, 'BADGE_GIF_SOURCE_INCOMPLETE')
  return { bytes, sha256: hash.digest('hex') }
}
