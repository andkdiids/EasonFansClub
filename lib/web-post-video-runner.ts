import {expediteReadyWebVideoSubmission, reconcileOneWebVideoSubmission} from './web-post-video-reconcile'

let nextSubmissionScanAt = 0

import ffmpeg from '@ffmpeg-installer/ffmpeg'
import {getWebPostVideoProbe} from './web-post-video-probe-runtime'
import {claimWebPostVideo, deferDisabledWebPostVideo, finishWebPostVideo, retryWebPostVideo} from './web-post-video-repository'
import {getActiveWebPostVideoPolicy, getWebPostVideoWorkerScope} from './web-post-video-runtime'
import {getPrivatePostVideoStorage} from './web-post-video-storage'
import {cleanupOneWebPostVideo} from './web-post-video-cleanup'
import {processClaimedPostVideo, type VideoWorkerMetric} from './web-post-video-worker'
import {getVideoPostCompressionSettings} from './web-post-video-settings-store'
import {checkFinalOutput} from './web-post-video-policy'

let nextCleanupAt = 0

export async function processOneWebPostVideo() {
  if (Date.now() >= nextSubmissionScanAt) {
    nextSubmissionScanAt = Date.now() + 1_000
    await reconcileOneWebVideoSubmission().catch((error: unknown) => {
      console.error('[web-post-video.handoff]', error instanceof Error ? error.name : 'UnknownError')
    })
  }
  const ffprobePath = getWebPostVideoProbe()
  if (!ffprobePath) return 'disabled'
  const storage = getPrivatePostVideoStorage()
  if (!storage) return 'disabled'
  if (Date.now() >= nextCleanupAt) {
    nextCleanupAt = Date.now() + 60_000
    const cleanup = await cleanupOneWebPostVideo(storage)
    if (cleanup !== 'idle') return cleanup
  }
  const scope = await getWebPostVideoWorkerScope()
  if (!scope) return 'disabled'
  const row = await claimWebPostVideo(new Date(),scope.ownerId)
  if (!row?.leaseToken || !row.leaseUntil) return 'idle'
  const {leaseToken, leaseUntil} = row
  const runnableWaitMs = Math.max(0, Date.now() - row.nextAttemptAt.getTime())
  const timings: Partial<Record<VideoWorkerMetric, number>> = {}
  const attempts: Partial<Record<VideoWorkerMetric, number>> = {}
  let outcome = 'retry'
  let disabledDuringJob = false
  try {
    const policy = await getActiveWebPostVideoPolicy({userId: row.ownerId})
    if (!policy?.enabled) {
      await deferDisabledWebPostVideo(row.id,leaseToken,row.attempts)
      outcome = 'deferred'
      return outcome
    }
    const compression = await getVideoPostCompressionSettings()
    const committed = await processClaimedPostVideo({...row, leaseToken, leaseUntil}, policy,
      {ffmpeg: ffmpeg.path, ffprobe: ffprobePath, timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 600_000, compression},
      storage, async (job, result) => {
        // Recheck the current role/settings before storing the ready association.
        // Post submission and reconciliation check the owner again.
        const currentPolicy = await getActiveWebPostVideoPolicy({userId: row.ownerId})
        if (!currentPolicy?.enabled) {
          disabledDuringJob = await deferDisabledWebPostVideo(row.id,leaseToken,row.attempts)
          return false
        }
        checkFinalOutput({...result, bytes: result.outputBytes}, currentPolicy)
        return finishWebPostVideo(job.id, job.leaseToken, result, new Date(), compression.original === 'keep')
      },
      undefined, (stage, elapsed) => { timings[stage] = (timings[stage] ?? 0) + Math.round(elapsed); attempts[stage] = (attempts[stage] ?? 0) + 1 })
    outcome = committed ? 'processed' : disabledDuringJob ? 'deferred' : 'lease-lost'
    if (committed) {
      await expediteReadyWebVideoSubmission(row.id).catch((error: unknown) => {
        console.warn('[web-post-video.ready-wake]', error instanceof Error ? error.name : 'UnknownError')
      })
    }
    return outcome
  } catch {
    await retryWebPostVideo(row.id, leaseToken, row.attempts)
    return 'retry'
  } finally {
    console.info('[web-post-video.timing]', {outcome, runnableWaitMs, sourceBytes: row.reservedBytes, durationsMs: timings, attempts})
  }
}
