import ffmpeg from '@ffmpeg-installer/ffmpeg'
import {getWebPostVideoProbe} from './web-post-video-probe-runtime'
import {claimWebPostVideo, finishWebPostVideo, retryWebPostVideo} from './web-post-video-repository'
import {getActiveWebPostVideoPolicy} from './web-post-video-runtime'
import {getPrivatePostVideoStorage} from './web-post-video-storage'
import {cleanupOneWebPostVideo} from './web-post-video-cleanup'
import {processClaimedPostVideo} from './web-post-video-worker'
import {getVideoPostCompressionSettings} from './web-post-video-settings-store'

let nextCleanupAt = 0

export async function processOneWebPostVideo() {
  const ffprobePath = getWebPostVideoProbe()
  if (!ffprobePath) return 'disabled'
  const storage = getPrivatePostVideoStorage()
  if (!storage) return 'disabled'
  if (Date.now() >= nextCleanupAt) {
    nextCleanupAt = Date.now() + 60_000
    const cleanup = await cleanupOneWebPostVideo(storage)
    if (cleanup !== 'idle') return cleanup
  }
  const policy = await getActiveWebPostVideoPolicy('worker')
  if (!policy?.enabled) return 'disabled'
  const row = await claimWebPostVideo()
  if (!row?.leaseToken || !row.leaseUntil) return 'idle'
  const {leaseToken, leaseUntil} = row
  try {
    const compression = await getVideoPostCompressionSettings()
    const committed = await processClaimedPostVideo({...row, leaseToken, leaseUntil}, policy,
      {ffmpeg: ffmpeg.path, ffprobe: ffprobePath, timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 600_000, compression},
      storage, (job, result) => finishWebPostVideo(job.id, job.leaseToken, result, new Date(), compression.original === 'keep'))
    return committed ? 'processed' : 'lease-lost'
  } catch {
    await retryWebPostVideo(row.id, leaseToken, row.attempts)
    return 'retry'
  }
}
