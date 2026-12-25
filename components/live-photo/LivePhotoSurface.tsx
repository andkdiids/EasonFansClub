'use client'

import { AccountMediaImage, useAccountMediaURL } from '@/components/WebAccountMedia'
import { stripWebAccountMediaReadView } from '@/lib/web-account-media-view'
import { useCallback, useEffect, useRef, useState } from 'react'
import { LivePhotoBadge } from '@/components/live-photo/LivePhotoBadge'
import { useLivePhotoAutoplay } from '@/components/live-photo/LivePhotoAutoplayProvider'
import {
  LIVE_PHOTO_AUTOPLAY_VIEWPORT_RATIO,
  LIVE_PHOTO_REVEAL_TIMEOUT_MS,
  isLivePhotoVideoVisible,
  livePhotoFailureHint,
  nextLivePhotoState,
  resolveFirstFrameStrategy,
  shouldFallBackToCover,
  shouldStartLivePhoto,
  type LivePhotoEvent,
  type LivePhotoState,
} from '@/lib/live-photo-playback'
import {
  createLivePhotoDiagnostics,
  detectLivePhotoEnvironment,
  formatLivePhotoDiagnostics,
} from '@/lib/live-photo-diagnostics'
import { sameMediaAspect, type MediaSize } from '@/lib/media-aspect'

/** Only one live photo may play and make sound anywhere on the page. */
let activePlayback: { token: number; stop: () => void } | null = null

export type LivePhotoPlaybackOptions = Readonly<{
  mediaId?: string
  /** Auto-play starts muted and never inherits the previous clip's sound setting. */
  silent?: boolean
}>

export type LivePhotoPlaybackController = Readonly<{
  state: LivePhotoState
  playing: boolean
  busy: boolean
  muted: boolean
  /** Decoded size of the first real frame, once one exists. */
  frameSize: MediaSize | null
  setMuted: (updater: boolean | ((current: boolean) => boolean)) => void
  play: (options?: LivePhotoPlaybackOptions) => boolean
  stop: () => void
  toggle: () => void
  videoRef: (element: HTMLVideoElement | null) => void
  handleEnded: () => void
  handleError: () => void
  diagnosticsText: () => string
}>

/**
 * Owns one clip's state machine.
 *
 * Two rules matter and both live here rather than in CSS:
 * 1. `src` is attached only when playback is requested, so a feed of live
 *    photos still downloads nothing up front.
 * 2. The moving picture is revealed only after a real frame is decoded, or a
 *    `requestVideoFrameCallback` fired — never merely because `play()`
 *    resolved. A player that takes over the element (WeChat/X5) or a clip that
 *    stalls therefore leaves the still cover in place instead of a black box.
 */
