import ffmpeg from '@ffmpeg-installer/ffmpeg'
import {isAbsolute} from 'node:path'
import {claimWebPostVideo, finishWebPostVideo, retryWebPostVideo} from './web-post-video-repository'
import {getActiveWebPostVideoPolicy} from './web-post-video-runtime'
import {getPrivatePostVideoStorage} from './web-post-video-storage'
import {processClaimedPostVideo} from './web-post-video-worker'

export async function processOneWebPostVideo() {
  const ffprobePath = process.env.WEB_POST_VIDEO_FFPROBE_PATH
  if (!ffprobePath || !isAbsolute(ffprobePath)) return 'disabled'
  const policy = await getActiveWebPostVideoPolicy()
  if (!policy?.enabled) return 'disabled'
  const storage = getPrivatePostVideoStorage()
  if (!storage) return 'disabled'
  const row = await claimWebPostVideo()
  if (!row?.leaseToken || !row.leaseUntil) return 'idle'
  const {leaseToken, leaseUntil} = row
  try {
    const committed = await processClaimedPostVideo({...row, leaseToken, leaseUntil}, policy,
      {ffmpeg: ffmpeg.path, ffprobe: ffprobePath, timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 600_000},
      storage, (job, result) => finishWebPostVideo(job.id, job.leaseToken, result))
    return committed ? 'processed' : 'lease-lost'
  } catch {
    await retryWebPostVideo(row.id, leaseToken, row.attempts)
    return 'retry'
  }
}
