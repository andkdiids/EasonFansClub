import { createHash } from 'node:crypto'
import sharp from 'sharp'

const MAX_SOURCE_EDGE = 200
const MAX_PREVIEW_EDGE = 480
export const MAX_THUMBNAIL_BYTES = 256 * 1024
const ID = /^[A-Za-z0-9_-]{1,191}$/
const DIGEST = /^[a-f0-9]{64}$/
const PREFIX = 'studio-thumb:v1:'

export type RejectReason = 'missing-original' | 'invalid-grid' | 'invalid-color'
type Pixels = { ok: true; width: number; height: number; data: Buffer } | { ok: false; reason: RejectReason }

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

export function readStudioThumbnailSource(source: unknown): Pixels {
  const dto = object(source)
  const pattern = object(dto?.pattern)
  if (!pattern || dto?.tool !== 'beads' || (dto.version !== 1 && dto.version !== 2)) return { ok: false, reason: 'missing-original' }
  const { width, height, palette, cells } = pattern
  if (typeof width !== 'number' || typeof height !== 'number' ||
    !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > MAX_SOURCE_EDGE || height > MAX_SOURCE_EDGE ||
    !Array.isArray(cells) || cells.length !== width * height || !Array.isArray(palette) || !palette.length || palette.length > 221) return { ok: false, reason: 'invalid-grid' }
  const colors = palette.map((entry) => {
    const value = object(entry)?.hex
    if (typeof value !== 'string') return null
    const color = value.trim()
    if (!/^#(?:[a-f0-9]{3}|[a-f0-9]{6})$/i.test(color)) return null
    return Buffer.from(color.length === 4 ? [...color.slice(1)].map((char) => char.repeat(2)).join('') : color.slice(1), 'hex')
  })
  const data = Buffer.alloc(width * height * 4)
  for (let index = 0; index < cells.length; index++) {
    const cell = cells[index]
    if (cell === -1) continue
    if (!Number.isInteger(cell) || cell < 0 || cell >= colors.length) return { ok: false, reason: 'invalid-grid' }
    const rgb = colors[cell]
    if (!rgb) return { ok: false, reason: 'invalid-color' }
    rgb.copy(data, index * 4)
    data[index * 4 + 3] = 255
  }
  return { ok: true, width, height, data }
}

export function sha256(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex')
}

export function sourceDigest(pixels: Extract<Pixels, { ok: true }>) {
  return createHash('sha256').update(pixels.width + 'x' + pixels.height + ':').update(pixels.data).digest('hex')
}

export function parseThumbnailMarker(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith(PREFIX)) return null
  const digest = value.slice(PREFIX.length)
  return DIGEST.test(digest) ? digest : null
}

export function privateThumbnailSource(projectId: string, marker: string | null) {
  const digest = parseThumbnailMarker(marker)
  return digest && ID.test(projectId) ? '/api/studio/projects/' + projectId + '/thumbnail?v=' + digest : null
}

export function thumbnailObjectKey(ownerId: string, projectId: string, digest: string) {
  if (!ID.test(ownerId) || !ID.test(projectId) || !DIGEST.test(digest)) return null
  return 'studio-private-thumbnails/v1/' + ownerId + '/' + projectId + '/' + digest + '.webp'
}

export function thumbnailMarker(digest: string) {
  if (!DIGEST.test(digest)) throw Error('invalid thumbnail digest')
  return PREFIX + digest
}

export async function renderStudioThumbnail(source: Extract<Pixels, { ok: true }>) {
  const scale = Math.floor(MAX_PREVIEW_EDGE / Math.max(source.width, source.height))
  const bytes = await sharp(source.data, { raw: { width: source.width, height: source.height, channels: 4 } })
    .resize(source.width * scale, source.height * scale, { kernel: 'nearest' })
    .webp({ lossless: true, effort: 3 })
    .toBuffer()
  if (bytes.length === 0 || bytes.length > MAX_THUMBNAIL_BYTES) throw Error('thumbnail size invalid')
  return { bytes, digest: sha256(bytes) }
}

export function isStudioThumbnailDigest(value: string | null): value is string {
  return typeof value === 'string' && DIGEST.test(value)
}

export function isStudioThumbnailId(value: string): boolean {
  return ID.test(value)
}
