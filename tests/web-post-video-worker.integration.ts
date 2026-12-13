import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {readFile, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {Readable} from 'node:stream'
import {test} from 'node:test'
import {processClaimedPostVideo} from '../lib/web-post-video-worker'

const exec = promisify(execFile)

test('claimed video stream is byte bounded, and publish follows both outputs', async () => {
  const fixture = await mkdtemp(join(tmpdir(), 'ecfc-worker-fixture-'))
  const input = join(fixture, 'work.mov')
  let raw: Buffer
  try {
    await exec(process.env.FFMPEG_PATH || 'ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=duration=4:size=160x240:rate=25',
      '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', input,
    ], {timeout: 30_000})
    raw = await readFile(input)
  } finally {await rm(fixture, {force: true, recursive: true})}
  const id = 'a83e7d1a-4908-6622-5498-f7b3cc34d18b'
  const leaseToken = 'f56a6e57-d082-443e-ecbb-beaf29322f3b'
  const job = {id, leaseToken, rawKey: 'web-post-video/raw/' + id, reservedBytes: raw.length,
    leaseUntil: new Date(Date.now() + 900_000), trimStartMs: 1000, trimEndMs: 2600}
  const policy = {enabled: true, maxDurationSeconds: 15 as const, maxBytes: 8_000_000, maxCount: 1,
    maxPixels: 2_000_000, maxFrameRate: 60, maxConcurrentUploads: 1, maxReservedUploadBytes: 8_000_000}
  const bin = {ffmpeg: process.env.FFMPEG_PATH || 'ffmpeg', ffprobe: process.env.FFPROBE_PATH || 'ffprobe',
    timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 60_000}
  const writes: string[] = []
  const files: string[] = []
  let finished = 0
  const phases: string[] = []
  const storage = {
    openSource: async (path: string, bytes: number) => {
      assert.equal(path, job.rawKey); assert.equal(bytes, raw.length)
      return Readable.from([raw.subarray(0, 1024), raw.subarray(1024)])
    },
    writePrivate: async (key: string, file: string, bytes: number, mime: string) => {
      assert.equal(key, 'web-post-video/ready/' + id + '/' + leaseToken + '/' + (mime === 'video/mp4' ? 'video.mp4' : 'cover.webp'))
      const content = await readFile(file)
      assert.equal(content.length, bytes)
      if (mime === 'video/mp4') assert.equal(content.toString('ascii', 4, 8), 'ftyp')
      else {
        assert.equal(content.toString('ascii', 0, 4), 'RIFF')
        assert.equal(content.toString('ascii', 8, 12), 'WEBP')
      }
      files.push(file)
      writes.push(mime)
    },
  }
  await assert.rejects(processClaimedPostVideo(job, policy, bin, {
    ...storage, openSource: async () => Readable.from([raw, Buffer.from([1])]),
  }, async () => assert.fail('should not publish an overflowing stream')), /video_source_overflow/)
  await assert.rejects(processClaimedPostVideo(job, policy, bin, {
    ...storage, openSource: async () => Readable.from([raw.subarray(0,-1)]),
  }, async () => assert.fail('should not publish an incomplete stream')), /video_source_incomplete/)
  assert.equal(await processClaimedPostVideo(job, policy, bin, storage, async (claimed, output) => {
    assert.equal(claimed.leaseToken, leaseToken)
    assert.deepEqual(writes, ['video/mp4', 'image/webp'])
    assert.ok(output.durationMs >= 1550 && output.durationMs <= 1650)
    assert.equal(output.width, 160)
    assert.equal(output.height, 240)
    finished++
    return true
  }, undefined, (phase, milliseconds) => {
    assert.ok(Number.isFinite(milliseconds) && milliseconds >= 0)
    phases.push(phase)
  }), true)
  assert.equal(finished, 1)
  for (const phase of ['sourceRead', 'sourceProbe', 'encode', 'outputProbe', 'cover', 'store', 'commit']) assert.ok(phases.includes(phase), phase)
  assert.equal(phases.at(-1), 'commit')
  for (const file of files) await assert.rejects(readFile(file), {code: 'ENOENT'})
})
