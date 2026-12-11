import sharp from 'sharp'

export const MAX_BADGE_SOURCE_BYTES = 2 * 1024 * 1024
export const BADGE_PREVIEW_WIDTH = 96

function isRaster(buffer: Buffer) {
  return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    || buffer.subarray(0, 6).toString('ascii') === 'GIF89a'
    || buffer.subarray(0, 6).toString('ascii') === 'GIF87a'
    || (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP')
    || (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255)
}

/** First page only, even if the original PNG/WebP contains animation. */
export async function firstFrameBadgePreview(buffer: Buffer) {
  if (buffer.length > MAX_BADGE_SOURCE_BYTES || !isRaster(buffer)) throw new Error('BADGE_RASTER_UNSUPPORTED')
  return sharp(buffer, { animated: false, pages: 1, limitInputPixels: 2048 * 2048, failOn: 'error' })
    .resize(BADGE_PREVIEW_WIDTH, BADGE_PREVIEW_WIDTH, { fit: 'inside', withoutEnlargement: true })
    .webp({ lossless: true })
    .toBuffer()
}

export async function readBoundedBadgeImage(response: Response) {
  const length = Number(response.headers.get('content-length'))
  if (!response.ok || !response.body || length > MAX_BADGE_SOURCE_BYTES) {
    await response.body?.cancel().catch(() => undefined)
    throw new Error('BADGE_SOURCE_UNAVAILABLE')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_BADGE_SOURCE_BYTES) throw new Error('BADGE_SOURCE_TOO_LARGE')
      chunks.push(value)
    }
    return Buffer.concat(chunks, total)
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}
