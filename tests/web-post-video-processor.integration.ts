import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { lstat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { withProcessedPostVideo } from '../lib/web-post-video-processor'
import { applyVideoPostAdminDuration, resolveVideoPostPolicy } from '../lib/web-post-video-settings'

const exec = promisify(execFile)

test('real FFmpeg video trim preserves the selected picture and audio', async () => {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'
  const ffprobe = process.env.FFPROBE_PATH || 'ffprobe'
  const dir = await mkdtemp(join(tmpdir(), 'ecfc-video-test-'))
  const bin = { ffmpeg, ffprobe, timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 60_000 }
  const p = { enabled: true, maxDurationSeconds: 15 as const, maxBytes: 8_000_000, maxCount: 1, maxPixels: 1920 * 1080, maxFrameRate: 60, maxConcurrentUploads: 1, maxReservedUploadBytes: 8_000_000 }
  try {
    const source = join(dir, 'portrait.mov')
    await exec(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'testsrc2=duration=4:size=160x240:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source])
    let temporaryOutput = ''
    await withProcessedPostVideo(source, { startMs: 1_000, endMs: 2_600 }, p, bin, async (output, measured) => {
      temporaryOutput = output
      assert.equal(measured.width, 160)
      assert.equal(measured.height, 240)
      assert.ok(Math.abs(measured.durationMs - 1_600) <= 50)
      const { stdout } = await exec(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name,duration', '-of', 'json', output])
      const [video, audio] = JSON.parse(stdout).streams
      assert.equal(video.codec_name, 'h264')
      assert.equal(audio.codec_name, 'aac')
      assert.ok(Math.abs(Number(video.duration) - Number(audio.duration)) <= 0.06)
    })
    await assert.rejects(lstat(temporaryOutput), {code: 'ENOENT'})
    await assert.rejects(withProcessedPostVideo(source, { startMs: 2_000, endMs: 5_000 }, p, bin, async () => assert.fail('unexpected output')))
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})
test('exact 15/30/60 second trims stay below the container limit; unlimited may exceed 60', async () => {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'
  const ffprobe = process.env.FFPROBE_PATH || 'ffprobe'
  const dir = await mkdtemp(join(tmpdir(), 'ecfc-video-exact-test-'))
  const bin = { ffmpeg, ffprobe, timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 90_000 }
  try {
    const source = join(dir, 'long.mov')
    await exec(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'testsrc2=duration=63:size=64x96:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=63',
      '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source])
    const configured = {enabled:true,maxDurationSeconds:15 as const,maxBytes:null,maxCount:null}
    const envelope = {maxBytes:8_000_000,maxCount:1,maxPixels:1920*1080,maxFrameRate:60,maxConcurrentUploads:1,maxReservedUploadBytes:8_000_000}
    const ordinary = resolveVideoPostPolicy(applyVideoPostAdminDuration(configured,'USER'),envelope)!
    const admin = resolveVideoPostPolicy(applyVideoPostAdminDuration(configured,'ADMIN'),envelope)!
    const selection = {startMs:1000,endMs:21_000}
    await assert.rejects(withProcessedPostVideo(source,selection,ordinary,bin,async()=>assert.fail('ordinary over-limit video accepted')),/duration_limit/)
    await withProcessedPostVideo(source,selection,admin,bin,async(_output,measured)=>{
      assert.ok(measured.durationMs>=19_935&&measured.durationMs<=20_060)
    })
    for (const cap of [15, 30, 60, null] as const) {
      const expected = (cap ?? 61) * 1_000
      const p = { enabled: true, maxDurationSeconds: cap, maxBytes: 8_000_000, maxCount: 1, maxPixels: 1920 * 1080, maxFrameRate: 60, maxConcurrentUploads: 1, maxReservedUploadBytes: 8_000_000 }
      await withProcessedPostVideo(source, { startMs: 1_000, endMs: 1_000 + expected }, p, bin, async (_output, measured) => {
        assert.ok(measured.durationMs >= expected - 65)
        if (cap !== null) assert.ok(measured.durationMs <= expected)
      })
      if (cap !== null) await assert.rejects(withProcessedPostVideo(source, { startMs: 1_000, endMs: 1_001 + expected }, p, bin, async () => assert.fail('invalid duration accepted')))
    }
  } finally {
    await rm(dir, { force: true, recursive: true })
  }
})