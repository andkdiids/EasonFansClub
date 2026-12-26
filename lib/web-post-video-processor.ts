import { execFile } from 'node:child_process'
import { lstat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { checkFinalOutput, checkTrimRange, type Policy } from './web-post-video-policy'
import { canCopyCompatibleVideo, DEFAULT_VIDEO_COMPRESSION, getCompressionFilter, getCompressionLimits, type VideoCompressionSettings } from './web-post-video-compression'

const exec = promisify(execFile)

type Stream = Parameters<typeof canCopyCompatibleVideo>[0]['video'] & { codec_type?: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; disposition?: { attached_pic?: number } }
type Probe = { streams?: Stream[]; format?: { duration?: string; format_name?: string } }
export type VideoProcessingMetric = 'sourceProbe' | 'outputProbe' | 'remux' | 'encode'
type WorkerTools = Readonly<{ ffmpeg: string; ffprobe: string; timeoutMs: number; maxThreads: number; maxSourceDurationMs: number; compression?: VideoCompressionSettings; onTiming?: (stage: VideoProcessingMetric, milliseconds: number) => void; remainingEncodeMs?: () => number }>

export const MAX_VIDEO_ENCODE_WINDOW_MS = 210_000

/** Estimate only from server-verified source dimensions, frame rate and selected
 * duration. Decoding high-resolution/high-frame-rate sources can dominate even
 * when the final output is 1080p/30fps. No provider/client timeout is changed. */
export function estimateVideoEncodeBudgetMs(source: {width: number; height: number; frameRate: number}, durationMs: number) {
  if (![source.width, source.height, source.frameRate, durationMs].every(value => Number.isFinite(value) && value > 0)) {
    throw new Error('invalid_video_encode_workload')
  }
  const complexity = Math.max(0.25, Math.min(8, source.width * source.height * source.frameRate / (1920 * 1080 * 30)))
  return Math.min(MAX_VIDEO_ENCODE_WINDOW_MS, Math.ceil(30_000 + durationMs * (2 + 2 * complexity)))
}

/** The frame/audio overhang correction may render more than once: all renders
 * share this monotonic budget and the worker's stricter lease/job deadline. */
export function createVideoEncodeTimeout(source: {width: number; height: number; frameRate: number}, durationMs: number,
  remainingWorkerMs: () => number, monotonicNow = () => performance.now()) {
  const budgetMs = estimateVideoEncodeBudgetMs(source, durationMs)
  const startedAt = monotonicNow()
  return () => {
    const remainingMs = Math.floor(Math.min(budgetMs - (monotonicNow() - startedAt), remainingWorkerMs()))
    if (!Number.isSafeInteger(remainingMs) || remainingMs <= 0) throw new Error('video_encode_deadline')
    return remainingMs
  }
}

function rate(value: string | undefined) {
  const [n, d] = (value ?? '').split('/').map(Number)
  return d > 0 ? n / d : 0
}

async function probe(path: string, bin: WorkerTools, ceiling: boolean) {
  const file = await lstat(path)
  if (!file.isFile() || file.isSymbolicLink()) throw new Error('invalid_video_file')
  const { stdout } = await exec(bin.ffprobe, [
    '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm', '-show_format', '-show_streams', '-of', 'json', path,
  ], { windowsHide: true, timeout: Math.min(bin.timeoutMs, 10_000), maxBuffer: 256 * 1024 })
  const data: Probe = JSON.parse(stdout)
  const videos = (data.streams ?? []).filter(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const video = videos[0]
  const format = data.format?.format_name?.split(',') ?? []
  if (videos.length !== 1 || !video || !format.some(name => ['mov', 'mp4', 'matroska', 'webm'].includes(name))) throw new Error('unsupported_video')
  const rawDurationMs = Number(data.format?.duration) * 1_000
  if (!Number.isFinite(rawDurationMs) || rawDurationMs > bin.maxSourceDurationMs) throw new Error('video_source_duration_limit')
  const audio = (data.streams ?? []).find(s => s.codec_type === 'audio')
  return {
    measured: {
      durationMs: ceiling ? Math.ceil(rawDurationMs) : Math.floor(rawDurationMs), bytes: file.size,
      width: Number(video.width), height: Number(video.height),
      frameRate: Math.max(rate(video.avg_frame_rate), rate(video.r_frame_rate)),
    },
    video, audio, streamCount: (data.streams ?? []).length,
  }
}

/** Worker only. Input must be a local file materialized from a worker-owned storage key.
 * Output is temporary and is removed even on failure; publish inside consume after verification. */
export async function withProcessedPostVideo<T>(input: string, selection: { startMs: number; endMs: number } | null, policy: Policy, bin: WorkerTools, consume: (output: string, measured: Awaited<ReturnType<typeof probe>>['measured']) => Promise<T>) {
  if (!policy.enabled) throw new Error('video_disabled')
  for (const value of [bin.timeoutMs, bin.maxThreads, bin.maxSourceDurationMs]) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error('invalid_worker_limits')
  }
  if (bin.maxThreads > 4) throw new Error('invalid_worker_threads')
  const inputPath = resolve(input)
  const file = await lstat(inputPath)
  if (!file.isFile() || file.isSymbolicLink() || file.size > policy.maxBytes) throw new Error('invalid_video_source')
  async function timed<T>(stage: VideoProcessingMetric, run: () => Promise<T>) {
    const started = performance.now()
    try { return await run() } finally { bin.onTiming?.(stage, performance.now() - started) }
  }
  const source = await timed('sourceProbe', () => probe(inputPath, bin, false))
  const trim = checkTrimRange(source.measured, selection?.startMs ?? 0, selection?.endMs ?? source.measured.durationMs, policy)
  const settings = bin.compression ?? DEFAULT_VIDEO_COMPRESSION
  const limits = getCompressionLimits(settings)
  const temp = await mkdtemp(join(tmpdir(), 'ecfc-post-video-'))
  try {
    const output = join(temp, 'video.mp4')
    if (settings.enabled && selection === null && canCopyCompatibleVideo(source, limits)) {
      let copied: Awaited<ReturnType<typeof probe>> | null = null
      try {
        await timed('remux', () => exec(bin.ffmpeg, ['-y', '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file',
          '-format_whitelist', 'mov,matroska,webm', '-i', inputPath, '-map', '0:V:0', '-map', '0:a:0?',
          '-map_metadata', '-1', '-map_chapters', '-1', '-c', 'copy', '-movflags', '+faststart', output],
        {windowsHide: true, timeout: bin.timeoutMs, maxBuffer: 256 * 1024}))
        const verified = await timed('outputProbe', () => probe(output, bin, true))
        checkFinalOutput(verified.measured, policy)
        if (canCopyCompatibleVideo(verified, limits) && Math.abs(verified.measured.durationMs - source.measured.durationMs) <= 50) copied = verified
      } catch {
        // A failed remux may fall back to one encode; never return partial bytes.
      }
      if (copied) return await consume(output, copied.measured)
    }
    const intendedDuration = trim.endMs - trim.startMs
    const remainingEncodeTime = bin.remainingEncodeMs
      ? createVideoEncodeTimeout(source.measured, intendedDuration, bin.remainingEncodeMs) : null
    async function render(durationMs: number) {
      const timeoutMs = remainingEncodeTime?.() ?? bin.timeoutMs
      await timed('encode', () => exec(bin.ffmpeg, [
      '-y', '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm',
      '-threads', String(bin.maxThreads), '-ss', (trim.startMs / 1000).toFixed(3), '-i', inputPath,
      '-t', (durationMs / 1000).toFixed(3), '-map', '0:V:0', '-map', '0:a:0?',
      '-map_metadata', '-1', '-map_chapters', '-1', '-filter_threads', '1', '-vf', settings.enabled
        ? getCompressionFilter(limits, source.measured.frameRate) : 'scale=trunc(iw/2)*2:trunc(ih/2)*2',
      '-c:v', 'libx264', '-threads', String(bin.maxThreads), '-preset', 'veryfast', '-crf', settings.enabled ? String(limits.crf) : '20',
      ...(settings.enabled ? ['-maxrate', String(limits.maxBitRate), '-bufsize', String(limits.maxBitRate * 2)] : []),
      '-pix_fmt', 'yuv420p', '-c:a', 'aac', ...(settings.enabled ? ['-b:a', String(limits.audioBitRate)] : []), '-movflags', '+faststart', '-fs', String(policy.maxBytes), output,
    ], {
      windowsHide: true,
      timeout: timeoutMs,
      // A deadline aborts only this local, uncommitted rendition; never wait for
      // a stuck encoder to flush partial output beyond the lease/job budget.
      killSignal: 'SIGKILL',
      maxBuffer: 256 * 1024,
    }))
    }
    await render(intendedDuration)
    let result = await timed('outputProbe', () => probe(output, bin, true))
    const capMs = policy.maxDurationSeconds === null ? null : policy.maxDurationSeconds * 1_000
    if (capMs !== null && result.measured.durationMs > capMs) {
      const overhang = result.measured.durationMs - capMs
      const guardMs = Math.ceil(1000 / result.measured.frameRate) + 24
      if (!Number.isFinite(guardMs) || overhang > guardMs || intendedDuration <= guardMs) throw new Error('video_duration_limit')
      // H.264 frames and AAC packets can extend the muxed duration by one packet.
      // Remove only the measured overhang plus one millisecond; never loosen the final cap.
      await render(intendedDuration - overhang - 1)
      result = await timed('outputProbe', () => probe(output, bin, true))
      if (result.measured.durationMs > capMs) {
        // Time may quantize onto the same final frame. Retry below that boundary.
        await render(intendedDuration - guardMs)
        result = await timed('outputProbe', () => probe(output, bin, true))
      }
    }
    checkFinalOutput(result.measured, policy)
    if (settings.enabled && (Math.min(result.measured.width, result.measured.height) > limits.maxShort
        || Math.max(result.measured.width, result.measured.height) > limits.maxLong || result.measured.frameRate > limits.maxFrameRate)) {
      throw new Error('invalid_video_compression_output')
    }
    const frameAndAudioMarginMs = Math.max(50, Math.ceil(1000 / result.measured.frameRate) + 24)
    if (result.video.codec_name !== 'h264' || (source.audio && result.audio?.codec_name !== 'aac')
        || Math.abs(result.measured.durationMs - intendedDuration) > frameAndAudioMarginMs) throw new Error('invalid_video_output')
    return await consume(output, result.measured)
  } finally {
    await rm(temp, { force: true, recursive: true })
  }
}
