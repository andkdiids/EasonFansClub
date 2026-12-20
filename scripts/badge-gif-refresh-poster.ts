/** Refresh only one exact, currently attached GIF poster. Dry-run unless --apply. */
import 'dotenv/config'
import { createHash } from 'node:crypto'
import { mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { buildBadgeGifPoster } from '@/lib/badge-gif-processor'
import { BADGE_GIF_MAX_SOURCE_BYTES, createBadgeGifSourceDisk } from '@/lib/badge-gif-source-disk'
import { badgeGifPosterKey } from '@/lib/badge-gif-jobs'
import { writeVerifiedBadgeGifSource } from '@/lib/badge-gif-worker'
import { lockBadgeForMutation } from '@/lib/badge-service'
import { buildPublicMediaUrl, toStoredMediaUrl } from '@/lib/media-url'
import { prisma } from '@/lib/prisma'
import { uploadSiteImage } from '@/lib/site-media-storage'

const budget = { sourceBytes: BADGE_GIF_MAX_SOURCE_BYTES, framePixels: 4_194_304, maxFrames: 500, timeoutMs: 30_000 }
const assetKeyPattern = /^[a-f0-9-]{36}\.webp$/
const storedPoster = (key: string) => toStoredMediaUrl(buildPublicMediaUrl(key))

async function main() {
  const [badgeId, mode, ...extra] = process.argv.slice(2)
  if (!badgeId || !/^[a-zA-Z0-9_-]{1,191}$/.test(badgeId) || extra.length || (mode && mode !== '--apply')) {
    throw new Error('Usage: badge-gif-refresh-poster <badgeId> [--apply]')
  }
  const storage = createBadgeGifSourceDisk()
  if (!storage) throw new Error('BADGE_GIF_SOURCE_STORAGE_UNAVAILABLE')
  const badge = await prisma.badge.findUnique({ where: { id: badgeId }, select: {
    iconUrl: true, motionAssetId: true, updatedAt: true, MotionAsset: {
      select: { id: true, state: true, verifiedAt: true, posterKey: true, sourceKey: true, sourceBytes: true, sourceSha256: true },
    },
  } })
  const asset = badge?.MotionAsset
  const prefix = 'badges/motion-posters/' + asset?.id + '/'
  if (!badge || !asset || asset.state !== 'READY' || !asset.verifiedAt || !asset.sourceSha256 || !asset.posterKey?.startsWith(prefix) ||
      !assetKeyPattern.test(asset.posterKey.slice(prefix.length)) || badge.iconUrl !== storedPoster(asset.posterKey)) {
    console.info('SKIPPED_NOT_CURRENT_GIF_POSTER')
    return
  }
  const dir = await mkdtemp(join(tmpdir(), 'badge-gif-cover-'))
  const path = join(dir, 'source.gif')
  try {
    const signal = AbortSignal.timeout(60_000)
    const body = await storage.openSource(asset.sourceKey, asset.sourceBytes, signal)
    await writeVerifiedBadgeGifSource(body, path, asset.sourceBytes, asset.sourceSha256, signal)
    const poster = await buildBadgeGifPoster(path, ffmpeg.path, budget, signal)
    const hex = createHash('sha256').update('badge-gif-poster-tail-v1:').update(poster).digest('hex')
    const token = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join('-')
    const key = badgeGifPosterKey(asset.id, token)
    if (asset.posterKey === key) { console.info('ALREADY_CURRENT'); return }
    if (mode !== '--apply') { console.info('READY_TO_REFRESH', { posterBytes: poster.byteLength }); return }
    await uploadSiteImage({ key, body: poster, contentType: 'image/webp' })
    const applied = await prisma.$transaction(async tx => {
      await lockBadgeForMutation(tx, badgeId)
      const current = await tx.badge.findUniqueOrThrow({ where: { id: badgeId },
        select: { iconUrl: true, motionAssetId: true, updatedAt: true } })
      if (current.iconUrl !== badge.iconUrl || current.motionAssetId !== asset.id ||
          current.updatedAt.getTime() !== badge.updatedAt.getTime()) return false
      const changed = await tx.badgeGifAsset.updateMany({ where: { id: asset.id, state: 'READY', posterKey: asset.posterKey,
        verifiedAt: asset.verifiedAt, sourceSha256: asset.sourceSha256 }, data: { posterKey: key } })
      if (changed.count !== 1) return false
      await tx.badge.update({ where: { id: badgeId }, data: { iconUrl: storedPoster(key) } })
      return true
    })
    console.info(applied ? 'POSTER_REFRESHED' : 'SKIPPED_CONCURRENT_CHANGE')
  } finally {
    await unlink(path).catch(() => {})
    await rmdir(dir).catch(() => {})
  }
}

void main().catch(() => {
  console.error('BADGE_GIF_POSTER_REFRESH_FAILED')
  process.exitCode = 1
}).finally(() => prisma.$disconnect())
