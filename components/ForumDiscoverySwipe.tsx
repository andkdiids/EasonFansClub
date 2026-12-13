
'use client'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { bindForumHorizontalSwipe, FORUM_SWIPE_MS } from '@/lib/forum-horizontal-swipe'

export const MOBILE_FORUM_TABS = ['friends', 'recommend', 'latest'] as const
export type MobileForumTab = typeof MOBILE_FORUM_TABS[number]
export const isMobileForumTab = (value: string): value is MobileForumTab => MOBILE_FORUM_TABS.some(tab => tab === value)

type ModePreview<T> = { tab: MobileForumTab; value: T; scrollY: number }
type VisiblePreview<T> = ModePreview<T> & { top: number }
type SwipeOptions<T> = {
  enabled: boolean
  active: MobileForumTab | null
  locationKey: string
  resolve: (tab: MobileForumTab) => ModePreview<T> | null
  commit: (preview: ModePreview<T>) => void
}

export function useForumDiscoverySwipe<T>(options: SwipeOptions<T>) {
  const latest = useRef(options)
  const viewportRef = useRef<HTMLDivElement>(null)
  const liveRef = useRef<HTMLDivElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const indicatorRef = useRef<HTMLSpanElement>(null)
  const [preview, setPreview] = useState<VisiblePreview<T> | null>(null)
  const api = useRef<{ choose: (tab: MobileForumTab) => boolean; clear: () => void } | null>(null)
  useLayoutEffect(() => { latest.current = options })
  useLayoutEffect(() => { api.current?.clear() }, [options.locationKey])

  useEffect(() => {
    const viewport = viewportRef.current, live = liveRef.current
    const nav = navRef.current, indicator = indicatorRef.current
    if (!options.enabled || !viewport || !live || !nav || !indicator) return
    let page: { preview: ModePreview<T>; direction: -1 | 1; width: number; lineFrom: number; lineTo: number } | null = null
    let settling = false
    let finishTimer = 0, frame = 0
    let finishListener: ((event: TransitionEvent) => void) | null = null

    function clear(clearPreview = true) {
      window.clearTimeout(finishTimer)
      window.cancelAnimationFrame(frame)
      if (finishListener) live?.removeEventListener('transitionend', finishListener)
      finishListener = null
      page = null
      settling = false
      viewport?.removeAttribute('data-forum-swipe-moving')
      viewport?.style.removeProperty('--forum-swipe-main')
      viewport?.style.removeProperty('--forum-swipe-preview')
      nav?.removeAttribute('data-forum-swipe-drawing')
      indicator?.removeAttribute('data-forum-swipe-indicator')
      indicator?.removeAttribute('data-forum-swipe-snap')
      if (clearPreview) setPreview(null)
    }

    function apply(offset: number) {
      if (!viewport || !nav || !indicator || !page || !latest.current.active) return
      const ratio = Math.min(1, Math.abs(offset) / page.width)
      viewport.style.setProperty('--forum-swipe-main', offset + 'px')
      viewport.style.setProperty('--forum-swipe-preview', (page.direction * page.width + offset) + 'px')
      const left = page.lineFrom * (1 - ratio) + page.lineTo * ratio
      indicator.style.setProperty('--forum-swipe-line', left + 'px')
      nav.dataset.forumSwipeDrawing = 'true'
      indicator.dataset.forumSwipeIndicator = 'true'
    }

    function prepare(target: MobileForumTab) {
      if (!viewport || !nav || !latest.current.active) return false
      if (page?.preview.tab === target) return true
      const resolved = latest.current.resolve(target)
      const direction = Math.sign(MOBILE_FORUM_TABS.indexOf(target) - MOBILE_FORUM_TABS.indexOf(latest.current.active)) as -1 | 0 | 1
      const from = nav.querySelector<HTMLButtonElement>('[data-forum-primary-tab="' + latest.current.active + '"]')
      const to = nav.querySelector<HTMLButtonElement>('[data-forum-primary-tab="' + target + '"]')
      if (!resolved || !direction || !from || !to) return false
      const navLeft = nav.getBoundingClientRect().left
      const center = (button: HTMLButtonElement) => {
        const bounds = button.getBoundingClientRect()
        return bounds.left + bounds.width / 2 - navLeft - 12
      }
      const width = viewport.clientWidth
      if (!width) return false
      const feedOrigin = viewport.getBoundingClientRect().top + window.scrollY
      const top = Math.max(0, window.scrollY - feedOrigin) - Math.max(0, resolved.scrollY - feedOrigin)
      page = { preview: resolved, direction, width, lineFrom: center(from), lineTo: center(to) }
      // Install the real neighboring feed before drawing the first moving frame.
      flushSync(() => setPreview({ ...resolved, top }))
      viewport.dataset.forumSwipeMoving = 'drag'
      return true
    }

    function draw(offset: number) {
      if (!viewport || settling || !latest.current.active) return false
      const from = MOBILE_FORUM_TABS.indexOf(latest.current.active)
      if (offset !== 0) {
        const target = MOBILE_FORUM_TABS[from + (offset < 0 ? 1 : -1)]
        if (!target || !prepare(target)) {
          if (page) apply(0)
          return Boolean(page)
        }
      }
      if (!page) return false
      apply(Math.max(-page.width, Math.min(page.width, offset)))
      return true
    }

    function settle(direction: -1 | 0 | 1) {
      if (!viewport || !live || !indicator || !page || settling) return
      settling = true
      const selected = page
      const accepted = selected.direction === direction
      const noMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const duration = noMotion ? 0 : FORUM_SWIPE_MS
      viewport.style.setProperty('--forum-swipe-duration', duration + 'ms')
      indicator.style.setProperty('--forum-swipe-duration', duration + 'ms')
      void live.offsetWidth
      viewport.dataset.forumSwipeMoving = 'snap'
      indicator.dataset.forumSwipeSnap = 'true'
      function finish() {
        window.clearTimeout(finishTimer)
        if (finishListener) live?.removeEventListener('transitionend', finishListener)
        finishListener = null
        if (!accepted) { clear(); return }
        latest.current.commit(selected.preview)
        // Keep the settled target on screen until the new URL has rehydrated.
        finishTimer = window.setTimeout(() => clear(), 1000)
      }
      finishListener = (event) => {
        if (event.target === live && event.propertyName === 'transform') finish()
      }
      live.addEventListener('transitionend', finishListener)
      frame = window.requestAnimationFrame(() => {
        apply(accepted ? -selected.direction * selected.width : 0)
        finishTimer = window.setTimeout(finish, duration ? duration + 25 : 0)
      })
    }

    api.current = {
      choose(target) {
        if (settling) return true
        if (target === latest.current.active || !prepare(target) || !page) return false
        apply(0)
        settle(page.direction)
        return true
      },
      clear,
    }
    const unbind = bindForumHorizontalSwipe(viewport, { isBusy: () => settling, draw, settle })
    const onResize = () => { if (page && page.width !== viewport.clientWidth) clear() }
    window.addEventListener('resize', onResize, { passive: true })
    return () => { api.current = null; unbind(); window.removeEventListener('resize', onResize); clear(false) }
  }, [options.enabled])

  return { viewportRef, liveRef, navRef, indicatorRef, preview: options.enabled ? preview : null, choose: (tab: MobileForumTab) => api.current?.choose(tab) ?? false }
}
