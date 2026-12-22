import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { lstat, mkdtemp, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import {
  badgeGifPosterKey, badgeGifPrivateDisplayKey, canPublishBadgeGifDetailPoster, claimBadgeGifJob, closeAbandonedBadgeGifJob,
  finishBadgeGifJobFailure, markBadgeGifVerified, renewBadgeGifLease,
} from './badge-gif-jobs'
import { badgeGifPublicDetailPosterKey } from './badge-gif-public-display'
import { BADGE_GIF_MAX_SOURCE_BYTES } from './badge-gif-source-disk'
import { InvalidBadgeGifSource, processBadgeGifSpool } from './badge-gif-processor'

type Storage = {
  openSource: (key: string, bytes: number, signal: AbortSignal) => Promise<Readable>
  storeDisplay: (key: string, path: string, bytes: number) => Promise<void>
  storePoster: (key: string, bytes: Buffer) => Promise<unknown>
}
type Tools = { ffmpeg: string; gifsicle?: string }
const budget = { sourceBytes: BADGE_GIF_MAX_SOURCE_BYTES, framePixels: 4_194_304, maxFrames: 500, timeoutMs: 30_000 }

export async function writeVerifiedBadgeGifSource(body: Readable, path: string, expectedBytes: number, digest: string, signal: AbortSignal) {
  const hash = createHash('sha256')
  let count = 0
  const tally = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      count += chunk.length
      if (count > expectedBytes) return done(new InvalidBadgeGifSource())
      hash.update(chunk)
      done(null, chunk)
    },
  })
  await pipeline(body, tally, createWriteStream(path, { flags: 'wx', mode: 0o600 }), { signal })
  if (count !== expectedBytes || hash.digest('hex') !== digest) throw new InvalidBadgeGifSource()
}

/** One isolated processing attempt. Uploading or verifying never updates Badge itself. */
export async function processOneBadgeGifJob(storage: Storage, tools: Tools, shutdown: AbortSignal) {
  if (shutdown.aborted) return 'stopping'
  if (await closeAbandonedBadgeGifJob()) return 'lease-exhausted'
  const job = await claimBadgeGifJob()
  if (!job) return 'idle'
  const ffmpeg = await lstat(tools.ffmpeg).catch(() => null)
  if (!ffmpeg?.isFile()) {
    await finishBadgeGifJobFailure(job.id, job.leaseToken, job.attempts, 'WORKER_TEMPORARY_ERROR')
    return 'retry'
  }
  const lease = new AbortController()
  const signal = AbortSignal.any([lease.signal, shutdown])
  let pendingHeartbeat: Promise<void> | null = null
  const timer = setInterval(() => {
    if (signal.aborted || pendingHeartbeat) return
    pendingHeartbeat = renewBadgeGifLease(job.id, job.leaseToken)
      .then(owned => { if (!owned) lease.abort() })
      .catch(() => { lease.abort() })
      .finally(() => { pendingHeartbeat = null })
  }, 20_000)
  let dir: string | null = null
  try {
    if (!job.sourceSha256 || job.sourceBytes <= 0 || job.sourceBytes > budget.sourceBytes) throw new InvalidBadgeGifSource()
    dir = await mkdtemp(join(tmpdir(), 'badge-gif-worker-'))
    const sourcePath = join(dir, 'source.gif')
    const sourceSignal = AbortSignal.any([signal, AbortSignal.timeout(45_000)])
    const body = await storage.openSource(job.sourceKey, job.sourceBytes, sourceSignal)
    await writeVerifiedBadgeGifSource(body, sourcePath, job.sourceBytes, job.sourceSha256, sourceSignal)
    const result = await processBadgeGifSpool(dir, tools, budget, signal)
    if (!result) {
      await finishBadgeGifJobFailure(job.id, job.leaseToken, job.attempts, 'NO_ELIGIBLE_LOSSLESS_OUTPUT')
      return 'no-eligible-output'
    }
    signal.throwIfAborted()
    await storage.storeDisplay(badgeGifPrivateDisplayKey(job.id, job.leaseToken), result.path, result.proof.displayBytes)
    signal.throwIfAborted()
    await storage.storePoster(badgeGifPosterKey(job.id, job.leaseToken), result.poster)
    signal.throwIfAborted()
    // The optional detail still cannot fail or invalidate an otherwise verified
    // GIF/upload. It never replaces the 192px icon or the verified motion bytes.
    const detailKey = badgeGifPublicDetailPosterKey(badgeGifPrivateDisplayKey(job.id, job.leaseToken), job.id)
    if (detailKey && result.detailPoster) {
      try {
        if (await canPublishBadgeGifDetailPoster(job.targetBadgeId)) await storage.storePoster(detailKey, result.detailPoster)
      } catch { /* separately backfillable; no new worker database grant */ }
    }
    signal.throwIfAborted()
    // Object generation paths are lease-bound. If acknowledgement is ambiguous,
    // leave them unreachable rather than deleting a possibly committed asset.
    return await markBadgeGifVerified(job.id, job.leaseToken, result.proof) ? 'ready' : 'lease-lost'
  } catch (error) {
    if (lease.signal.aborted) return 'lease-lost'
    await finishBadgeGifJobFailure(job.id, job.leaseToken, job.attempts,
      error instanceof InvalidBadgeGifSource ? 'INVALID_SOURCE' : 'WORKER_TEMPORARY_ERROR')
    return error instanceof InvalidBadgeGifSource ? 'invalid-source' : 'retry'
  } finally {
    clearInterval(timer)
    if (pendingHeartbeat) await pendingHeartbeat
    if (dir) {
      const scratch = dir
      await Promise.all(['source.gif', 'lossless-1.gif', 'lossless-2.gif', 'lossless-3.gif'].map(name => unlink(join(scratch, name)).catch(() => {})))
      await rmdir(scratch).catch(() => {})
    }
  }
}
