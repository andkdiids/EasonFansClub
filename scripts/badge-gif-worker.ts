import 'dotenv/config'
import { isAbsolute } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import { requestBadgeGifGrant } from '@/lib/badge-gif-grant'
import { createBadgeGifWorkerStorage } from '@/lib/badge-gif-private-storage'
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
  const storage = createBadgeGifWorkerStorage()
  const gifsicle = process.env.BADGE_GIF_GIFSICLE_PATH?.trim()
  if (!gifsicle || !isAbsolute(gifsicle)) throw new Error('BADGE_GIF_WORKER_UNCONFIGURED')
  while (!shutdown.signal.aborted) {
    try {
      const attempt = await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld, () =>
        requestBadgeGifGrant('worker').then(() => processOneBadgeGifJob({ ...storage, storePoster: (key, body) => uploadSiteImage({ key, body, contentType: 'image/webp' }) },
          { ffmpeg: ffmpeg.path, gifsicle }, shutdown.signal)))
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
