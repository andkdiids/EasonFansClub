'use client'

import { usePathname } from 'next/navigation'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { entertainmentPalette, parseEntertainmentTheme, type EntertainmentTheme } from '@/lib/entertainment-theme'

type SaveStage = 'idle' | 'saving' | 'error'
type ThemeControls = { theme: EntertainmentTheme; status: SaveStage; apply: (value: EntertainmentTheme, immediate?: boolean) => void; flush: () => void }
const ThemeContext = createContext<ThemeControls | null>(null)
const preferenceEndpoint = '/api/profile/entertainment-theme'

export function useEntertainmentTheme() {
  return useContext(ThemeContext)
}

export function EntertainmentThemeFrame({ children, viewerId, initialTheme, route }: Readonly<{
  children: ReactNode; viewerId: string | null; initialTheme: EntertainmentTheme; route: 'games' | 'legacy'
}>) {
  const pathname = usePathname()
  const excluded = route === 'games' && /^\/games\/daily-prescription(?:\/|$)/.test(pathname)
  const [appearance, setAppearance] = useState({ viewerId, theme: initialTheme, status: 'idle' as SaveStage })
  const state = useRef({ viewerId, theme: initialTheme, saved: initialTheme, sending: false, revision: 0, timer: undefined as ReturnType<typeof setTimeout> | undefined })
  const cacheKey = viewerId ? `ecfc:entertainment-theme:${viewerId}` : null
  const currentTheme = appearance.viewerId === viewerId ? appearance.theme : initialTheme

  const flush = useCallback(function flushPreference() {
    if (!viewerId || excluded) return
    const request = state.current
    if (request.viewerId !== viewerId) return
    clearTimeout(request.timer)
    request.timer = undefined
    if (request.sending || request.theme === request.saved) return
    request.sending = true
    const choice = request.theme
    setAppearance({ viewerId, theme: choice, status: 'saving' })
    void fetch(preferenceEndpoint, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: choice }), keepalive: true,
    }).then(async (response) => {
      if (!response.ok) throw new Error('save error')
      const payload = await response.json()
      const saved = parseEntertainmentTheme(payload.theme)
      if (saved === undefined) throw new Error('invalid saved theme')
      if (state.current !== request) return
      request.saved = saved
      if (cacheKey) {
        try { localStorage.setItem(cacheKey, JSON.stringify(saved)) } catch {}
      }
      if (request.theme === choice) setAppearance({ viewerId, theme: saved, status: 'idle' })
    }).catch(() => {
      if (state.current === request && request.theme === choice) setAppearance({ viewerId, theme: choice, status: 'error' })
    }).finally(() => {
      request.sending = false
      if (state.current === request && request.theme !== choice && !request.timer) flushPreference()
    })
  }, [cacheKey, excluded, viewerId])

  const apply = useCallback((theme: EntertainmentTheme, immediate = true) => {
    const request = state.current
    if (!viewerId || excluded || request.viewerId !== viewerId) return
    request.revision++
    request.theme = theme
    setAppearance({ viewerId, theme, status: request.sending || theme !== request.saved ? 'saving' : 'idle' })
    clearTimeout(request.timer)
    request.timer = undefined
    if (immediate) flush()
    else request.timer = setTimeout(flush, 360)
  }, [excluded, flush, viewerId])

  useEffect(() => {
    const existing = state.current
    if (existing.viewerId === viewerId) return
    clearTimeout(existing.timer)
    state.current = { viewerId, theme: initialTheme, saved: initialTheme, sending: false, revision: 0, timer: undefined }
    setAppearance({ viewerId, theme: initialTheme, status: 'idle' })
  }, [initialTheme, viewerId])

  useEffect(() => {
    if (!cacheKey || !viewerId || excluded) return
    let stopped = false
    const accept = (value: unknown, request = state.current) => {
      const theme = parseEntertainmentTheme(value)
      if (theme === undefined || stopped || state.current !== request || request.viewerId !== viewerId || request.sending || request.theme !== request.saved) return
      request.theme = request.saved = theme
      setAppearance({ viewerId, theme, status: 'idle' })
    }
    const refresh = () => {
      const request = state.current
      const revision = request.revision
      void fetch(preferenceEndpoint, { cache: 'no-store' })
        .then((response) => response.ok ? response.json() : null)
        .then((result) => { if (result && revision === request.revision) accept(result.theme, request) })
        .catch(() => {})
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key !== cacheKey || event.newValue === null) return
      try { accept(JSON.parse(event.newValue)) } catch {}
    }
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    window.addEventListener('storage', onStorage)
    window.addEventListener('pagehide', flush)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pagehide', flush)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [cacheKey, excluded, flush, viewerId])

  const controls = useMemo(() => ({ theme: currentTheme, apply, flush, status: appearance.viewerId === viewerId ? appearance.status : 'idle' as const }), [appearance.status, appearance.viewerId, apply, currentTheme, flush, viewerId])
  const css = useMemo(() => {
    if (currentTheme === null) return undefined
    const palette = entertainmentPalette(currentTheme)
    return Object.fromEntries(Object.entries(palette).map(([key, value]) => [`--es-${key.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`)}`, value])) as CSSProperties
  }, [currentTheme])

  if (excluded) return <div className="daily-prescription-route-root">{children}</div>
  return <ThemeContext.Provider value={viewerId ? controls : null}>
    <div className={route === 'games' ? 'games-route-root games-center-background games-full-width' : undefined}
      data-entertainment-theme={currentTheme ?? undefined} style={css}>
      {children}
    </div>
  </ThemeContext.Provider>
}