export function useLivePhotoPlayback(
  sourceVideoUrl: string | null,
  options: LivePhotoPlaybackOptions = {},
): LivePhotoPlaybackController {
  const videoUrl = useAccountMediaURL(sourceVideoUrl)
  const { mediaId = 'live-photo' } = options
  const [state, setState] = useState<LivePhotoState>('idle')
  const [muted, setMutedState] = useState(true)
  const [frameSize, setFrameSize] = useState<MediaSize | null>(null)
  const stateRef = useRef<LivePhotoState>('idle')
  const mutedRef = useRef(true)
  const defaultSilentRef = useRef(options.silent)
  const videoElementRef = useRef<HTMLVideoElement | null>(null)
  const loadedSrcRef = useRef<string | null>(null)
  const tokenRef = useRef(0)
  const startedAtRef = useRef(0)
  const attemptSilentRef = useRef(false)
  const revealTimeoutRef = useRef<number | null>(null)
  const diagnosticsRef = useRef(createLivePhotoDiagnostics(mediaId))

  stateRef.current = state
  mutedRef.current = muted
  defaultSilentRef.current = options.silent

  const dispatch = useCallback((event: LivePhotoEvent) => {
    setState((current) => nextLivePhotoState(current, event))
  }, [])

  /**
   * An auto-play attempt that fails must leave the surface looking untouched:
   * no error badge, no retry loop. A failure the reader asked for is surfaced.
   */
  const failOrRevert = useCallback((event: LivePhotoEvent) => {
    dispatch(attemptSilentRef.current ? 'stop' : event)
  }, [dispatch])

  const clearRevealTimeout = useCallback(() => {
    if (revealTimeoutRef.current !== null) {
      window.clearTimeout(revealTimeoutRef.current)
      revealTimeoutRef.current = null
    }
  }, [])

  const stop = useCallback(() => {
    const video = videoElementRef.current
    clearRevealTimeout()
    if (video) {
      try { video.pause() } catch { /* a detached element cannot pause */ }
    }
    if (activePlayback?.token === tokenRef.current) activePlayback = null
    diagnosticsRef.current.record('stop', { from: stateRef.current })
    dispatch('stop')
  }, [clearRevealTimeout, dispatch])

  const armRevealTimeout = useCallback(() => {
    clearRevealTimeout()
    revealTimeoutRef.current = window.setTimeout(() => {
      revealTimeoutRef.current = null
      const video = videoElementRef.current
      const elapsedMs = Date.now() - startedAtRef.current
      const readyState = video?.readyState ?? -1
      diagnosticsRef.current.record('reveal-check', {
        readyState,
        networkState: video?.networkState ?? -1,
        elapsedMs,
      })
      if (video && !shouldFallBackToCover({ state: stateRef.current, readyState, elapsedMs })) {
        // Frames decoded even though the frame callback stayed quiet: the
        // picture is real, so reveal it rather than dropping a working clip.
        setFrameSize({ width: video.videoWidth, height: video.videoHeight })
        dispatch('first-frame')
        return
      }
      if (video) {
        try { video.pause() } catch { /* ignore */ }
      }
      if (activePlayback?.token === tokenRef.current) activePlayback = null
      diagnosticsRef.current.record('reveal-timeout', { elapsedMs, readyState })
      failOrRevert('reveal-timeout')
    }, LIVE_PHOTO_REVEAL_TIMEOUT_MS)
  }, [clearRevealTimeout, dispatch, failOrRevert])

  const play = useCallback((playOptions: LivePhotoPlaybackOptions = {}) => {
    const video = videoElementRef.current
    if (!videoUrl || !video || !shouldStartLivePhoto(stateRef.current)) return false
    const silent = Boolean(playOptions.silent ?? defaultSilentRef.current)
    attemptSilentRef.current = silent

    // One clip at a time: starting a second one stops the first.
    activePlayback?.stop()
    tokenRef.current += 1
    const token = tokenRef.current
    activePlayback = { token, stop }
    startedAtRef.current = Date.now()

    const nextMuted = silent ? true : mutedRef.current
    if (silent) setMutedState(true)
    mutedRef.current = nextMuted
    video.muted = nextMuted

    diagnosticsRef.current.record(silent ? 'autoplay-request' : 'tap-request', {
      muted: nextMuted,
      mediaId: playOptions.mediaId ?? mediaId,
    })
    setFrameSize(null)
    dispatch('request')

    // Lazy source: bytes only go on the wire once playback is actually asked for.
    if (loadedSrcRef.current !== videoUrl) {
      loadedSrcRef.current = videoUrl
      video.setAttribute('src', videoUrl)
      video.load()
    }

    const attempt = video.play()
    if (attempt && typeof attempt.catch === 'function') {
      attempt.catch((error: unknown) => {
        diagnosticsRef.current.record('play-rejected', {
          message: error instanceof Error ? error.message : String(error),
          readyState: video.readyState,
        })
        if (activePlayback?.token === token) activePlayback = null
        clearRevealTimeout()
        failOrRevert('error')
      })
    }
    armRevealTimeout()
    return true
  }, [armRevealTimeout, clearRevealTimeout, dispatch, failOrRevert, mediaId, stop, videoUrl])

  const setMuted = useCallback((updater: boolean | ((current: boolean) => boolean)) => {
    setMutedState((current) => {
      const next = typeof updater === 'function' ? updater(current) : updater
      mutedRef.current = next
      const video = videoElementRef.current
      if (video) video.muted = next
      diagnosticsRef.current.record('mute', { muted: next })
      return next
    })
  }, [])

  const toggle = useCallback(() => {
    if (stateRef.current === 'playing' || stateRef.current === 'starting') stop()
    else play()
  }, [play, stop])

  const handleEnded = useCallback(() => {
    diagnosticsRef.current.record('ended', { duration: videoElementRef.current?.duration ?? -1 })
    clearRevealTimeout()
    if (activePlayback?.token === tokenRef.current) activePlayback = null
    dispatch('ended')
  }, [clearRevealTimeout, dispatch])

  const handleError = useCallback(() => {
    const video = videoElementRef.current
    diagnosticsRef.current.record('media-error', {
      code: video?.error?.code ?? -1,
      message: video?.error?.message ?? '',
      networkState: video?.networkState ?? -1,
    })
    clearRevealTimeout()
    if (activePlayback?.token === tokenRef.current) activePlayback = null
    failOrRevert('error')
  }, [clearRevealTimeout, failOrRevert])

  // Positive first-frame tracking. Without it a black frame would be revealed
  // the moment `play()` resolved — the exact symptom this repair targets.
  useEffect(() => {
    if (state !== 'starting') return undefined
    const video = videoElementRef.current
    if (!video) return undefined
    let cancelled = false
    let frameCallbackId: number | null = null

    const reveal = (source: string) => {
      if (cancelled) return
      const readyState = video.readyState
      if (readyState < 2) return
      diagnosticsRef.current.record('first-frame', {
        source,
        readyState,
        width: video.videoWidth,
        height: video.videoHeight,
        dtMs: Date.now() - startedAtRef.current,
      })
      setFrameSize({ width: video.videoWidth, height: video.videoHeight })
      clearRevealTimeout()
      dispatch('first-frame')
    }

    const strategy = resolveFirstFrameStrategy({
      hasFrameCallback: typeof video.requestVideoFrameCallback === 'function',
    })

    if (strategy === 'frame-callback') {
      frameCallbackId = video.requestVideoFrameCallback(() => reveal('requestVideoFrameCallback'))
      return () => {
        cancelled = true
        if (frameCallbackId !== null && typeof video.cancelVideoFrameCallback === 'function') {
          video.cancelVideoFrameCallback(frameCallbackId)
        }
      }
    }

    // Engines without rVFC: a decoded frame is the strongest signal available.
    const onReady = () => reveal('ready-state')
    video.addEventListener('loadeddata', onReady)
    video.addEventListener('playing', onReady)
    return () => {
      cancelled = true
      video.removeEventListener('loadeddata', onReady)
      video.removeEventListener('playing', onReady)
    }
  }, [clearRevealTimeout, dispatch, state])

  // A backgrounded tab must not keep a clip (or its sound) running.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined
    const onHidden = () => {
      if (document.visibilityState === 'hidden') stop()
    }
    document.addEventListener('visibilitychange', onHidden)
    const retire = () => {stop();loadedSrcRef.current=null;videoElementRef.current?.removeAttribute('src');videoElementRef.current?.load()}
    window.addEventListener('ecfc:account-view-invalidated',retire)
    window.addEventListener('pagehide', stop)
    return () => {
      window.removeEventListener('ecfc:account-view-invalidated',retire)
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', stop)
    }
  }, [stop])

  useEffect(() => () => {
    clearRevealTimeout()
    if (activePlayback?.token === tokenRef.current) activePlayback = null
  }, [clearRevealTimeout])

  const videoRef = useCallback((element: HTMLVideoElement | null) => {
    videoElementRef.current = element
    if (element) element.muted = mutedRef.current
  }, [])

  const diagnosticsText = useCallback(() => {
    const environment = detectLivePhotoEnvironment({
      userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
      devicePixelRatio: typeof window === 'undefined' ? 0 : window.devicePixelRatio,
      viewportWidth: typeof window === 'undefined' ? 0 : window.innerWidth,
      viewportHeight: typeof window === 'undefined' ? 0 : window.innerHeight,
      supportsFrameCallback: typeof HTMLVideoElement !== 'undefined'
        && typeof HTMLVideoElement.prototype.requestVideoFrameCallback === 'function',
      prefersReducedMotion: typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    })
    const video = videoElementRef.current
    diagnosticsRef.current.record('snapshot', {
      readyState: video?.readyState ?? -1,
      networkState: video?.networkState ?? -1,
      currentSrc: stripWebAccountMediaReadView(video?.currentSrc ?? ''),
    })
    return formatLivePhotoDiagnostics({
      mediaId,
      environment,
      entries: diagnosticsRef.current.entries(),
    })
  }, [mediaId])

  return {
    state,
    playing: state === 'playing',
    busy: state === 'starting',
    muted,
    frameSize,
    setMuted,
    play,
    stop,
    toggle,
    videoRef,
    handleEnded,
    handleError,
    diagnosticsText,
  }
}

