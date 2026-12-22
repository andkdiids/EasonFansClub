// Dormant CD preview policy. A caller must derive identity, prize visibility and
// rights evidence from trusted server records, never from a request's JSON.
export const CD_PREVIEW_MAX_MS = 60_000
const opaqueId = /^[A-Za-z0-9_-]{1,80}$/

export type CdPreview = Readonly<{
  clipId: string
  revision: string
  streamPath: string
  durationMs: number
  expiresAtMs: number
  songId: string
  title: string
  artist: string
}>

type ClipIdentity = Readonly<{ clipId: string; revision: string; songId: string }>
export type CdPreviewPolicy = Readonly<{
  nowMs: number
  featureEnabled: boolean
  viewerAllowed: boolean
  visibility: 'BROWSABLE' | 'HIDDEN' | 'UNAVAILABLE'
  binding: (ClipIdentity & Readonly<{ enabled: boolean; startMs: number; requestedMs: number }>) | null
  song: Readonly<{ id: string; published: boolean; title: string; artist: string }> | null
  rights: (ClipIdentity & Readonly<{
    evidenceRef: string
    approved: boolean
    revoked: boolean
    scope: 'ANGEL_GIFT_CD_PREVIEW'
    viewerInScope: boolean
    startsAtMs: number
    expiresAtMs: number
    excerptStartMs: number
    excerptEndMs: number
  }>) | null
  clip: (ClipIdentity & Readonly<{
    storage: 'PRIVATE_PRECLIPPED'
    verified: boolean
    sourceStartMs: number
    playableDurationMs: number
  }>) | null
}>

const ms = (value: number) => Number.isSafeInteger(value) && value >= 0
const sameClip = (a: ClipIdentity, b: ClipIdentity) =>
  a.clipId === b.clipId && a.revision === b.revision && a.songId === b.songId
const displayText = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0 && value.length <= 256

export function cdPreviewStreamPath(clipId: string, revision: string) {
  if (!opaqueId.test(clipId) || !opaqueId.test(revision)) return null
  return `/api/angel-gift/cd-preview/${clipId}/audio?revision=${revision}`
}

// Uniform null deliberately discloses nothing about hidden prizes, bindings,
// authorization evidence or source files. Check this same policy on every
// future stream request, including HEAD/Range, and before issuing metadata.
export function resolveAuthorizedCdPreview(policy: CdPreviewPolicy): CdPreview | null {
  const { nowMs, binding, song, rights, clip } = policy
  if (policy.featureEnabled !== true || policy.viewerAllowed !== true || policy.visibility !== 'BROWSABLE'
    || binding?.enabled !== true || song?.published !== true || rights?.approved !== true
    || rights.revoked !== false || rights.viewerInScope !== true || rights.scope !== 'ANGEL_GIFT_CD_PREVIEW'
    || !displayText(rights.evidenceRef) || clip?.verified !== true || clip.storage !== 'PRIVATE_PRECLIPPED'
    || !sameClip(binding, clip) || !sameClip(binding, rights) || clip.songId !== song.id || !opaqueId.test(song.id)
    || !displayText(song.title) || !displayText(song.artist)) return null

  const timing = [nowMs, binding.startMs, binding.requestedMs, rights.startsAtMs, rights.expiresAtMs,
    rights.excerptStartMs, rights.excerptEndMs, clip.sourceStartMs, clip.playableDurationMs]
  if (!timing.every(ms) || nowMs < rights.startsAtMs || nowMs >= rights.expiresAtMs
    || binding.requestedMs < 1 || binding.requestedMs > CD_PREVIEW_MAX_MS
    || clip.playableDurationMs < 1 || clip.playableDurationMs > binding.requestedMs
    || clip.sourceStartMs !== binding.startMs || clip.sourceStartMs < rights.excerptStartMs
    || !ms(clip.sourceStartMs + clip.playableDurationMs)
    || clip.sourceStartMs + clip.playableDurationMs > rights.excerptEndMs) return null

  const streamPath = cdPreviewStreamPath(clip.clipId, clip.revision)
  if (!streamPath) return null
  return Object.freeze({
    clipId: clip.clipId, revision: clip.revision, songId: song.id, title: song.title, artist: song.artist,
    streamPath, durationMs: clip.playableDurationMs, expiresAtMs: rights.expiresAtMs,
  })
}

// Browser accepts only the exact revision-scoped same-origin path produced
// above. A URL substring match, CDN, arbitrary track.previewUrl, or privileged
// EasMUSIC resolver would turn this into an unsafe fallback.
export function parseCdPreview(value: unknown, nowMs: number): CdPreview | null {
  if (!value || typeof value !== 'object' || !ms(nowMs)) return null
  const v = value as Partial<CdPreview>
  if (typeof v.clipId !== 'string' || typeof v.revision !== 'string'
    || typeof v.songId !== 'string' || !opaqueId.test(v.songId)
    || !displayText(v.title) || !displayText(v.artist)
    || typeof v.durationMs !== 'number' || !ms(v.durationMs) || v.durationMs < 1 || v.durationMs > CD_PREVIEW_MAX_MS
    || typeof v.expiresAtMs !== 'number' || !ms(v.expiresAtMs) || nowMs >= v.expiresAtMs) return null
  const streamPath = cdPreviewStreamPath(v.clipId, v.revision)
  if (!streamPath || streamPath !== v.streamPath) return null
  return Object.freeze({
    clipId: v.clipId, revision: v.revision, songId: v.songId, title: v.title, artist: v.artist,
    streamPath, durationMs: v.durationMs, expiresAtMs: v.expiresAtMs,
  })
}