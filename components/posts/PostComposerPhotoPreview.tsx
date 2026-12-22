'use client'

import { AccountMediaImage } from '@/components/WebAccountMedia'
import { useEffect, useRef, useState } from 'react'

export function PostComposerPhotoPreview({ sources, selected, onClose }: {
  sources: readonly string[]
  selected: number
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const [index, setIndex] = useState(selected)
  const [zoom, setZoom] = useState(false)
  const src = sources[index]

  useEffect(() => {
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const modal = dialog.current
    modal?.showModal()
    return () => { trigger?.focus({ preventScroll: true }) }
  }, [])

  function move(offset: number) {
    setIndex((current) => Math.min(sources.length - 1, Math.max(0, current + offset)))
    setZoom(false)
  }

  return (
    <dialog
      ref={dialog}
      aria-label="图片预览"
      className="fixed inset-0 m-0 h-[100dvh] max-h-none w-full max-w-none overflow-hidden border-0 bg-slate-950 p-0 text-white"
      onClose={onClose}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        move(event.key === 'ArrowLeft' ? -1 : 1)
      }}
    >
      <div className="grid h-full grid-rows-[auto_minmax(0,1fr)_auto] gap-3 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-[max(0.75rem,env(safe-area-inset-top))]">
        <header className="flex items-center justify-between gap-2">
          <span aria-live="polite" className="tabular-nums">{index + 1} / {sources.length}</span>
          <button type="button" autoFocus onClick={() => dialog.current?.close()} className="min-h-11 rounded-lg px-4">关闭预览</button>
        </header>
        <div
          className="min-h-0 min-w-0 overflow-auto"
          onTouchStart={(event) => {
            const point = event.touches[0]
            touch.current = !zoom && event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null
          }}
          onTouchCancel={() => { touch.current = null }}
          onTouchEnd={(event) => {
            const start = touch.current
            touch.current = null
            if (!start || event.touches.length || !event.changedTouches.length) return
            const point = event.changedTouches[0]
            const distance = point.clientX - start.x
            if (Math.abs(distance) >= 45 && Math.abs(distance) > Math.abs(point.clientY - start.y)) move(distance > 0 ? -1 : 1)
          }}
        >
          {src ? <AccountMediaImage src={src} draggable={false} alt={'预览图片 ' + (index + 1)} className={zoom ? 'h-[200%] w-[200%] max-w-none object-contain' : 'h-full w-full object-contain'} /> : null}
        </div>
        <footer className="flex justify-center gap-2">
          <button type="button" disabled={index === 0} onClick={() => move(-1)} className="min-h-11 rounded-lg px-3 disabled:opacity-40">上一张</button>
          <button type="button" onClick={() => setZoom((current) => !current)} className="min-h-11 rounded-lg bg-white/15 px-3">{zoom ? '还原尺寸' : '放大图片'}</button>
          <button type="button" disabled={index === sources.length - 1} onClick={() => move(1)} className="min-h-11 rounded-lg px-3 disabled:opacity-40">下一张</button>
        </footer>
      </div>
    </dialog>
  )
}
