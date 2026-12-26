'use client'

import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type TouchEvent } from 'react'

const AUTO_ROTATE_MS = 5_000
const SWIPE_CLICK_GUARD_MS = 500

function isPlayingMedia(node: HTMLElement) {
  return Array.from(node.querySelectorAll('video:not([hidden])')).some(video => video instanceof HTMLVideoElement && !video.ended && (!video.paused || video.seeking))
}

/** Rotates already loaded cards, without refreshing the homepage or interrupting media. */
export function HomeSpotlightCarousel<T extends { id: string }>({ label, slides, render, swipeEnabled = false }: {
  label: string
  slides: readonly T[]
  render: (item: T) => ReactNode
  swipeEnabled?: boolean
}) {
  const [active, setActive] = useState(0)
  const [paused, setPaused] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const touchOrigin = useRef<{ id: number; x: number; y: number; slideId: string } | null>(null)
  const suppressClickUntil = useRef(0)
  const lastSwipe = useRef(0)
  const index = active % Math.max(1, slides.length)
  useEffect(() => {
    const node = root.current
    if (!node || slides.length < 2 || paused) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
    let timer: number | undefined
    let onscreen = !('IntersectionObserver' in window)
    const canRotate = () => onscreen && !document.hidden && !reduced.matches
    const clear = () => {
      window.clearInterval(timer)
      timer = undefined
    }
    const sync = () => {
      clear()
      if (!canRotate()) return
      timer = window.setInterval(() => {
        if (!canRotate() || (node.matches(':hover') && window.matchMedia('(hover: hover)').matches) ||
          node.querySelector(':focus-visible, dialog[open]') || isPlayingMedia(node) ||
          (swipeEnabled && (touchOrigin.current || Date.now() - lastSwipe.current < AUTO_ROTATE_MS))) return
        const randomOffset = 1 + Math.floor(Math.random() * (slides.length - 1))
        setActive(current => (current + randomOffset) % slides.length)
      }, AUTO_ROTATE_MS)
    }
    const observer = 'IntersectionObserver' in window ? new IntersectionObserver(([entry]) => {
      onscreen = Boolean(entry?.isIntersecting)
      sync()
    }, { threshold: 0.15 }) : null
    observer?.observe(node)
    document.addEventListener('visibilitychange', sync)
    reduced.addEventListener('change', sync)
    sync()
    return () => {
      clear()
      observer?.disconnect()
      document.removeEventListener('visibilitychange', sync)
      reduced.removeEventListener('change', sync)
    }
  }, [paused, slides.length, swipeEnabled])

  function startSwipe(event: TouchEvent<HTMLDivElement>) {
    touchOrigin.current = null
    const node = root.current
    const slide = slides[index]
    if (!swipeEnabled || slides.length < 2 || !slide || !node || event.touches.length !== 1 ||
      !(event.target instanceof Element) || event.target.closest('video, dialog') ||
      node.querySelector('dialog[open]') || isPlayingMedia(node)) return
    const touch = event.touches[0]
    touchOrigin.current = { id: touch.identifier, x: touch.clientX, y: touch.clientY, slideId: slide.id }
  }
  function endSwipe(event: TouchEvent<HTMLDivElement>) {
    const origin = touchOrigin.current
    touchOrigin.current = null
    if (!origin || slides.length < 2 || slides[index]?.id !== origin.slideId || event.touches.length) return
    const touch = Array.from(event.changedTouches).find(value => value.identifier === origin.id)
    if (!touch) return
    const dx = touch.clientX - origin.x
    const dy = touch.clientY - origin.y
    if (Math.abs(dx) < 48 || Math.abs(dx) <= Math.abs(dy) * 1.4) return
    const step = dx < 0 ? 1 : -1
    lastSwipe.current = Date.now()
    suppressClickUntil.current = lastSwipe.current + SWIPE_CLICK_GUARD_MS
    setActive(current => (current + step + slides.length) % slides.length)
  }
  function guardSwipeClick(event: MouseEvent<HTMLDivElement>) {
    if (event.detail > 0 && Date.now() < suppressClickUntil.current &&
      event.target instanceof Element && event.target.closest('.home-spotlight-slide')) {
      event.preventDefault()
      event.stopPropagation()
    }
  }

  if (!slides[index]) return null
  return <div ref={root} className="home-spotlight-carousel" role="group" aria-label={label + '轮播'}
    onClickCapture={swipeEnabled ? guardSwipeClick : undefined}>
    <div className="home-spotlight-slide" key={slides[index].id} data-active-slide={slides[index].id}
      data-spotlight-swipe={swipeEnabled || undefined}
      onTouchStart={swipeEnabled ? startSwipe : undefined}
      onTouchMove={swipeEnabled ? event => { if (event.touches.length !== 1) touchOrigin.current = null } : undefined}
      onTouchEnd={swipeEnabled ? endSwipe : undefined}
      onTouchCancel={swipeEnabled ? () => { touchOrigin.current = null } : undefined}>{render(slides[index])}</div>
    {slides.length > 1 ? <div className="home-spotlight-indicators" role="group" aria-label={label + '切换'}>
      {slides.map((slide, i) => <button key={slide.id} type="button" aria-label={label + '第' + (i + 1) + '项'} aria-pressed={index === i} onClick={() => setActive(i)}><span aria-hidden="true" /></button>)}
      <button type="button" className="home-spotlight-pause" aria-label={paused ? '继续' + label + '自动轮播' : '暂停' + label + '自动轮播'} onClick={() => setPaused(value => !value)}>{paused ? '▶' : 'Ⅱ'}</button>
    </div> : null}
  </div>
}
