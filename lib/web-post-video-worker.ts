import {createWriteStream} from 'node:fs'
import {lstat, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Transform, type Readable} from 'node:stream'
import {pipeline} from 'node:stream/promises'
import {makePostVideoCover} from './web-post-video-cover'
import {MAX_VIDEO_ENCODE_WINDOW_MS, withProcessedPostVideo, type VideoProcessingMetric} from './web-post-video-processor'
import type {Policy} from './web-post-video-policy'

type Job = Readonly<{
  id: string; leaseToken: string; leaseUntil: Date; rawKey: string; reservedBytes: number
  trimStartMs: number | null; trimEndMs: number | null; coverTimeMs?: number | null
}>
type Output = Readonly<{videoKey: string; coverKey: string; durationMs: number; width: number; height: number; frameRate: number; outputBytes: number}>
type Storage = Readonly<{
  openSource(key: string, expectedBytes: number, signal: AbortSignal): Promise<Readable>
  writePrivate(key: string, localPath: string, size: number, mime: 'video/mp4' | 'image/jpeg' | 'image/webp'): Promise<void>
}>
export type VideoWorkerMetric = VideoProcessingMetric | 'sourceRead' | 'cover' | 'store' | 'commit'
type Tools = Parameters<typeof withProcessedPostVideo>[3]
const idShape = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const safeRemainingMs = 180_000
const networkDeadlineMs = 30_000
// Reserve output probe/cover, provider writes and CAS time. The absolute job
// encoding cutoff (210s) plus the tail window (90s) is below PM2's 360s
// graceful shutdown. It is never extended by a retry inside this attempt.
const encodeLeaseTailMs = 90_000
const maxCoverSize = 512 * 1024

/** Called one job at a time by the worker. All repository and storage writes use the claimed lease. */
export async function processClaimedPostVideo(job: Job, policy: Policy, tools: Tools, storage: Storage,
  publish: (lease: Job, output: Output) => Promise<boolean>, now = () => Date.now(),
  report?: (stage: VideoWorkerMetric, milliseconds: number) => void) {
  async function timed<T>(stage: VideoWorkerMetric, run: () => Promise<T>) {
    const started = performance.now()
    try {return await run()} finally {report?.(stage, performance.now() - started)}
  }
  if (!policy.enabled || !idShape.test(job.id) || !idShape.test(job.leaseToken)
      || job.rawKey !== 'web-post-video/raw/' + job.id
      || !Number.isSafeInteger(job.reservedBytes) || job.reservedBytes < 1 || job.reservedBytes > policy.maxBytes
      || tools.timeoutMs > 30_000 || job.leaseUntil.getTime() - now() < safeRemainingMs) throw new Error('invalid_video_job')
  if ((job.trimStartMs === null) !== (job.trimEndMs === null)) throw new Error('invalid_video_job_trim')
  const selection = job.trimStartMs !== null && job.trimEndMs !== null
    ? {startMs: job.trimStartMs, endMs: job.trimEndMs} : null
  const startedAt = performance.now()
  const remainingEncodeMs = () => Math.min(
    MAX_VIDEO_ENCODE_WINDOW_MS - (performance.now() - startedAt),
    job.leaseUntil.getTime() - now() - encodeLeaseTailMs,
  )
  const temp = await mkdtemp(join(tmpdir(), 'ecfc-video-worker-'))
  const timeout = AbortSignal.timeout(networkDeadlineMs)
  let received = 0
  try {
    const raw = join(temp, 'source.media')
    await timed('sourceRead', async () => {
    const fromStorage = await storage.openSource(job.rawKey, job.reservedBytes, timeout)
    await pipeline(fromStorage, new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        if (received > job.reservedBytes) callback(new Error('video_source_overflow'))
        else callback(null, chunk)
      },
    }), createWriteStream(raw, {flags: 'wx', mode: 0o600}), {signal: timeout})
    })
    if (received !== job.reservedBytes) throw new Error('video_source_incomplete')
    return await withProcessedPostVideo(raw, selection, policy, {
      ...tools, remainingEncodeMs, ...(report ? {onTiming: report} : {}),
    }, async (output, measured) => {
      const prefix = 'web-post-video/ready/' + job.id + '/' + job.leaseToken + '/'
      const cover = join(temp, 'cover.webp')
      await timed('cover', () => makePostVideoCover(output, measured.durationMs, tools.ffmpeg, cover, job.coverTimeMs ?? null))
      const coverFile = await lstat(cover)
      if (!coverFile.isFile() || coverFile.size < 1 || coverFile.size > maxCoverSize) throw new Error('invalid_video_cover')
      if (job.leaseUntil.getTime() - now() < 30_000) return false
      const videoKey = prefix + 'video.mp4'
      const coverKey = prefix + 'cover.webp'
      await timed('store', async () => {
        await storage.writePrivate(videoKey, output, measured.bytes, 'video/mp4')
        await storage.writePrivate(coverKey, cover, coverFile.size, 'image/webp')
      })
      // A failed/ambiguous DB acknowledgement must not delete a committed rendition. Only
      // a storage reconciliation job may clean attempt-specific keys that the database did not retain.
      return timed('commit', () => publish(job, {videoKey, coverKey, durationMs: measured.durationMs, width: measured.width,
        height: measured.height, frameRate: measured.frameRate, outputBytes: measured.bytes}))
    })
  } finally {
    await rm(temp, {force: true, recursive: true})
  }
}
