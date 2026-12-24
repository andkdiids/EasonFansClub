import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const thumbSide = 32
const positions = [0.14, 0.34, 0.58, 0.8] as const

export function scoreVideoFrame(pixels: Uint8Array) {
  if (pixels.length !== thumbSide * thumbSide) throw new Error('invalid_video_cover_sample')
  let min = 255
  let max = 0
  let nonEdge = 0
  let edges = 0
  for (let i = 0; i < pixels.length; i++) {
    const pixel = pixels[i]
    min = Math.min(min, pixel)
    max = Math.max(max, pixel)
    if (pixel > 18 && pixel < 237) nonEdge++
    if (i % thumbSide !== 0) edges += Math.abs(pixel - pixels[i - 1])
    if (i >= thumbSide) edges += Math.abs(pixel - pixels[i - thumbSide])
  }
  if (max < 24 || min > 231 || max - min < 10 || edges < 350) return 0
  return edges + 4 * (max - min) + nonEdge / 10
}

/** Uses only the final validated local MP4. No requests, source media, or public object URL. */
export async function makePostVideoCover(videoPath: string, durationMs: number, ffmpeg: string, thumbnailPath: string, coverTimeMs: number | null = null) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 1) throw new Error('invalid_video_cover_duration')
  const base = [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-xerror', '-protocol_whitelist', 'file',
    '-format_whitelist', 'mov', '-threads', '1',
  ]
  const selection = (ms: number) => [
    ...base, '-ss', (ms / 1000).toFixed(3), '-i', videoPath, '-map', '0:V:0',
    '-frames:v', '1', '-an', '-sn', '-dn', '-filter_threads', '1',
  ]
  if (coverTimeMs !== null && (!Number.isSafeInteger(coverTimeMs) || coverTimeMs < 0)) throw new Error('invalid_video_cover_selection')
  // Only the chosen frame of the owner-bound final rendition is permitted. A deliberate dark frame is valid.
  let selected: number | null = coverTimeMs === null ? null : Math.min(coverTimeMs, Math.max(0, durationMs - 100))
  let selectedScore = 0
  for (const fraction of coverTimeMs === null ? positions : []) {
    const start = Math.floor(durationMs * fraction)
    const {stdout} = await exec(ffmpeg, [
      ...selection(start), '-vf', 'scale=32:32:flags=area,format=gray',
      '-pix_fmt', 'gray', '-c:v', 'rawvideo', '-threads', '1', '-f', 'rawvideo', 'pipe:1',
    ], {encoding: 'buffer', timeout: 5_000, windowsHide: true, maxBuffer: 64 * 1024})
    if (!stdout.length) continue
    const score = scoreVideoFrame(stdout)
    if (score > selectedScore) {
      selectedScore = score
      selected = start
    }
  }
  if (selected === null) throw new Error('video_cover_has_no_content')
  await exec(ffmpeg, [
    ...selection(selected), '-n', '-vf', 'scale=640:640:force_original_aspect_ratio=decrease',
    '-threads', '1', ...(thumbnailPath.endsWith('.webp')
      ? ['-c:v', 'libwebp', '-quality', '78', '-f', 'webp']
      : ['-c:v', 'mjpeg', '-q:v', '3', '-update', '1']), thumbnailPath,
  ], {timeout: 5_000, windowsHide: true, maxBuffer: 64 * 1024})
  return selected
}