export type LivePhotoPlaybackProps = Readonly<{
  controller: LivePhotoPlaybackController
  videoUrl: string | null
  badgeClassName?: string
  variant?: 'inline' | 'viewer'
  onDiagnostics?: () => void
}>

/**
 * The badge and the (hidden until proven) video layer. The cover underneath is
 * owned by the caller and stays mounted in every state.
 */
export function LivePhotoPlayback({
  controller, videoUrl, badgeClassName = '', variant = 'inline', onDiagnostics,
}: LivePhotoPlaybackProps) {
  if (!videoUrl) return null
  const visible = isLivePhotoVideoVisible(controller.state)
  const hint = livePhotoFailureHint(controller.state)

  return (
    <>
      <div className={`live-photo-controls${variant === 'viewer' ? ' is-viewer' : ''}${badgeClassName ? ` ${badgeClassName}` : ''}`}>
        <LivePhotoBadge
          state={controller.state}
          muted={controller.muted}
          onToggle={controller.toggle}
        />
        {onDiagnostics ? (
          <button
            type="button"
            className="live-photo-diagnostics"
            onClick={(event) => { event.preventDefault(); event.stopPropagation(); onDiagnostics() }}
          >
            复制诊断
          </button>
        ) : null}
      </div>
      <div
        className={`live-photo-video-layer${visible ? ' is-visible' : ''}${variant === 'viewer' ? ' is-viewer' : ''}`}
        aria-hidden={!visible}
        onClick={(event) => event.stopPropagation()}
      >
        <video
          ref={controller.videoRef}
          // No `src` and no `autoPlay`: playback always starts from an explicit
          // request, so this element never downloads on its own.
          preload="none"
          playsInline
          muted={controller.muted}
          controls={false}
          disablePictureInPicture
          // WeChat's Android WebView honours the prefixed form; keeping both is
          // what stops the native player from taking the clip full screen.
          {...{ 'webkit-playsinline': 'true' }}
          onEnded={controller.handleEnded}
          onError={controller.handleError}
        />
        {visible ? (
          <button
            type="button"
            className="live-photo-sound"
            aria-label={controller.muted ? '开启实况照片声音' : '关闭实况照片声音'}
            onClick={(event) => { event.stopPropagation(); controller.setMuted((current) => !current) }}
          >
            {controller.muted ? '开启声音' : '关闭声音'}
          </button>
        ) : null}
      </div>
      {hint ? <span className="live-photo-hint" role="status">{hint}</span> : null}
    </>
  )
}

