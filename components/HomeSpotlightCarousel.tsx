'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'

const AUTO_ROTATE_MS = 5_000

/** Rotates already loaded cards, without refreshing the homepage or interrupting media. */
export function HomeSpotlightCarousel<T extends { id: string }>({ label, slides, render }: {
  label: string
  slides: readonly T[]
  render: (item: T) => ReactNode
}) {
  const [active, setActive] = useState(0)
  const [paused, setPaused] = useState(false)
  const root = useRef<HTMLDivElement>(null)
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
        const playingVideo = Array.from(node.querySelectorAll('video:not([hidden])')).some(video => video instanceof HTMLVideoElement && !video.ended && (!video.paused || video.seeking))
        if (!canRotate() || (node.matches(':hover') && window.matchMedia('(hover: hover)').matches) ||
          node.querySelector(':focus-visible, dialog[open]') || playingVideo) return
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
  }, [paused, slides.length])
  if (!slides[index]) return null
  return <div ref={root} className="home-spotlight-carousel" role="group" aria-label={label + '轮播'}>
    <div className="home-spotlight-slide" key={slides[index].id} data-active-slide={slides[index].id}>{render(slides[index])}</div>
    {slides.length > 1 ? <div className="home-spotlight-indicators" role="group" aria-label={label + '切换'}>
      {slides.map((slide, i) => <button key={slide.id} type="button" aria-label={label + '第' + (i + 1) + '项'} aria-pressed={index === i} onClick={() => setActive(i)}><span aria-hidden="true" /></button>)}
      <button type="button" className="home-spotlight-pause" aria-label={paused ? '继续' + label + '自动轮播' : '暂停' + label + '自动轮播'} onClick={() => setPaused(value => !value)}>{paused ? '▶' : 'Ⅱ'}</button>
    </div> : null}
  </div>
}
