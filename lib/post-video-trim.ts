// Client trim math only; authoritative cap and measured duration belong to the server.
export type VideoDurationLimit = 15 | 30 | 60 | null
export type TrimSelection = Readonly<{ startMs: number; endMs: number }>
export type TrimAction = 'start' | 'end' | 'move'
export function trimLimitMs(setting: unknown): number | null {
  if (setting === null) return null
  if (setting !== 15 && setting !== 30 && setting !== 60) throw new RangeError('Invalid video cap')
  return setting * 1000
}
const int = (x: number): number => {
  if (!Number.isSafeInteger(x)) throw new RangeError('Expected integer milliseconds')
  return x
}
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
export function initialTrim(durationMs: number, setting: VideoDurationLimit): TrimSelection & { requiresTrim: boolean } {
  if (int(durationMs) < 1) throw new RangeError('Invalid media duration')
  const limit = trimLimitMs(setting)
  const endMs = limit === null ? durationMs : Math.min(durationMs, limit)
  return { startMs: 0, endMs, requiresTrim: endMs < durationMs }
}
export function validateTrim(durationMs: number, setting: VideoDurationLimit, selection: TrimSelection): TrimSelection {
  const bounded = initialTrim(durationMs, setting).endMs
  const { startMs, endMs } = selection
  if (int(startMs) < 0 || int(endMs) > durationMs || endMs <= startMs || endMs - startMs > bounded) {
    throw new RangeError('Invalid trim interval')
  }
  return { startMs, endMs }
}
export function adjustTrim(
  durationMs: number,
  setting: VideoDurationLimit,
  selection: TrimSelection,
  action: TrimAction,
  valueMs: number,
): TrimSelection {
  const cap = initialTrim(durationMs, setting).endMs
  const { startMs, endMs } = validateTrim(durationMs, setting, selection)
  const v = int(valueMs)
  if (action === 'start') return { startMs: clamp(v, Math.max(0, endMs - cap), endMs - 1), endMs }
  if (action === 'end') return { startMs, endMs: clamp(v, startMs + 1, Math.min(durationMs, startMs + cap)) }
  if (action === 'move') {
    const width = endMs - startMs
    const left = clamp(v, 0, durationMs - width)
    return { startMs: left, endMs: left + width }
  }
  throw new RangeError('Invalid trim action')
}
export function trimTimeLabel(ms: number): string {
  if (int(ms) < 0) throw new RangeError('Invalid timestamp')
  const seconds = Math.floor(ms / 1000)
  const two = (n: number) => String(n).padStart(2, '0')
  const minutes = Math.floor(seconds / 60)
  const base = minutes < 60 ? two(minutes) + ':' + two(seconds % 60)
    : two(Math.floor(minutes / 60)) + ':' + two(minutes % 60) + ':' + two(seconds % 60)
  return ms % 1000 ? base + '.' + String(ms % 1000).padStart(3, '0').replace(/0+$/, '') : base
}