export type LivePhotoSurfaceProps = Readonly<{
  coverUrl: string
  videoUrl?: string | null
  alt: string
  mediaId?: string
  imageClassName?: string
  buttonClassName?: string
  className?: string
  onOpen?: () => void
  loading?: 'lazy' | 'eager'
  fetchPriority?: 'high' | 'low' | 'auto'
  onError?: () => void
  /** Detail page: play this clip once, muted, without a tap. */
  autoPlayOnce?: boolean
  /** True while a full-screen viewer owns the screen. */
  paused?: boolean
  onDiagnostics?: () => void
  /** Reports the still cover's decoded size so the caller can size the box. */
  onMediaLoad?: (size: MediaSize) => void
}>

/**
 * Inline surface: the still cover is the only thing guaranteed to be visible.
 * The badge is the explicit, tappable entry to the clip.
 */
export function LivePhotoSurface({
  coverUrl, videoUrl, alt, mediaId, imageClassName = '', buttonClassName = '', className = '',
  onOpen, loading = 'lazy', fetchPriority = 'auto', onError,
  autoPlayOnce = false, paused = false, onDiagnostics, onMediaLoad,
}: LivePhotoSurfaceProps) {
  const controller = useLivePhotoPlayback(videoUrl ?? null, { mediaId })
  const surfaceRef = useRef<HTMLDivElement | null>(null)
  const [inView, setInView] = useState(false)
  const [coverSize, setCoverSize] = useState<MediaSize | null>(null)
  const autoplay = useLivePhotoAutoplay()
  const { state, stop: stopPlayback } = controller
  const turnKey = mediaId ?? coverUrl
  // A clip that is shaped differently from its still is letterboxed, never
  // cropped; the attribute makes that difference auditable instead of silent.
  const aspectMismatch = Boolean(controller.frameSize && coverSize && !sameMediaAspect(controller.frameSize, coverSize))
  // `controller` is a fresh object every render; the callbacks inside it are
  // stable, and the effects below must key off those to avoid a request/stop
  // loop on every re-render.
  const controllerRef = useRef(controller)
  controllerRef.current = controller

  // Scrolling a playing clip out of view stops it instead of leaving audio
  // running from an invisible card in the feed.
  useEffect(() => {
    const element = surfaceRef.current
    if (!element || !videoUrl || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        setInView(entry.isIntersecting && entry.intersectionRatio >= LIVE_PHOTO_AUTOPLAY_VIEWPORT_RATIO)
        if (!entry.isIntersecting) stopPlayback()
      }
    }, { threshold: [0, LIVE_PHOTO_AUTOPLAY_VIEWPORT_RATIO] })
    observer.observe(element)
    return () => observer.disconnect()
  }, [stopPlayback, videoUrl])

  // Auto-play is a per-visit courtesy: the provider owns the order and never
  // grants the same media twice.
  useEffect(() => {
    if (!autoplay || !autoPlayOnce || !videoUrl || paused || !inView) return undefined
    return autoplay.requestTurn(turnKey, {
      play: () => { controllerRef.current.play({ silent: true }) },
      stop: () => controllerRef.current.stop(),
    })
  }, [autoplay, autoPlayOnce, inView, paused, turnKey, videoUrl])

  // Hand the turn back as soon as this clip is done, so the next one may start.
  // Only real transitions count: a mount that is already `idle` must not settle
  // the turn the provider has just granted in the same commit — doing so made
  // the queue believe the clip had finished before it ever played.
  const settledStateRef = useRef(state)
  useEffect(() => {
    const previous = settledStateRef.current
    settledStateRef.current = state
    if (previous === state) return
    if (state === 'idle' || state === 'failed') autoplay?.notifySettled(turnKey)
  }, [autoplay, state, turnKey])

  useEffect(() => {
    if (paused) controllerRef.current.stop()
  }, [paused])

  return (
    <div
      ref={surfaceRef}
      className={`live-photo-surface ${className}`}
      data-live-photo-aspect={controller.frameSize && coverSize ? (aspectMismatch ? 'mismatch' : 'match') : undefined}
    >
      <button
        type="button"
        className={buttonClassName}
        aria-label={alt}
        onClick={(event) => {
          // Without preventDefault the surrounding card link would still do a
          // full-page navigation after the handler was stopped.
          event.preventDefault()
          event.stopPropagation()
          onOpen?.()
        }}
      >
        <AccountMediaImage
          src={coverUrl}
          alt={alt}
          draggable={false}
          loading={loading}
          fetchPriority={fetchPriority}
          decoding="async"
          className={imageClassName}
          onError={onError}
          // Same hydration race as a plain still: a cover decoded before the
          // handler was attached must still report its size.
          ref={(node) => {
            if (!node?.complete || !node.naturalWidth || !node.naturalHeight) return
            onMediaLoad?.({ width: node.naturalWidth, height: node.naturalHeight })
          }}
          onLoad={(event) => {
            const image = event.currentTarget
            const next = { width: image.naturalWidth, height: image.naturalHeight }
            if (!next.width || !next.height) return
            setCoverSize((current) => (current && current.width === next.width && current.height === next.height ? current : next))
            onMediaLoad?.(next)
          }}
        />
      </button>
      <LivePhotoPlayback controller={controller} videoUrl={videoUrl ?? null} onDiagnostics={onDiagnostics} />
    </div>
  )
}
