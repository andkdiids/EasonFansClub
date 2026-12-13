'use client'

import { usePathname } from 'next/navigation'
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { entertainmentPalette, parseEntertainmentTheme, type EntertainmentTheme } from '@/lib/entertainment-theme'

type SaveStage = 'idle' | 'saving' | 'error'
type ThemeControls = { theme: EntertainmentTheme; status: SaveStage; apply: (value: EntertainmentTheme, immediate?: boolean) => void; flush: () => void }
type Preference = {
  viewerId: string; desired: EntertainmentTheme; saved: EntertainmentTheme; listed: EntertainmentTheme
  status: SaveStage; revision: number; readSequence: number; sending: boolean
  timer?: ReturnType<typeof setTimeout>; listeners: Set<() => void>
}
const ThemeContext = createContext<ThemeControls | null>(null)
const ViewerContext = createContext<string | null>(null)
const preferenceEndpoint = '/api/profile/entertainment-theme'
let retained: Preference | undefined
const footerOwner = new WeakMap<HTMLElement, HTMLElement>()

function currentPreference(viewerId: string | null, initial: EntertainmentTheme) {
  if (retained && retained.viewerId !== viewerId) {
    clearTimeout(retained.timer)
    retained = undefined
  }
  if (viewerId && !retained) retained = {
    viewerId, desired: initial, saved: initial, listed: initial, status: 'idle',
    revision: 0, readSequence: 0, sending: false, listeners: new Set(),
  }
  return retained
}

function publish(entry: Preference) {
  if (retained === entry) for (const listener of entry.listeners) listener()
}

function flushPreference(entry: Preference) {
  if (retained !== entry) return
  clearTimeout(entry.timer)
  entry.timer = undefined
  entry.listed = entry.desired
  if (entry.sending) {
    publish(entry)
    return
  }
  if (entry.desired === entry.saved) {
    entry.listed = entry.saved
    entry.status = 'idle'
    publish(entry)
    return
  }
  entry.sending = true
  entry.status = 'saving'
  const choice = entry.desired
  publish(entry)
  void fetch(preferenceEndpoint, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, keepalive: true,
    body: JSON.stringify({ theme: choice, viewerId: entry.viewerId }),
  }).then(async (response) => {
    if (!response.ok) throw new Error('save error')
    const payload = await response.json()
    if (payload.viewerId !== entry.viewerId) throw new Error('viewer changed')
    const saved = parseEntertainmentTheme(payload.theme)
    if (saved === undefined) throw new Error('invalid saved theme')
    if (retained !== entry) return
    entry.saved = saved
    ++entry.revision
    if (entry.desired === choice) {
      entry.desired = entry.listed = saved
      entry.status = 'idle'
    }
    // Other tabs treat this account-scoped value only as a signal to read the server.
    try { localStorage.setItem('ecfc:entertainment-theme:' + entry.viewerId, JSON.stringify(saved)) } catch {}
  }).catch(() => {
    if (retained === entry && entry.desired === choice) entry.status = 'error'
  }).finally(() => {
    entry.sending = false
    if (retained !== entry) return
    if (entry.desired === entry.saved && entry.status !== 'error') {
      entry.listed = entry.saved
      entry.status = 'idle'
    }
    publish(entry)
    if (entry.desired !== choice && !entry.timer) flushPreference(entry)
  })
}

function refreshPreference(entry: Preference) {
  if (retained !== entry || entry.sending || entry.desired !== entry.saved) return
  const revision = entry.revision
  const sequence = ++entry.readSequence
  void fetch(preferenceEndpoint, { cache: 'no-store' })
    .then(response => response.ok ? response.json() : null)
    .then(result => {
      if (!result || result.viewerId !== entry.viewerId || retained !== entry || entry.sending || entry.revision !== revision || entry.readSequence !== sequence) return
      const theme = parseEntertainmentTheme(result.theme)
      if (theme === undefined || theme === entry.saved) return
      entry.desired = entry.saved = entry.listed = theme
      entry.status = 'idle'
      publish(entry)
    }).catch(() => {})
}

function paletteCss(theme: EntertainmentTheme): Record<string, string> {
  if (theme === null) return {}
  return Object.fromEntries(Object.entries(entertainmentPalette(theme))
    .map(([key, value]) => ['--es-' + key.replace(/[A-Z]/g, ch => '-' + ch.toLowerCase()), value]))
}

const paletteNames = Object.keys(paletteCss('forest'))

function paint(node: HTMLElement, theme: EntertainmentTheme, css: Record<string, string>, footer = false) {
  const marker = footer ? 'data-entertainment-footer' : 'data-entertainment-theme'
  if (theme === null) node.removeAttribute(marker)
  else node.setAttribute(marker, theme)
  for (const name of footer ? ['--es-page', '--es-muted', '--es-border'] : paletteNames) {
    if (theme === null) node.style.removeProperty(name)
    else node.style.setProperty(name, css[name])
  }
}

