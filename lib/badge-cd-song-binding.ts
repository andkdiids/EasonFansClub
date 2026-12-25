export const CD_PREVIEW_LIMIT_MS = 60_000
export type CdSongBindingInput = { songId: string; startMs: number; durationMs: number; enabled: boolean }
export function parseCdSongBinding(value: unknown): CdSongBindingInput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Partial<CdSongBindingInput>
  if (typeof v.songId !== 'string' || !/^[a-zA-Z0-9_-]{1,191}$/.test(v.songId)
    || typeof v.startMs !== 'number' || !Number.isSafeInteger(v.startMs) || v.startMs < 0
    || typeof v.durationMs !== 'number' || !Number.isSafeInteger(v.durationMs) || v.durationMs < 1
    || v.durationMs > CD_PREVIEW_LIMIT_MS || !Number.isSafeInteger(v.startMs + v.durationMs)
    || v.startMs + v.durationMs > 2147483647 || typeof v.enabled !== 'boolean') return null
  return { songId:v.songId, startMs:v.startMs, durationMs:v.durationMs, enabled:v.enabled }
}
export function validCdSongRange(binding: CdSongBindingInput, sourceDurationMs: number | null, catalogSeconds: number | null) {
  const limit=sourceDurationMs ?? (catalogSeconds === null ? null : catalogSeconds * 1000)
  return limit !== null && Number.isSafeInteger(limit) && limit > 0 && binding.startMs + binding.durationMs <= limit
}
