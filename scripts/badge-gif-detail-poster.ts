/** Produce a separate immutable detail still for one public, attached, verified
 * GIF. Never mutates a Badge, source GIF, display GIF, icon, or DB row.
 * Dry run by default. The exact badge/asset must still be current at upload. */
import 'dotenv/config'
import { createHash } from 'node:crypto'
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { buildBadgeGifDetailPoster } from '@/lib/badge-gif-processor'
import { badgeGifPublicDetailPosterKey, badgeGifPublicDisplayKey } from '@/lib/badge-gif-public-display'
import { BADGE_GIF_DISPLAY_LIMIT_BYTES } from '@/lib/gif-display-verification'
import { buildPublicMediaUrl } from '@/lib/media-url'
import { prisma } from '@/lib/prisma'
import { uploadSiteImage } from '@/lib/site-media-storage'
import { headCosObject } from '@/lib/tencent-cos'

const budget = { sourceBytes: BADGE_GIF_DISPLAY_LIMIT_BYTES, framePixels: 4_194_304, maxFrames: 500, timeoutMs: 30_000 }
const badgeIdPattern = /^[a-zA-Z0-9_-]{1,191}$/
const digestPattern = /^[a-f0-9]{64}$/
const select = { isEnabled: true, isActive: true, visibility: true, updatedAt: true, motionAssetId: true,
  MotionAsset: { select: { id: true, state: true, verifiedAt: true, displayKey: true, displayBytes: true, displaySha256: true } } } as const

async function main() {
  const [badgeId, mode, ...extra] = process.argv.slice(2)
  if (!badgeId || !badgeIdPattern.test(badgeId) || extra.length || (mode && mode !== '--apply')) {
    throw new Error('Usage: badge-gif-detail-poster <badgeId> [--apply]')
  }
  const badge = await prisma.badge.findUnique({ where: { id: badgeId }, select })
  const asset = badge?.MotionAsset
  if (!badge?.isEnabled || !badge.isActive || badge.visibility !== 'PUBLIC' || asset?.state !== 'READY' || !asset.verifiedAt ||
    !asset.displayKey || !asset.displaySha256 || !digestPattern.test(asset.displaySha256) ||
    !asset.displayBytes || asset.displayBytes < 1 || asset.displayBytes >= BADGE_GIF_DISPLAY_LIMIT_BYTES) {
    console.info('SKIPPED_NOT_PUBLIC_READY_GIF')
    return
  }
  const displayKey = badgeGifPublicDisplayKey(asset.displayKey, asset.id)
  const detailKey = badgeGifPublicDetailPosterKey(asset.displayKey, asset.id)
  if (!displayKey || !detailKey) throw new Error('BADGE_GIF_DISPLAY_KEY_INVALID')
  const signal = AbortSignal.timeout(90_000)
  // Do not overwrite an existing immutable derivative. A transient access error
  // is not proof of absence. Use exact public URLs, never a user supplied URL.
  if (await headCosObject(detailKey)) { console.info('DETAIL_POSTER_ALREADY_EXISTS'); return }
  const response = await fetch(buildPublicMediaUrl(displayKey), { cache: 'no-store', redirect: 'error', signal })
  if (!response.ok || !response.body) throw new Error('BADGE_GIF_VERIFIED_DISPLAY_UNAVAILABLE')
  const bytes = Buffer.alloc(asset.displayBytes)
  let received = 0
  const reader = response.body.getReader()
  let complete = false
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) { complete = true; break }
      if (received + value.length > asset.displayBytes) throw new Error('BADGE_GIF_DISPLAY_SIZE_MISMATCH')
      bytes.set(value, received); received += value.length
    }
  } finally {
    if (!complete) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  if (received !== asset.displayBytes || createHash('sha256').update(bytes).digest('hex') !== asset.displaySha256) {
    throw new Error('BADGE_GIF_DISPLAY_DIGEST_MISMATCH')
  }
  const dir = await mkdtemp(join(tmpdir(), 'badge-gif-detail-'))
  const path = join(dir, 'verified.gif')
  try {
    await writeFile(path, bytes, { flag: 'wx', mode: 0o600 })
    const poster = await buildBadgeGifDetailPoster(path, ffmpeg.path, budget, signal)
    if (mode !== '--apply') { console.info('READY_TO_CREATE_DETAIL_POSTER', { bytes: poster.byteLength }); return }
    // Reconfirm an unchanged, public, READY attachment before any media write.
    const current = await prisma.badge.findUnique({ where: { id: badgeId }, select })
    if (JSON.stringify(current) !== JSON.stringify(badge)) { console.info('SKIPPED_CONCURRENT_CHANGE'); return }
    if (await headCosObject(detailKey)) { console.info('DETAIL_POSTER_ALREADY_EXISTS'); return }
    await uploadSiteImage({ key: detailKey, body: poster, contentType: 'image/webp' })
    console.info('DETAIL_POSTER_CREATED', { bytes: poster.byteLength })
  } finally {
    await unlink(path).catch(() => {})
    await rmdir(dir).catch(() => {})
  }
}

void main().catch(() => {
  console.error('BADGE_GIF_DETAIL_POSTER_FAILED')
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