export function useEntertainmentTheme() {
  return useContext(ThemeContext)
}

export function useEntertainmentViewerId() {
  return useContext(ViewerContext)
}

export function EntertainmentThemeFrame({ children, viewerId, initialTheme, route }: Readonly<{
  children: ReactNode; viewerId: string | null; initialTheme: EntertainmentTheme; route: 'games' | 'legacy'
}>) {
  const pathname = usePathname()
  const excluded = route === 'games' && /^\/games\/daily-prescription(?:\/|$)/.test(pathname)
  const node = useRef<HTMLDivElement>(null)
  const preference = useRef<Preference | undefined>(undefined)
  const firstPaint = useRef({ viewerId, initialTheme })
  if (firstPaint.current.viewerId !== viewerId) firstPaint.current = { viewerId, initialTheme }
  const seed = firstPaint.current.initialTheme
  const [appearance, setAppearance] = useState({ viewerId, theme: seed, status: 'idle' as SaveStage })

  const flush = useCallback(() => {
    if (preference.current?.viewerId === viewerId && !excluded) flushPreference(preference.current)
  }, [excluded, viewerId])

  const apply = useCallback((theme: EntertainmentTheme, immediate = true) => {
    const entry = preference.current
    if (!entry || entry !== retained || entry.viewerId !== viewerId || excluded) return
    ++entry.revision
    entry.desired = theme
    if (immediate) entry.listed = theme
    entry.status = entry.sending || theme !== entry.saved ? 'saving' : 'idle'
    clearTimeout(entry.timer)
    entry.timer = undefined
    publish(entry)
    if (immediate) flushPreference(entry)
    else entry.timer = setTimeout(() => flushPreference(entry), 360)
  }, [excluded, viewerId])

  useLayoutEffect(() => {
    const entry = currentPreference(viewerId, seed)
    preference.current = entry
    const element = node.current
    if (!entry || !element || excluded) return
    const footer = element.closest('.app-page-content')?.parentElement?.querySelector<HTMLElement>(':scope > .site-footer-info')
    if (footer) footerOwner.set(footer, element)
    let drawn: EntertainmentTheme | undefined
    let raf = 0
    const redraw = () => {
      raf = 0
      if (drawn === entry.desired) return
      drawn = entry.desired
      const css = paletteCss(drawn)
      paint(element, drawn, css)
      if (footer && footerOwner.get(footer) === element) paint(footer, drawn, css, true)
    }
    let shown: EntertainmentTheme | undefined
    let shownStatus: SaveStage | undefined
    const sync = () => {
      if (drawn !== entry.desired && !raf) raf = requestAnimationFrame(redraw)
      if (shown !== entry.listed || shownStatus !== entry.status) {
        shown = entry.listed
        shownStatus = entry.status
        setAppearance({ viewerId, theme: shown, status: shownStatus })
      }
    }
    redraw()
    sync()
    entry.listeners.add(sync)
    // Render the document's last same-viewer choice before the revalidation response, even with stale RSC props.
    refreshPreference(entry)
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'ecfc:entertainment-theme:' + viewerId) refreshPreference(entry)
    }
    const onVisible = () => { if (document.visibilityState === 'visible') refreshPreference(entry) }
    const onPageHide = () => flushPreference(entry)
    window.addEventListener('storage', onStorage)
    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      entry.listeners.delete(sync)
      cancelAnimationFrame(raf)
      window.removeEventListener('storage', onStorage)
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisible)
      if (footer && footerOwner.get(footer) === element) {
        footerOwner.delete(footer)
        paint(footer, null, {}, true)
      }
      flushPreference(entry)
    }
  }, [excluded, seed, viewerId])

  const controls = useMemo(() => ({ theme: appearance.viewerId === viewerId ? appearance.theme : seed, apply, flush, status: appearance.viewerId === viewerId ? appearance.status : 'idle' as const }), [appearance, apply, flush, seed, viewerId])
  const css = useMemo(() => paletteCss(seed) as CSSProperties, [seed])

  if (excluded) return <div className="daily-prescription-route-root">{children}</div>
  return <ViewerContext.Provider value={viewerId}><ThemeContext.Provider value={viewerId ? controls : null}>
    <div ref={node} className={route === 'games' ? 'games-route-root games-center-background games-full-width' : undefined}
      data-entertainment-theme={seed ?? undefined} style={css}>
      {children}
    </div>
  </ThemeContext.Provider></ViewerContext.Provider>
}
