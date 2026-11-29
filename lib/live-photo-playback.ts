/**
 * Live Photo playback rules, kept free of DOM access so they can be unit
 * tested with `tsx --test`.
 *
 * The states encode the one invariant the UI depends on: the moving picture is
 * only ever revealed after a real frame has been decoded. A player that takes
 * over the element (WeChat/X5 native layer) or a clip that never decodes can
 * therefore never leave a black rectangle on top of the still cover.
 */
export type LivePhotoState = 'idle' | 'starting' | 'playing' | 'failed'

export type LivePhotoEvent =
  | 'request'
  | 'first-frame'
  | 'stop'
  | 'ended'
  | 'error'
  | 'reveal-timeout'

/** How long a clip may stay in `starting` before the cover is restored. */
export const LIVE_PHOTO_REVEAL_TIMEOUT_MS = 6_000

/** A clip only auto-plays when this much of it is on screen. */
export const LIVE_PHOTO_AUTOPLAY_VIEWPORT_RATIO = 0.6

/**
 * Retry budget for a clip that failed on its own (network, codec, container).
 * One silent retry covers a transient proxy miss; after that the media is left
 * on its still cover until the user asks again.
 */
export const LIVE_PHOTO_MAX_SILENT_RETRIES = 1

/**
 * A clip that reports back sooner than this never really played. Counting those
 * lets a device that blocks auto-play close the queue instead of marching
 * through every clip in the post.
 */
export const LIVE_PHOTO_MIN_PRODUCTIVE_PLAY_MS = 900

/** Two unproductive turns in a row mean auto-play is unavailable here. */
export const LIVE_PHOTO_MAX_UNPRODUCTIVE_TURNS = 2

export function nextLivePhotoState(state: LivePhotoState, event: LivePhotoEvent): LivePhotoState {
  switch (event) {
    case 'request':
      // A manual request always wins, including a retry after a failure.
      return state === 'playing' || state === 'starting' ? state : 'starting'
    case 'first-frame':
      return state === 'starting' ? 'playing' : state
    case 'stop':
    case 'ended':
      return 'idle'
    case 'error':
    case 'reveal-timeout':
      // Only a session that is still on its way up may fall back; a frame that
      // is already on screen is never replaced by a failure state.
      return state === 'playing' ? state : 'failed'
    default:
      return state
  }
}

/** The video layer is painted only here; every other state shows the cover. */
export function isLivePhotoVideoVisible(state: LivePhotoState) {
  return state === 'playing'
}

export function isLivePhotoBusy(state: LivePhotoState) {
  return state === 'starting'
}

/**
 * `failed` deliberately keeps the cover: the media must still look like a
 * normal photo, and the badge stays tappable for a manual retry.
 */
export function livePhotoCoverVisible(state: LivePhotoState) {
  return !isLivePhotoVideoVisible(state)
}

/**
 * The badge keeps the product's LIVE mark as its identity. It only switches to a
 * verb while the clip is actually busy or running, so "LIVE" always reads as the
 * entry point rather than as a state.
 */
export function livePhotoBadgeText(state: LivePhotoState) {
  if (state === 'starting') return '加载中'
  if (state === 'playing') return '停止'
  return 'LIVE'
}

export function livePhotoBadgeAriaLabel(state: LivePhotoState, muted: boolean) {
  if (state === 'starting') return '实况照片加载中'
  if (state === 'playing') return '停止播放实况照片'
  if (state === 'failed') return '重新播放实况照片'
  return muted ? '播放实况照片（静音）' : '播放实况照片'
}

/** A failure hint must never be a modal: it only explains the cover. */
export function livePhotoFailureHint(state: LivePhotoState) {
  return state === 'failed' ? '实况播放失败，已显示封面' : null
}

export function shouldStartLivePhoto(state: LivePhotoState) {
  return state !== 'starting'
}

/**
 * Auto-play is allowed once per post visit, only when the media is actually on
 * screen, the tab is visible, and no other clip already holds the player.
 */
export function canAutoPlayLivePhoto(input: Readonly<{
  autoPlayEnabled: boolean
  alreadyPlayed: boolean
  visible: boolean
  pageVisible: boolean
  anotherClipActive: boolean
  state: LivePhotoState
}>) {
  return input.autoPlayEnabled
    && !input.alreadyPlayed
    && input.visible
    && input.pageVisible
    && !input.anotherClipActive
    && input.state === 'idle'
}

/** `requestVideoFrameCallback` is the only positive "a frame is on screen" signal. */
export function resolveFirstFrameStrategy(input: Readonly<{
  hasFrameCallback: boolean
}>) {
  return input.hasFrameCallback ? 'frame-callback' : 'ready-state'
}

/**
 * Browsers that silently refuse playback resolve `play()` without ever
 * decoding a frame; the reveal timeout is the only backstop for those.
 */
export function shouldFallBackToCover(input: Readonly<{
  state: LivePhotoState
  readyState: number
  elapsedMs: number
}>) {
  return input.state === 'starting'
    && input.readyState < 2
    && input.elapsedMs >= LIVE_PHOTO_REVEAL_TIMEOUT_MS
}
