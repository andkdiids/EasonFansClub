import assert from 'node:assert/strict'
import test from 'node:test'
import ffmpeg from '@ffmpeg-installer/ffmpeg'
import sharp from 'sharp'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rmdir, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { archivedVideoPosterKeys, deriveArchivedVideoPoster, readBoundedArchivedVideo, ARCHIVED_VIDEO_POSTER_INPUT_LIMIT } from '../lib/anywhere-door/archived-video-poster'

test('archive video poster keys are restricted to MP4 objects in this bucket and production prefix', async () => {
  const base='https://archive.example.invalid/', prefix='social/instagram/mreasonchan'
  const accepted = base+prefix+'/local-src-id/video-01.mp4'
  assert.deepEqual(archivedVideoPosterKeys(accepted,base,prefix),{
    videoKey:prefix+'/local-src-id/video-01.mp4',posterKey:prefix+'/local-src-id/poster-01.webp',
  })
  for(const input of [accepted+'?signature=foo',accepted.replace('archive.example.invalid','example.invalid'),base+prefix+'/poc/video-01.mp4',
    base+prefix+'/a/a/video-01.mp4',base+prefix+'/../video-01.mp4',accepted+'.jpeg',accepted.replace('https:','http:')]){
    assert.equal(archivedVideoPosterKeys(input,base,prefix),null)
  }
  await assert.rejects(deriveArchivedVideoPoster(Buffer.from('not a video')),/ARCHIVED_POSTER_INPUT_INVALID/)
})

test('generate a small WebP poster from a synthetic MP4 without reading any external file', async () => {
  const directory=await mkdtemp(join(tmpdir(),'ecfc-poster-test-'))
  const path=join(directory,'clip.mp4')
  try {
    execFileSync(ffmpeg.path,['-v','error','-f','lavfi','-i','testsrc2=size=960x540:rate=20','-t','1','-threads','1','-c:v','libx264','-pix_fmt','yuv420p','-y',path],{timeout:8000})
    const video=await readFile(path)
    const poster=await deriveArchivedVideoPoster(video)
    const meta=await sharp(poster).metadata()
    assert.equal(meta.format,'webp')
    assert.equal(meta.width,480)
    assert.equal(meta.height,270)
    assert.ok(poster.length<video.length)
  } finally {
    await unlink(path).catch(()=>{})
    await rmdir(directory).catch(()=>{})
  }
})

test('archive downloads reject oversize results before buffering and reject service errors', async () => {
  const payload = await readBoundedArchivedVideo(new Response(Uint8Array.from([1,2,3])))
  assert.deepEqual([...payload],[1,2,3])
  await assert.rejects(readBoundedArchivedVideo(new Response('not-found',{status:404})),/UNAVAILABLE/)
  await assert.rejects(readBoundedArchivedVideo(new Response('x',{headers:{'content-length':String(ARCHIVED_VIDEO_POSTER_INPUT_LIMIT+1)}})),/TOO_LARGE/)
})
