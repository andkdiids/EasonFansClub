'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react'
import styles from './RatingChartMotion.module.css'

type Tab = { label: string; href: string }
type Gesture = { id: number; x: number; y: number; dx: number; last: number; time: number; speed: number; axis?: 'x' | 'y' }
const scrollPositions = new Map<string, number>()
const MAX_POSITIONS = 30
const detailOrigin = { href: '' }
function pathHere() { return window.location.pathname + window.location.search }
function rememberPosition() {
  const path = pathHere()
  if (!/^\/ratings(?:\?|$)/.test(path)) return
  if (!scrollPositions.has(path) && scrollPositions.size >= MAX_POSITIONS) {
    const first = scrollPositions.keys().next().value
    if (first) scrollPositions.delete(first)
  }
  scrollPositions.set(path, window.scrollY)
}

export function RatingChartNavigation({ primary, secondary, view, target }: Readonly<{
  primary: readonly [Tab, Tab]; secondary: readonly [Tab, Tab]; view: 0 | 1; target: 0 | 1
}>) {
  const nav = (tabs: readonly [Tab, Tab], index: number, label: string) =>
    <nav className={styles.nav} data-second={index === 1} aria-label={label}>
      <span aria-hidden="true" className={styles.indicator} />
      {tabs.map((tab, i) => <Link key={tab.label} href={tab.href} scroll={false} prefetch={false} aria-current={index === i ? 'page' : undefined}
        onClick={() => rememberPosition()}>{tab.label}</Link>)}
    </nav>
  return <>
    {nav(primary, view, '歌·颂榜单类型切换')}
    <h2 className="mt-6 text-xl font-black text-[var(--foreground)]">{primary[view].label}</h2>
    {nav(secondary, target, '榜单对象切换')}
  </>
}

export function RatingChartViewport({ children, adjacent, index, routeKey }: Readonly<{
  children: ReactNode; adjacent: ReadonlyArray<string>; index: number; routeKey: string
}>) {
  const router = useRouter()
  const panel = useRef<HTMLDivElement>(null)
  const drag = useRef<Gesture | null>(null)
  const clickGuard = useRef(false)
  const frame = useRef(0)
  const prefetch = useRef(new Set<string>())
  const lastRoute = useRef('')

  useEffect(() => {
    return () => cancelAnimationFrame(frame.current)
  }, [])

  useEffect(() => {
    const key = pathHere()
    const fromDetail = detailOrigin.href === key
    const hasNavigated = lastRoute.current !== ''
    const restore = scrollPositions.get(key)
    if (fromDetail || (hasNavigated && restore !== undefined)) {
      const restoreY = restore || 0
      requestAnimationFrame(() => window.scrollTo({top:restoreY,behavior:'instant'}))
    }
    // Existing pagination owns scroll for newly requested pages.
    if (fromDetail) detailOrigin.href = ''
    lastRoute.current = routeKey
    const content = panel.current
    if (content) {
      content.dataset.dragging = 'false'
      content.style.removeProperty('--rank-shift')
    }
  }, [routeKey])

  function down(event: PointerEvent<HTMLDivElement>) {
    clickGuard.current = false
    if (event.pointerType !== 'touch' || !event.isPrimary || event.clientX < 21 || event.clientX > window.innerWidth - 21 || drag.current) return
    if (event.target instanceof Element && event.target.closest('button,input,textarea,select,[role="dialog"],[data-rating-interactive],[draggable="true"]')) return
    drag.current = {id:event.pointerId,x:event.clientX,y:event.clientY,dx:0,last:event.clientX,time:event.timeStamp,speed:0}
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    const dx = event.clientX - state.x
    const dy = event.clientY - state.y
    if (!state.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 9) {
      state.axis = Math.abs(dx) > Math.abs(dy) * 1.2 ? 'x' : 'y'
      if (state.axis === 'x') event.currentTarget.setPointerCapture(event.pointerId)
    }
    if (state.axis !== 'x') return
    clickGuard.current = true
    state.speed = (event.clientX - state.last) / Math.max(8, event.timeStamp - state.time)
    state.last = event.clientX
    state.time = event.timeStamp
    state.dx = dx
    const next = adjacent[index + (dx < 0 ? 1 : -1)]
    if (next && Math.abs(dx) > 30 && !prefetch.current.has(next)) {
      if (prefetch.current.size >= 8) prefetch.current.clear()
      prefetch.current.add(next)
      router.prefetch(next)
    }
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const content = panel.current
      if (!content) return
      content.dataset.dragging = 'true'
      content.style.setProperty('--rank-shift', Math.sign(dx) * Math.min(Math.abs(dx) * (next ? 1 : .22), window.innerWidth * .42) + 'px')
    })
  }
  function end(event: PointerEvent<HTMLDivElement>, navigate: boolean) {
    const state = drag.current
    if (!state || state.id !== event.pointerId) return
    drag.current = null
    if (state.axis !== 'x') return
    cancelAnimationFrame(frame.current)
    const content = panel.current
    if (content) {
      content.dataset.dragging = 'false'
      content.style.removeProperty('--rank-shift')
    }
    if (!navigate) return
    const next = adjacent[index + (state.dx < 0 ? 1 : -1)]
    if (next && (Math.abs(state.dx) > 55 || (Math.abs(state.dx) > 22 && event.timeStamp - state.time < 100 && Math.abs(state.speed) > .55))) {
      rememberPosition()
      router.push(next,{scroll:false})
    }
  }
  return <div className={styles.viewport} onPointerDown={down} onPointerMove={move}
    onPointerUp={(e) => end(e,true)} onPointerCancel={(e) => end(e,false)}
    onLostPointerCapture={(e) => { if(e.target===e.currentTarget) end(e,false) }}
    onPointerLeave={() => { if (drag.current?.axis !== 'x') drag.current = null }}
    onClickCapture={(e) => {
      if (clickGuard.current && e.detail) { clickGuard.current=false; e.preventDefault(); e.stopPropagation(); return }
      if (e.target instanceof Element && e.target.closest('a[href^="/ratings/songs/"],a[href^="/ratings/albums/"]')) {
        rememberPosition()
        detailOrigin.href = pathHere()
      }
    }}>
      <div className={styles.panel} ref={panel}>{children}</div>
  </div>
}

export function RatingChartBackLink({ fallback, children }: Readonly<{ fallback: string; children: ReactNode }>) {
  const router = useRouter()
  return <Link href={fallback} prefetch={false} className="text-sm font-black text-brand-700 hover:underline"
    onClick={(event) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !detailOrigin.href) return
      event.preventDefault()
      router.push(detailOrigin.href,{scroll:false})
    }}>{children}</Link>
}
