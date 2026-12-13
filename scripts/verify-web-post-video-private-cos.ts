import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {lstat, readFile} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import {buildVideoPartPermit} from '../lib/web-post-video-part-permit'
import {createVideoPartPlan, getVideoPartSize, validateVideoStorageParts} from '../lib/web-post-video-parts'
import {getPrivatePostVideoStorage} from '../lib/web-post-video-storage'
import {processClaimedPostVideo} from '../lib/web-post-video-worker'

const MAX_FIXTURE_BYTES = 16 * 1024 * 1024
const CUTOFF_MS = 15_000
const TEST_POLICY = {enabled: true, maxDurationSeconds: 15 as const, maxBytes: MAX_FIXTURE_BYTES,
  maxCount: 1, maxPixels: 8_400_000, maxFrameRate: 60, maxConcurrentUploads: 1, maxReservedUploadBytes: MAX_FIXTURE_BYTES}

async function main() {
  const [fixture, approvedBucket, ...extra] = process.argv.slice(2)
  const ffprobe = process.env.WEB_POST_VIDEO_FFPROBE_PATH
  if (process.env.WEB_POST_VIDEO_ISOLATED_COS_QA !== '1' || process.env.NODE_ENV !== 'test'
    || !fixture || !isAbsolute(fixture) || !approvedBucket || extra.length || !ffprobe || !isAbsolute(ffprobe)) {
    throw new Error('isolated_test_configuration_required')
  }
  const storage = getPrivatePostVideoStorage({allowExisting: false})
  // The operator explicitly selects the provisioned isolated bucket; never fall back to an app bucket.
  if (!storage || approvedBucket !== storage.location.bucket || !/[-](?:qa|test|sandbox)[-]\d+$/.test(approvedBucket)) {
    throw new Error('isolated_test_bucket_required')
  }
  const fixtureInfo = await lstat(fixture)
  if (!fixtureInfo.isFile() || fixtureInfo.size < 1 || fixtureInfo.size > MAX_FIXTURE_BYTES) throw new Error('isolated_test_configuration_required')
  const movie = await readFile(fixture)
  const plan = createVideoPartPlan(movie.length, MAX_FIXTURE_BYTES)
  const id = randomUUID()
  const leaseToken = randomUUID()
  const rawKey = 'web-post-video/raw/' + id
  const prefix = 'web-post-video/ready/' + id + '/' + leaseToken + '/'
  const expectedVideoKey = prefix + 'video.mp4'
  const expectedCoverKey = prefix + 'cover.jpg'
  let uploadId: string | null = null
  let stage = 'initialize'
  let problem: string | null = null
  try {
    uploadId = await storage.initializePrivate(rawKey)
    stage = 'direct-upload'
    const reserved = {objectKey: rawKey, uploadId, expiresAtMs: Date.now() + 15 * 60_000, state: 'UPLOADING' as const, plan}
    for (let part = 1, offset = 0; part <= plan.partCount; part++) {
      const next = offset + getVideoPartSize(plan, part)
      const permit = await buildVideoPartPermit(storage.location, reserved, part, Date.now(), storage.sign)
      const put = await fetch(permit.url, {method: 'PUT', redirect: 'error', body: new Uint8Array(movie.subarray(offset, next)),
        signal: AbortSignal.timeout(20_000), headers: {'content-length': String(permit.bytes)}})
      if (!put.ok) throw new Error('scoped_upload_failed')
      await put.body?.cancel()
      offset = next
    }
    stage = 'complete-and-head'
    await storage.complete(rawKey, uploadId, validateVideoStorageParts(plan, await storage.listParts(rawKey, uploadId)))
    assert.equal(await storage.verifiedSize(rawKey), movie.length)
    stage = 'trim-and-store'
    let verifiedCommit = false
    const processed = await processClaimedPostVideo({id, leaseToken, leaseUntil: new Date(Date.now() + 15 * 60_000),
      rawKey, reservedBytes: movie.length, trimStartMs: 1_000, trimEndMs: 16_000},
      TEST_POLICY, {ffmpeg: ffmpeg.path, ffprobe, timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 600_000},
      storage, async (_, output) => {
        assert.equal(output.videoKey, expectedVideoKey)
        assert.equal(output.coverKey, expectedCoverKey)
        assert.ok(output.durationMs > CUTOFF_MS - 150 && output.durationMs <= CUTOFF_MS)
        verifiedCommit = true
        return true
      })
    assert.equal(processed && verifiedCommit, true)
    stage = 'unsigned-private'
    for (const key of [rawKey, expectedVideoKey, expectedCoverKey]) {
      const location = new URL('https://' + storage.location.bucket + '.cos.' + storage.location.region + '.myqcloud.com/' + key)
      const read = await fetch(location, {method: 'GET', redirect: 'error', headers: {range: 'bytes=0-7'}, signal: AbortSignal.timeout(10_000)})
      await read.body?.cancel()
      assert.ok(read.status === 401 || read.status === 403 || read.status === 404)
    }
    stage = 'signed-read'
    const cover = await storage.openRendition(expectedCoverKey, AbortSignal.timeout(10_000))
    const buffers: Buffer[] = []
    let coverBytes = 0
    for await (const chunk of cover) {
      coverBytes += chunk.length
      if (coverBytes > 512 * 1024) throw new Error('cover_size')
      buffers.push(chunk)
    }
    assert.deepEqual([...Buffer.concat(buffers).subarray(0, 3)], [255,216,255])
    const video = await storage.openRendition(expectedVideoKey, AbortSignal.timeout(10_000), 'bytes=0-31')
    const videoBytes: Buffer[] = []
    let rangeBytes = 0
    for await (const chunk of video) {
      rangeBytes += chunk.length
      if (rangeBytes > 32) throw new Error('unexpected_range_size')
      videoBytes.push(chunk)
    }
    const first = Buffer.concat(videoBytes)
    assert.equal(first.length, 32)
    assert.equal(first.toString('ascii', 4, 8), 'ftyp')
  } catch {
    problem = stage
  } finally {
    const cleanup = await Promise.allSettled([
      storage.deleteRendition(expectedVideoKey), storage.deleteRendition(expectedCoverKey),
      (async () => { if (uploadId) await storage.abort(rawKey, uploadId); await storage.deleteRaw(rawKey) })(),
    ])
    if (cleanup.some(result => result.status === 'rejected')) {
      console.error('private_cos_fixture_cleanup_failed')
      process.exitCode = 1
    }
  }
  if (problem) throw new Error('provider_qa_failed_at_' + problem)
  if (!process.exitCode) console.info('PRIVATE_COS_VIDEO_ADAPTER_QA=PASS')
}

void main().catch(error => {
  // Do not print signed URLs, bucket IDs, SDK responses or operator credentials.
  const code = error instanceof Error ? error.message : ''
  console.error(/^(isolated_test_(configuration|bucket)_required|provider_qa_failed_at_[a-z-]+)$/.test(code) ? code : 'provider_qa_failed')
  process.exitCode = 1
})
