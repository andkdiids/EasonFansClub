'use client'

import { AccountMediaVideo } from '@/components/WebAccountMedia'
import {useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode} from 'react'

const HOLD_MS = 420
const MOVE_LIMIT = 10
const CLICK_WINDOW_MS = 900
let activePreviewStop: (() => void) | null = null

type Press = {pointer: number; x: number; y: number; timer: number; started: boolean; target: HTMLDivElement}

export function ForumVideoHoldPreview({source, className, style, children, fit}: {
  source: string; className: string; style?: CSSProperties; children: ReactNode; fit: 'cover' | 'contain';
}) {
  const press = useRef<Press | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const suppressUntil = useRef(0)
  const [approvedSource, setApprovedSource] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)

  function clearPress() {
    const pending = press.current
    press.current = null
    if (pending) {
      window.clearTimeout(pending.timer)
      if (pending.started) suppressUntil.current = performance.now() + CLICK_WINDOW_MS
      if (pending.target.hasPointerCapture(pending.pointer)) pending.target.releasePointerCapture(pending.pointer)
    }
  }

  function stop() {
    clearPress()
    video.current?.pause()
    setApprovedSource(null)
    setPlaying(false)
  }

  // Lifecycle listeners exist only for the currently previewing card.
  useEffect(() => {
    if (approvedSource !== source) return
    const media = video.current
    function end() {
      const pending = press.current
      if (pending?.started) suppressUntil.current = performance.now() + CLICK_WINDOW_MS
      if (pending) window.clearTimeout(pending.timer)
      press.current = null
      media?.pause()
      setApprovedSource(null)
      setPlaying(false)
    }
    activePreviewStop?.()
    activePreviewStop = end
    function onHide() { if (document.visibilityState !== 'visible') end() }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', end)
    window.addEventListener('ecfc:account-view-invalidated',end)
    window.addEventListener('blur', end)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', end)
      window.removeEventListener('ecfc:account-view-invalidated',end)
      window.removeEventListener('blur', end)
      if (activePreviewStop === end) activePreviewStop = null
      media?.pause()
      media?.removeAttribute('src')
      media?.load()
    }
  }, [approvedSource, source])

  useEffect(() => () => {
    if (press.current) window.clearTimeout(press.current.timer)
    press.current = null
  }, [source])

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary || event.button !== 0 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
    clearPress()
    suppressUntil.current = 0
    const target = event.currentTarget
    const pending: Press = {pointer: event.pointerId, x: event.clientX, y: event.clientY, timer: 0, started: false, target}
    press.current = pending
    try { target.setPointerCapture(pending.pointer) } catch { /* The native gesture may already have ended. */ }
    pending.timer = window.setTimeout(() => {
      if (press.current !== pending || document.visibilityState !== 'visible') return
      pending.started = true
      setApprovedSource(source)
    }, HOLD_MS)
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const pending = press.current
    if (pending?.pointer === event.pointerId && Math.hypot(event.clientX - pending.x, event.clientY - pending.y) >= MOVE_LIMIT) stop()
  }

  function release(event: PointerEvent<HTMLDivElement>) {
    if (press.current?.pointer === event.pointerId) stop()
  }

  function click(event: MouseEvent<HTMLDivElement>) {
    if (!event.detail || performance.now() > suppressUntil.current) return
    suppressUntil.current = 0
    event.preventDefault()
    event.stopPropagation()
  }

  return <div className={className} style={{...style, position: 'relative', WebkitTouchCallout: 'none', userSelect: 'none'}}
    onPointerDown={begin} onPointerMove={move} onPointerUp={release} onPointerCancel={release}
    onLostPointerCapture={release} onDragStart={event => event.preventDefault()} onClickCapture={click}
    onContextMenu={event => {if (press.current || performance.now() <= suppressUntil.current) event.preventDefault()}}>
    {children}
    {approvedSource === source && <AccountMediaVideo ref={video} src={source} muted playsInline autoPlay loop preload="none"
      data-forum-hold-preview="" aria-hidden="true" tabIndex={-1} disablePictureInPicture disableRemotePlayback
      onPlay={event => {event.currentTarget.muted = true}}
      onVolumeChange={event => {if (!event.currentTarget.muted) event.currentTarget.muted = true}}
      onPlaying={() => setPlaying(true)} onError={() => {setApprovedSource(null);setPlaying(false)}}
      style={{position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: fit, pointerEvents: 'none', opacity: playing ? 1 : 0}} />}
  </div>
}
