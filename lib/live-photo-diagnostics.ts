/**
 * Playback diagnostics for Live Photo clips.
 *
 * The point is not telemetry: it is to let someone reproduce "黑屏 / 不播放" on a
 * real phone and hand back concrete evidence (engine, readyState, error code and
 * the first-frame timing) instead of a screenshot of a black box.
 */
export type LivePhotoEnvironment = Readonly<{
  userAgent: string
  isWeChat: boolean
  isIOS: boolean
  isAndroid: boolean
  usesXWeb: boolean
  devicePixelRatio: number
  viewportWidth: number
  viewportHeight: number
  supportsFrameCallback: boolean
  prefersReducedMotion: boolean
}>

export type LivePhotoDiagnosticDetail = Record<string, string | number | boolean | null | undefined>

export type LivePhotoDiagnosticEntry = Readonly<{
  at: number
  event: string
  detail?: LivePhotoDiagnosticDetail
}>

export function detectLivePhotoEnvironment(input: Readonly<{
  userAgent: string
  devicePixelRatio?: number
  viewportWidth?: number
  viewportHeight?: number
  supportsFrameCallback?: boolean
  prefersReducedMotion?: boolean
}>): LivePhotoEnvironment {
  const userAgent = input.userAgent || ''
  return {
    userAgent,
    isWeChat: /MicroMessenger/i.test(userAgent),
    isIOS: /iPhone|iPad|iPod/i.test(userAgent),
    isAndroid: /Android/i.test(userAgent),
    // WeChat on Android renders through XWeb; QQ Browser reports MQQBrowser.
    usesXWeb: /XWEB|MQQBrowser/i.test(userAgent),
    devicePixelRatio: input.devicePixelRatio ?? 0,
    viewportWidth: input.viewportWidth ?? 0,
    viewportHeight: input.viewportHeight ?? 0,
    supportsFrameCallback: Boolean(input.supportsFrameCallback),
    prefersReducedMotion: Boolean(input.prefersReducedMotion),
  }
}

export function createLivePhotoDiagnostics(mediaId: string) {
  const startedAt = Date.now()
  const entries: LivePhotoDiagnosticEntry[] = []
  return {
    mediaId,
    record(event: string, detail?: LivePhotoDiagnosticDetail) {
      // A visit only ever plays a handful of clips; 60 entries is plenty and
      // keeps the copied report readable.
      if (entries.length >= 60) entries.shift()
      entries.push({ at: Date.now() - startedAt, event, detail })
    },
    entries(): LivePhotoDiagnosticEntry[] {
      return entries.map((entry) => ({ ...entry, detail: entry.detail ? { ...entry.detail } : undefined }))
    },
  }
}

export type LivePhotoDiagnosticsReport = Readonly<{
  mediaId: string
  environment: LivePhotoEnvironment
  entries: readonly LivePhotoDiagnosticEntry[]
}>

export function formatLivePhotoDiagnostics(report: LivePhotoDiagnosticsReport) {
  const { environment: env } = report
  const lines = [
    `实况播放诊断 · ${report.mediaId}`,
    `wechat=${env.isWeChat} ios=${env.isIOS} android=${env.isAndroid} xweb=${env.usesXWeb}`,
    `rvfc=${env.supportsFrameCallback} dpr=${env.devicePixelRatio} viewport=${env.viewportWidth}x${env.viewportHeight} reduced-motion=${env.prefersReducedMotion}`,
    `ua=${env.userAgent}`,
    '--- timeline (ms) ---',
  ]
  for (const entry of report.entries) {
    const detail = entry.detail
      ? ' ' + Object.entries(entry.detail)
        .filter(([, value]) => value !== undefined && value !== null && value !== '')
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(' ')
      : ''
    lines.push(`${String(entry.at).padStart(5, ' ')} ${entry.event}${detail}`)
  }
  return lines.join('\n')
}
