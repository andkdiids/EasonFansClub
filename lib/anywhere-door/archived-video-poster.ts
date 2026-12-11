import ffmpegInstaller from '@ffmpeg-installer/ffmpeg'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

export const ARCHIVED_VIDEO_POSTER_INPUT_LIMIT = 32 * 1024 * 1024
const run = promisify(execFile)

/** Derive only from an existing archived object in the configured bucket.
 * URL inputs are supplied by the persisted media row, never by the caller. */
export function archivedVideoPosterKeys(storageUrl: string, bucketBase: string, archivePrefix: string) {
  try {
    const source = new URL(storageUrl)
    const base = new URL(bucketBase)
    if (source.protocol !== 'https:' || source.origin !== base.origin || source.username || source.password || source.search || source.hash) return null
    const key = source.pathname.slice(1)
    const prefix = archivePrefix.replace(/\/+$/, '') + '/'
    if (!key.startsWith(prefix) || storageUrl !== base.origin + '/' + key) return null
    const tail = key.slice(prefix.length)
    if (!/^[a-zA-Z0-9._:-]{1,191}\/video-\d{2,5}\.mp4$/.test(tail) || /(?:^|\/)\.\.?\//.test(tail) || tail.startsWith('poc/')) return null
    return { videoKey: key, posterKey: key.replace(/\/video-(\d+)\.mp4$/, '/poster-$1.webp') }
  } catch {
    return null
  }
}

/** First-frame work is bounded and offline. Never call it during a public read. */
export async function deriveArchivedVideoPoster(bytes: Buffer) {
  if (bytes.length < 12 || bytes.length > ARCHIVED_VIDEO_POSTER_INPUT_LIMIT || bytes.toString('ascii',4,8) !== 'ftyp') {
    throw new Error('ARCHIVED_POSTER_INPUT_INVALID')
  }
  const directory = await mkdtemp(join(tmpdir(),'ecfc-archive-poster-'))
  const clip = join(directory,'source.mp4')
  const output = join(directory,'poster.webp')
  try {
    await writeFile(clip,bytes,{flag:'wx'})
    // Both files are private temporary paths. Pin the demuxer; no network or
    // caller-defined paths, external references, metadata, subtitles or audio.
    const input = ['-nostdin','-hide_banner','-v','error','-protocol_whitelist','file,pipe','-f','mov','-enable_drefs','0']
    const outputArgs = ['-map','0:v:0','-an','-sn','-dn','-map_metadata','-1','-threads','1','-vf',
      'scale=480:480:force_original_aspect_ratio=decrease','-frames:v','1','-c:v','libwebp','-q:v','75','-y',output]
    const ffmpeg = process.env.FFMPEG_PATH?.trim() || ffmpegInstaller.path
    try {
      await run(ffmpeg,[...input,'-ss','0.35','-threads','1','-i',clip,...outputArgs],{timeout:8000,maxBuffer:64*1024,windowsHide:true})
      const frame = await readFile(output)
      if (frame.length >= 20 && frame.length <= 160*1024 && frame.toString('ascii',8,12)==='WEBP') return frame
    } catch { /* Short clips can have no frame at the offset. */ }
    await run(ffmpeg,[...input,'-threads','1','-i',clip,...outputArgs],{timeout:8000,maxBuffer:64*1024,windowsHide:true})
    const frame = await readFile(output)
    if (frame.length < 20 || frame.length > 160*1024 || frame.toString('ascii',8,12)!=='WEBP') throw new Error('ARCHIVED_POSTER_OUTPUT_INVALID')
    return frame
  } finally {
    await Promise.all([unlink(clip).catch(()=>{}),unlink(output).catch(()=>{})])
    await rmdir(directory).catch(()=>{})
  }
}

export async function readBoundedArchivedVideo(response: Response) {
  if (!response.ok || !response.body) throw new Error('POSTER_VIDEO_UNAVAILABLE')
  const size = Number(response.headers.get('content-length') || 0)
  if (size > ARCHIVED_VIDEO_POSTER_INPUT_LIMIT) {
    await response.body.cancel().catch(()=>{})
    throw new Error('POSTER_VIDEO_TOO_LARGE')
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      const {done,value} = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > ARCHIVED_VIDEO_POSTER_INPUT_LIMIT) throw new Error('POSTER_VIDEO_TOO_LARGE')
      chunks.push(Buffer.from(value))
    }
    return Buffer.concat(chunks,total)
  } finally {
    await reader.cancel().catch(()=>{})
    reader.releaseLock()
  }
}
