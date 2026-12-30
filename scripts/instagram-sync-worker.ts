import 'dotenv/config'
import { isAnywhereDoorEnabled } from '@/lib/anywhere-door/config'
import { runInstagramSyncWorkerOnce, type InstagramWorkerResult } from '@/lib/instagram/worker'
import { prisma } from '@/lib/prisma'
import { startVoiceCommentWorker } from '@/lib/voice-comment-worker'
import { startPharmacyRankingWorker } from '@/lib/pharmacy-ranking-worker'
import { startBirthdayRewardWorker } from '@/lib/birthday-reward-worker'
import { isDeploymentDbMaintenanceHeld } from '@/lib/deployment-db-maintenance-hold'
import { runUnlessDeploymentHeld } from '@/lib/instagram/worker-hold'
import { InstagramAdmissionUnavailableError } from '@/lib/instagram/maintenance-protocol'
import { isWebPostVideoProcessorConfigured } from '@/lib/web-post-video-runtime'
import { processOneWebPostVideo } from '@/lib/web-post-video-runner'
import { createWebPostVideoLoop, watchWebPostVideoWork } from '@/lib/web-post-video-wake'
import { fillOneArchivedVideoPoster } from '@/lib/anywhere-door/archived-video-poster-admin'

/**
 * Independent one-shot worker entrypoint. PM2 or a scheduler may invoke this
 * file against the atomic `current` release; it is never called by a page
 * request and is intentionally not started by the Phase 5.1 code gate.
 */
const POSTER_CHECK_INTERVAL_MS = 5 * 60 * 1000
let nextPosterCheck = 0
let stopping = false
const activityGifShutdown=new AbortController()

async function checkHomepageVideoPoster() {
  if (stopping || !isAnywhereDoorEnabled() || Date.now() < nextPosterCheck) return
  // This is the existing worker loop, not a browser request or provider call.
  nextPosterCheck = Date.now() + POSTER_CHECK_INTERVAL_MS
  try {
    const attempt = await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld, () => fillOneArchivedVideoPoster())
    if (!attempt.held && attempt.result.kind === 'done') {
      console.info('[anywhere-door.home-poster]', { status: 'done' })
    }
  } catch (error) {
    if (error instanceof InstagramAdmissionUnavailableError) return
    const reason = error instanceof Error && /^ARCHIVED_POSTER_|^POSTER_VIDEO_/.test(error.message) ? error.message : 'UNAVAILABLE'
    console.warn('[anywhere-door.home-poster]', { status: reason })
  }
}
let wakeCurrentWait: (() => void) | null = null
function requestStop() {
  stopping = true
  activityGifShutdown.abort()
  wakeCurrentWait?.()
}
process.once('SIGTERM', requestStop)
process.once('SIGINT', requestStop)

function waitOrStop(milliseconds: number) {
  if (stopping) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      wakeCurrentWait = null
      resolve()
    }, milliseconds)
    wakeCurrentWait = () => {
      clearTimeout(timer)
      wakeCurrentWait = null
      resolve()
    }
  })
}

async function postVideoStep():Promise<'busy'|'idle'> {
  if (stopping || !isWebPostVideoProcessorConfigured()) return 'idle'
  try {
    const attempt = await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld, processOneWebPostVideo)
    if (attempt.held || ['disabled', 'idle'].includes(attempt.result)) return 'idle'
    console.info('[web-post-video.worker]', { status: attempt.result })
    return 'busy'
  } catch {
    console.warn('[web-post-video.worker]', { status: 'unavailable' })
    return 'idle'
  }
}
const postVideoLoop = createWebPostVideoLoop(async () => {
  const video=await postVideoStep()
  if(video==='busy'||stopping||process.env.ACTIVITY_GIF_ASYNC_ENABLED!=='1')return video
  try{
    const {processOneActivityGifJob}=await import('@/lib/activity-gif-worker')
    const {default:ffmpeg}=await import('@ffmpeg-installer/ffmpeg')
    const attempt=await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld,()=>processOneActivityGifJob(ffmpeg.path,activityGifShutdown.signal))
    if(!attempt.held&&attempt.result!=='idle'){
      console.info('[activity-gif.worker]',{status:attempt.result})
      return 'busy'
    }
  }catch{console.warn('[activity-gif.worker]',{status:'unavailable'})}
  return 'idle'
})
async function main() {
  const stopRanking = startPharmacyRankingWorker()
  const stopVoice = startVoiceCommentWorker()
  const stopBirthday = startBirthdayRewardWorker()
  const stopWatch = watchWebPostVideoWork(postVideoLoop.wake)
  postVideoLoop.wake()
  try {
    while (!stopping) {
      let attempt: { held: true } | { held: false; result: InstagramWorkerResult }
      try {
        attempt = await runUnlessDeploymentHeld(isDeploymentDbMaintenanceHeld, () => runInstagramSyncWorkerOnce())
      } catch (error) {
        if (!(error instanceof InstagramAdmissionUnavailableError)) throw error
        console.info('[instagram-sync-worker]', { status: 'ADMISSION_HELD' })
        await waitOrStop(5000)
        continue
      }
      if (attempt.held) {
        console.info('[instagram-sync-worker]', { status: 'DEPLOYMENT_MAINTENANCE_HOLD' })
        await waitOrStop(5000)
        continue
      }
      const result = attempt.result
      if (result.result?.createdCount) nextPosterCheck = 0
      await checkHomepageVideoPoster()
      console.info('[instagram-sync-worker]', { status: result.status, errorCode: result.errorCode || null })
      const waitMs = result.status === 'SYNC_DISABLED' && !isWebPostVideoProcessorConfigured() ? 15 * 60 * 1000 : 60 * 1000
      await waitOrStop(waitMs)
    }
  } finally {
    stopWatch()
    await postVideoLoop.stop()
    await stopRanking()
    await stopVoice()
    await stopBirthday()
    await prisma.$disconnect()
  }
}

void main().catch((error) => {
  console.error('[instagram-sync-worker.fatal]', error)
  process.exitCode = 1
})
