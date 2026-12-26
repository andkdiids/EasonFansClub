import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {readFile, mkdtemp, rm, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {Readable} from 'node:stream'
import {test} from 'node:test'
import {processClaimedPostVideo} from '../lib/web-post-video-worker'
import {withProcessedPostVideo} from '../lib/web-post-video-processor'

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
  let leaseClock = Date.now()
  const nearingExpiry = {...job, leaseUntil:new Date(leaseClock+180_000)}
  await assert.rejects(processClaimedPostVideo(nearingExpiry,policy,bin,{
    ...storage,
    openSource:async () => {
      // Keep the source intact, but simulate a lease that no longer has the
      // required post-encoding probe/store/CAS tail after the download.
      leaseClock += 100_000
      return Readable.from(raw)
    },
    writePrivate:async () => assert.fail('expired budget must not write output'),
  },async () => assert.fail('expired budget must not publish'),()=>leaseClock),/video_encode_deadline/)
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


test('real large HD clip survives a slow encode past 30s; a shorter deadline aborts without publishing', {
  // Shell shims model a contended Unix encoder deterministically. The formal
  // video lifecycle CI runs this case on Ubuntu with the real FFmpeg binaries.
  skip: process.platform === 'win32',
  timeout: 220_000,
}, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ecfc-video-bounded-encode-'))
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg'
  const ffprobe = process.env.FFPROBE_PATH || 'ffprobe'
  const source = join(dir, 'large.mp4')
  try {
    await exec(ffmpeg, [
      '-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'testsrc2=duration=15:size=1920x1080:rate=30',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=15',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-threads', '1',
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source,
    ], {timeout: 90_000})
    const raw = await readFile(source)
    const maxBytes = 128 * 1024 * 1024
    assert.ok(raw.length > 5 * 1024 * 1024 && raw.length < maxBytes, 'real large video fixture')
    // Wait past the former 30s timeout only on the encoding command, not on
    // covers or probes. Execute the actual FFmpeg afterwards; no fake outputs.
    const ffmpegQuoted = "'" + ffmpeg.replace(/'/g, "'\"'\"'") + "'"
    const slow = join(dir, 'slow-ffmpeg')
    await writeFile(slow, [
      '#!/bin/sh', 'last=""', 'for arg in "$@"; do',
      '  if [ "$last" = "-c:v" ] && [ "$arg" = "libx264" ]; then sleep 31; break; fi',
      '  last="$arg"', 'done', 'exec ' + ffmpegQuoted + ' "$@"', '',
    ].join('\n'), {mode:0o700})
    const id = 'a83e7d1a-4908-6622-5498-f7b3cc34d18c'
    const leaseToken = 'f56a6e57-d082-443e-ecbb-beaf29322f3c'
    const job = {id, leaseToken, rawKey:'web-post-video/raw/'+id, reservedBytes:raw.length,
      leaseUntil:new Date(Date.now()+900_000), trimStartMs:250, trimEndMs:14_750}
    const policy = {enabled:true,maxDurationSeconds:15 as const,maxBytes,maxCount:1,maxPixels:8_400_000,
      maxFrameRate:60,maxConcurrentUploads:1,maxReservedUploadBytes:2*maxBytes}
    const bin = {ffmpeg:slow,ffprobe,timeoutMs:30_000,maxThreads:1,maxSourceDurationMs:600_000}
    const renditions:string[] = []
    let encodeMs=0
    const result = await processClaimedPostVideo(job,policy,bin,{
      openSource:async () => Readable.from(raw),
      writePrivate:async (key,file,bytes,mime) => {
        assert.ok(key.startsWith('web-post-video/ready/'+id+'/'+leaseToken+'/'))
        const content=await readFile(file)
        assert.equal(content.length,bytes)
        assert.equal(content.toString('ascii',mime==='video/mp4'?4:0,mime==='video/mp4'?8:4),mime==='video/mp4'?'ftyp':'RIFF')
        renditions.push(mime)
      },
    },async (claimed,output) => {
      assert.equal(claimed.leaseToken,leaseToken)
      assert.equal(output.width,1920)
      assert.equal(output.height,1080)
      assert.ok(output.frameRate<=30)
      assert.ok(output.durationMs>=14_440&&output.durationMs<=15_000)
      assert.deepEqual(renditions,['video/mp4','image/webp'])
      return true
    },undefined,(phase,ms) => {if(phase==='encode') encodeMs+=ms})
    assert.equal(result,true)
    assert.ok(encodeMs>=31_000,'actual encoder ran beyond the former deadline')
    console.info('BOUNDED_VIDEO_REAL_ENCODING_PASS',{sourceBytes:raw.length,encodeMs:Math.round(encodeMs)})

    // This executable cannot produce a rendition and would normally sleep 15s.
    // A 100ms remaining worker budget must kill it promptly and not publish.
    const stuck = join(dir, 'stuck-ffmpeg')
    await writeFile(stuck,'#!/bin/sh\nexec sleep 15\n',{mode:0o700})
    const started = performance.now()
    let consumed = false
    await assert.rejects(withProcessedPostVideo(source,{startMs:250,endMs:14_750},policy,
      {...bin,ffmpeg:stuck,remainingEncodeMs:()=>100},async () => {consumed=true}))
    assert.equal(consumed,false)
    assert.ok(performance.now()-started<10_000,'bounded encoder terminated, no partial publication')
  } finally {await rm(dir,{force:true,recursive:true})}
})
