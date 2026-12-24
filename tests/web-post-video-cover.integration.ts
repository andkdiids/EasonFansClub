import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {lstat, mkdtemp, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {promisify} from 'node:util'
import {makePostVideoCover} from '../lib/web-post-video-cover'
import {withProcessedPostVideo} from '../lib/web-post-video-processor'

const exec = promisify(execFile)

test('real trimmed MOV gets a nonblank portrait cover from its final 15-second rendition', async () => {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'
  const ffprobe = process.env.FFPROBE_PATH || 'ffprobe'
  const bin = {ffmpeg, ffprobe, timeoutMs: 30_000, maxThreads: 1, maxSourceDurationMs: 60_000}
  const policy = {enabled: true, maxDurationSeconds: 15 as const, maxBytes: 8_000_000, maxCount: 1,
    maxPixels: 2_000_000, maxFrameRate: 60, maxConcurrentUploads: 1, maxReservedUploadBytes: 8_000_000}
  const dir = await mkdtemp(join(tmpdir(), 'ecfc-video-cover-test-'))
  try {
    const source = join(dir, 'blank-then-picture.mov')
    await exec(ffmpeg, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'color=black:size=160x240:rate=25:d=7', '-f', 'lavfi',
      '-i', 'testsrc2=duration=10:size=160x240:rate=25', '-f', 'lavfi',
      '-i', 'sine=frequency=440:duration=17', '-filter_complex_threads', '1',
      '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[picture]', '-map', '[picture]', '-map', '2:a',
      '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source,
    ], {timeout: 30_000})
    await assert.rejects(withProcessedPostVideo(source, null, policy, bin, async () => assert.fail('source exceeds 15s')), /^Error: duration_limit$/)
    await withProcessedPostVideo(source, {startMs: 1000, endMs: 16_000}, policy, bin, async (output, measured) => {
      assert.ok(measured.durationMs <= 15_000 && measured.durationMs > 14_900)
      const cover = join(dir, 'cover.jpg')
      const frameAt = await makePostVideoCover(output, measured.durationMs, ffmpeg, cover)
      assert.ok(frameAt >= 6000 && frameAt < measured.durationMs, 'the black opening cannot be used')
      assert.ok((await lstat(cover)).size > 1000)
      const {stdout} = await exec(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', cover])
      const {streams} = JSON.parse(stdout)
      assert.equal(streams[0].codec_name, 'mjpeg')
      assert.equal(streams[0].height, 640)
      assert.ok(Math.abs(streams[0].width / streams[0].height - 160 / 240) < 0.005)
      const webp = join(dir, 'cover.webp')
      assert.equal(await makePostVideoCover(output, measured.durationMs, ffmpeg, webp), frameAt)
      const chosen = join(dir, 'chosen.webp')
      assert.equal(await makePostVideoCover(output, measured.durationMs, ffmpeg, chosen, 1000), 1000, 'explicit frame wins over automatic nonblank selection')
      assert.ok((await lstat(chosen)).size > 0)
      await assert.rejects(makePostVideoCover(output, measured.durationMs, ffmpeg, join(dir, 'invalid.webp'), -1), /invalid_video_cover_selection/)
      const webpData = await exec(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_name,width,height', '-of', 'json', webp])
      assert.deepEqual(JSON.parse(webpData.stdout).streams[0], {...streams[0], codec_name: 'webp'})
    })
  } finally {await rm(dir, {force: true, recursive: true})}
})
