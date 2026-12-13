export type VideoCompressionSettings = Readonly<{
  enabled: boolean
  resolution: 480 | 720 | 1080
  quality: 'economy' | 'balanced' | 'high'
  original: 'delete' | 'keep'
}>

export const DEFAULT_VIDEO_COMPRESSION: VideoCompressionSettings = Object.freeze({
  enabled: true, resolution: 1080, quality: 'balanced', original: 'delete',
})

export function parseVideoCompression(value: unknown): VideoCompressionSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid_video_compression')
  const r = value as Record<string, unknown>
  if (Object.keys(r).length !== 4 || typeof r.enabled !== 'boolean'
      || (r.resolution !== 480 && r.resolution !== 720 && r.resolution !== 1080)
      || (r.quality !== 'economy' && r.quality !== 'balanced' && r.quality !== 'high')
      || (r.original !== 'delete' && r.original !== 'keep')) throw new Error('invalid_video_compression')
  return {enabled: r.enabled, resolution: r.resolution, quality: r.quality, original: r.original}
}

const shape = {480: 854, 720: 1280, 1080: 1920} as const
const quality = {economy: {crf: 24, factor: 0.5}, balanced: {crf: 21, factor: 1}, high: {crf: 19, factor: 1}}
const rate = {480: 1_200_000, 720: 2_400_000, 1080: 4_000_000} as const

export function getCompressionLimits(settings: VideoCompressionSettings) {
  const {crf, factor} = quality[settings.quality]
  const ceiling = shape[settings.resolution]
  const maxBitRate = Math.round(rate[settings.resolution] * factor)
  return {maxShort: settings.resolution, maxLong: ceiling, maxFrameRate: 30, maxBitRate, audioBitRate: 128_000, crf}
}

type CodecDetails = {
  codec_name?: string; profile?: string; pix_fmt?: string; sample_aspect_ratio?: string
  field_order?: string; bit_rate?: string; channels?: number; sample_rate?: string
  side_data_list?: {rotation?: number}[]; tags?: {rotate?: string}
}
type CopySource = {video: CodecDetails; audio?: CodecDetails; measured: {width: number; height: number; frameRate: number}; streamCount: number}

export function canCopyCompatibleVideo(source: CopySource, limits: ReturnType<typeof getCompressionLimits>) {
  const {video, audio, measured} = source
  const {width, height, frameRate} = measured
  return source.streamCount === (audio ? 2 : 1)
    && video.codec_name === 'h264' && ['High', 'Main', 'Baseline', 'Constrained Baseline'].includes(video.profile || '')
    && video.pix_fmt === 'yuv420p' && video.sample_aspect_ratio === '1:1' && video.field_order === 'progressive'
    && (!video.tags?.rotate || video.tags.rotate === '0')
    && (video.side_data_list ?? []).every(data => data.rotation === undefined || data.rotation === 0)
    && Math.min(width, height) <= limits.maxShort && Math.max(width, height) <= limits.maxLong && width % 2 === 0 && height % 2 === 0
    && frameRate > 0 && frameRate <= limits.maxFrameRate
    && Number(video.bit_rate) > 0 && Number(video.bit_rate) <= limits.maxBitRate
    && (!audio || (audio.codec_name === 'aac' && audio.profile === 'LC' && (audio.channels === 1 || audio.channels === 2)
      && (audio.sample_rate === '44100' || audio.sample_rate === '48000')
      && Number(audio.bit_rate) > 0 && Number(audio.bit_rate) <= Math.ceil(limits.audioBitRate * 1.05)))
}

export function getCompressionFilter(limits: ReturnType<typeof getCompressionLimits>, frameRate: number) {
  // FFmpeg autorotates before this filter. Bound the oriented long and short
  // edges, preserve aspect/SAR, and never stretch or enlarge smaller inputs.
  const {maxLong, maxShort, maxFrameRate} = limits
  const factor = `min(1,min(if(gte(iw,ih),${maxLong},${maxShort})/iw,if(gte(iw,ih),${maxShort},${maxLong})/ih))`
  const scale = `scale='trunc(iw*${factor}/2)*2':'trunc(ih*${factor}/2)*2'`
  return frameRate > maxFrameRate ? `fps=${maxFrameRate},${scale}` : scale
}
