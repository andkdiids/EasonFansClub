import sharp from 'sharp'

export const MAX_DECORATION_UPLOAD_BYTES = 3 * 1024 * 1024
const MAX_SIDE = 1600
const MAX_PIXELS = MAX_SIDE * MAX_SIDE

export async function normalizeDecorationImage(bytes: Buffer) {
  if (!bytes.length || bytes.length > MAX_DECORATION_UPLOAD_BYTES) return
  try {
    const input = sharp(bytes, { animated: true, limitInputPixels: MAX_PIXELS, failOn: 'warning' })
    const meta = await input.metadata()
    if (!(meta.format === 'png' || meta.format === 'webp') || !meta.hasAlpha ||
      !meta.width || !meta.height || meta.width > MAX_SIDE || meta.height > MAX_SIDE || (meta.pages ?? 1) !== 1) return
    // Normalize into one immutable, metadata-free raster; the decoder, not MIME/extension, is authoritative.
    const result = await input.rotate().webp({ quality: 88, alphaQuality: 100 }).toBuffer({ resolveWithObject: true })
    return { bytes: result.data, width: result.info.width, height: result.info.height }
  } catch {
    return
  }
}
