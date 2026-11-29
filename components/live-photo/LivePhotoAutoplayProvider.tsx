'use client'

import { createContext, useCallback, useContext, useEffect, useRef, type ReactNode } from 'react'
import { LIVE_PHOTO_MAX_UNPRODUCTIVE_TURNS, LIVE_PHOTO_MIN_PRODUCTIVE_PLAY_MS } from '@/lib/live-photo-playback'

export type LivePhotoPlaybackApi = Readonly<{
  play: () => void
  stop: () => void
}>

export type LivePhotoAutoplayContextValue = Readonly<{
  /** Registers a clip and returns a release function. Never grants the same id twice. */
  requestTurn: (id: string, api: LivePhotoPlaybackApi) => () => void
  /** A clip finished (ended, failed or was stopped by the user). */
  notifySettled: (id: string) => void
}>

const LivePhotoAutoplayContext = createContext<LivePhotoAutoplayContextValue | null>(null)

/**
 * Visit-scoped auto-play for Live Photos.
 *
 * The whole post visit shares one player: a clip only starts when nothing else
 * is playing, each media is played at most once, and the next clip starts only
 * after the previous one has settled. Because the provider is mounted by the
 * post media block, leaving and re-entering the post creates a new visit and
 * therefore a new budget.
 */
export function LivePhotoAutoplayProvider({
  enabled = true, children,
}: Readonly<{ enabled?: boolean; children: ReactNode }>) {
  const queueRef = useRef<Array<{ id: string; api: LivePhotoPlaybackApi; order: number }>>([])
  const playedRef = useRef(new Set<string>())
  const activeIdRef = useRef<string | null>(null)
  const activeStartedAtRef = useRef(0)
  const unproductiveRef = useRef(0)
  const queueClosedRef = useRef(false)
  const orderRef = useRef(0)
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  const drain = useCallback(() => {
    if (!enabledRef.current || queueClosedRef.current || activeIdRef.current !== null) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    const next = queueRef.current.find((registration) => !playedRef.current.has(registration.id))
    if (!next) return
    // Mark before starting: a clip that fails must not be retried in a loop.
    playedRef.current.add(next.id)
    activeIdRef.current = next.id
    activeStartedAtRef.current = Date.now()
    next.api.play()
  }, [])

  const requestTurn = useCallback((id: string, api: LivePhotoPlaybackApi) => {
    if (!enabledRef.current || playedRef.current.has(id)) return () => {}
    orderRef.current += 1
    queueRef.current = [
      ...queueRef.current.filter((registration) => registration.id !== id),
      { id, api, order: orderRef.current },
    ]
    drain()
    return () => {
      queueRef.current = queueRef.current.filter((registration) => registration.id !== id)
      if (activeIdRef.current === id) {
        activeIdRef.current = null
        api.stop()
        drain()
      }
    }
  }, [drain])

  const notifySettled = useCallback((id: string) => {
    if (activeIdRef.current !== id) return
    const elapsedMs = Date.now() - activeStartedAtRef.current
    activeIdRef.current = null
    if (elapsedMs < LIVE_PHOTO_MIN_PRODUCTIVE_PLAY_MS) {
      unproductiveRef.current += 1
      // A browser that blocks auto-play settles instantly. Close the queue for
      // this visit rather than pretending every clip in the post had a turn.
      if (unproductiveRef.current >= LIVE_PHOTO_MAX_UNPRODUCTIVE_TURNS) {
        queueClosedRef.current = true
        return
      }
    } else {
      unproductiveRef.current = 0
    }
    drain()
  }, [drain])

  // A visit that comes back into the foreground may still have clips waiting.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') drain()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [drain])

  return (
    <LivePhotoAutoplayContext.Provider value={{ requestTurn, notifySettled }}>
      {children}
    </LivePhotoAutoplayContext.Provider>
  )
}

/** Returns null outside a detail page, which simply disables auto-play. */
export function useLivePhotoAutoplay() {
  return useContext(LivePhotoAutoplayContext)
}
