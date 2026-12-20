import 'dotenv/config'
import { isAbsolute } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { lstat, readFile } from 'node:fs/promises'
import { BADGE_GIF_DISPLAY_LIMIT_BYTES } from '@/lib/gif-display-verification'
import { badgeGifPublicDisplayKey } from '@/lib/badge-gif-public-display'
import { createBadgeGifSourceDisk } from '@/lib/badge-gif-source-disk'
import { processOneBadgeGifJob } from '@/lib/badge-gif-worker'
import { isDeploymentDbMaintenanceHeld } from '@/lib/deployment-db-maintenance-hold'
import { runUnlessDeploymentHeld } from '@/lib/instagram/worker-hold'
import { prisma } from '@/lib/prisma'
import { uploadSiteImage } from '@/lib/site-media-storage'

const shutdown = new AbortController()
process.once('SIGINT', () => shutdown.abort())
process.once('SIGTERM', () => shutdown.abort())

async function main() {
  // The normal Web and Instagram workers never start this entry point.
  if (process.env.BADGE_GIF_WORKER_ENABLED !== '1') return
  const storage = createBadgeGifSourceDisk()
  const gifsicle = process.env.BADGE_GIF_GIFSICLE_PATH?.trim()
  if (!storage || !gifsicle || !isAbsolute(gifsicle)) throw new Error('BADGE_GIF_WORKER_UNCONFIGURED')
  while (!shutdown.signal.aborted) {
    try {
      const attempt = await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld, () =>
        processOneBadgeGifJob({
          openSource: storage.openSource,
          storePoster: (key, body) => uploadSiteImage({ key, body, contentType: 'image/webp' }),
          async storeDisplay(key, path, bytes) {
            const publicKey = badgeGifPublicDisplayKey(key)
            if (!publicKey || !Number.isSafeInteger(bytes) || bytes < 1 || bytes >= BADGE_GIF_DISPLAY_LIMIT_BYTES) throw Error('BADGE_GIF_DISPLAY_STORAGE_INVALID')
            const stat = await lstat(path)
            if (!stat.isFile() || stat.size !== bytes) throw Error('BADGE_GIF_DISPLAY_STORAGE_INVALID')
            const body = await readFile(path)
            if (body.length !== bytes) throw Error('BADGE_GIF_DISPLAY_STORAGE_INVALID')
            await uploadSiteImage({ key: publicKey, body, contentType: 'image/gif' })
          },
        }, { ffmpeg: ffmpeg.path, gifsicle }, shutdown.signal))
      if (!attempt.held && attempt.result !== 'idle') console.info('[badge-gif.worker]', { outcome: attempt.result })
    } catch {
      console.warn('[badge-gif.worker]', { outcome: 'unavailable' })
    }
    await wait(4000, undefined, { signal: shutdown.signal }).catch(() => {})
  }
}

void main()
  .catch(() => {
    console.error('[badge-gif.worker]', { outcome: 'configuration-invalid' })
    process.exitCode = 1
  })
  .finally(() => { void prisma.$disconnect() })
