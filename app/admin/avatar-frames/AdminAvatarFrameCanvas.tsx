'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { SafeAvatar } from '@/components/SafeAvatar'
import { readAdminFrameGeometry, type AdminFrameGeometry } from '@/lib/avatar-frame-admin-geometry'
import type { AvatarFramePlacement } from '@/lib/avatar-frame'

type Props = {
  imageUrl: string
  avatarUrl: string | null
  frameName: string
  placement: AvatarFramePlacement
  onChange: (change: Partial<AdminFrameGeometry>, record?: boolean) => void
  onHistory: (direction: 'undo' | 'redo') => void
}

export function AdminAvatarFrameCanvas({ imageUrl, avatarUrl, frameName, placement, onChange, onHistory }: Props) {
  const stage = useRef<HTMLDivElement>(null)
  const drag = useRef<{ pointer: number; x: number; y: number; geometry: AdminFrameGeometry; diameter: number; moved: boolean } | null>(null)
  const [width, setWidth] = useState(256)
  const [zoom, setZoom] = useState(1)
  const [touchAdjust, setTouchAdjust] = useState(false)
  const [testAvatar, setTestAvatar] = useState<string | null>(null)
  const [avatarError, setAvatarError] = useState('')
  const previewAvatar = testAvatar ?? avatarUrl
  useEffect(() => () => { if (testAvatar) URL.revokeObjectURL(testAvatar) }, [testAvatar])
  const g = readAdminFrameGeometry(placement)
  const extent = Math.max(1, g.scale + 2 * Math.max(Math.abs(g.x), Math.abs(g.y)) / 100)
  // Moving or scaling the frame must never resize the canvas avatar.
  const referenceDiameter = Math.max(24, Math.min(150, width * 0.36))
  const diameter = referenceDiameter * zoom
  const frame = imageUrl ? { frameId: 'admin-editor', name: frameName, imageUrl, ...placement } : null

  useEffect(() => {
    const node = stage.current
    if (!node) return
    const observer = new ResizeObserver(entries => setWidth(entries[0]?.contentRect.width || 256))
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!imageUrl || event.button !== 0 || !event.isPrimary) return
    if (event.pointerType === 'touch' && !touchAdjust) return
    event.currentTarget.focus({ preventScroll: true })
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointer: event.pointerId, x: event.clientX, y: event.clientY, geometry: g, diameter, moved: false }
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const first = drag.current
    if (!first || event.pointerId !== first.pointer) return
    if (!first.moved && Math.hypot(event.clientX - first.x, event.clientY - first.y) < 2) return
    onChange({
      x: first.geometry.x + 100 * (event.clientX - first.x) / first.diameter,
      y: first.geometry.y + 100 * (event.clientY - first.y) / first.diameter,
    }, !first.moved)
    first.moved = true
  }

  return <div className="min-w-0 space-y-2">
    {imageUrl && <button type="button" aria-pressed={touchAdjust}
      className="min-h-9 rounded-lg border border-slate-200 px-3 text-xs font-bold text-blue-700 dark:border-slate-700 dark:text-blue-300"
      onClick={() => setTouchAdjust(value => !value)}>
      {touchAdjust ? '完成触屏定位，恢复滚动' : '开启触屏拖动定位'}
    </button>}
    <div ref={stage} tabIndex={0} aria-label="头像框定位画布，方向键微调"
      style={{ touchAction: touchAdjust ? 'none' : 'pan-y' }}
      className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-xl border border-slate-200 bg-[repeating-conic-gradient(#eef2f7_0%_25%,#ffffff_0%_50%)] bg-[length:16px_16px] outline-blue-500 dark:border-slate-700 dark:bg-[repeating-conic-gradient(#1e293b_0%_25%,#0f172a_0%_50%)]"
      onPointerDown={start} onPointerMove={move} onLostPointerCapture={() => { drag.current = null }}
      onKeyDown={(event) => {
        if ((event.metaKey || event.ctrlKey) && !event.altKey && ['z', 'y'].includes(event.key.toLowerCase())) {
          event.preventDefault()
          onHistory(event.key.toLowerCase() === 'y' || event.shiftKey ? 'redo' : 'undo')
          return
        }
        if (!imageUrl || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return
        event.preventDefault()
        const step = event.shiftKey ? 5 : 1
        if (event.key === 'ArrowLeft') onChange({ x: g.x - step })
        if (event.key === 'ArrowRight') onChange({ x: g.x + step })
        if (event.key === 'ArrowUp') onChange({ y: g.y - step })
        if (event.key === 'ArrowDown') onChange({ y: g.y + step })
      }}>
      <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-blue-500/40" />
      <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1/2 border-l border-dashed border-blue-500/40" />
      <div data-avatar-frame-fixed-avatar className="relative" style={{ width: diameter, height: diameter }}>
        <SafeAvatar key={previewAvatar || 'fallback'} src={previewAvatar} name="居中头像预览" className="h-full w-full rounded-full" frame={frame} />
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <label className="inline-flex cursor-pointer rounded-lg border border-slate-200 px-3 py-2 font-bold text-blue-700 focus-within:ring-2 focus-within:ring-blue-400 dark:border-slate-700 dark:text-blue-300">
        更换测试头像
        <input type="file" aria-label="更换测试头像" accept="image/png,image/jpeg,image/webp,image/avif" className="sr-only"
          onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (!file) return
            const allowed = ['image/png', 'image/jpeg', 'image/webp', 'image/avif']
            if (!allowed.includes(file.type) || file.size > 8 * 1024 * 1024) {
              setAvatarError('请选择 8MB 以内的 PNG、JPG、WebP 或 AVIF 图片。')
              return
            }
            setAvatarError('')
            setTestAvatar(URL.createObjectURL(file))
          }} />
      </label>
      {testAvatar ? <button type="button" onClick={() => { setTestAvatar(null); setAvatarError('') }}>恢复默认头像</button> : null}
      {avatarError ? <p role="alert" className="text-red-700 dark:text-red-300">{avatarError}</p> : null}
    </div>
    <label className="flex items-center gap-3 text-xs text-slate-500">
      <span>查看比例 {Math.round(zoom * 100)}%</span>
      <input type="range" min={0.1} max={2} step={0.05} value={zoom} onChange={event => setZoom(event.target.valueAsNumber)} />
    </label>
    <button type="button" className="text-xs font-bold text-blue-700 dark:text-blue-300"
      onClick={() => setZoom(Math.max(0.1, Math.min(2, (width - 18) / (referenceDiameter * extent))))}>适应画布</button>
    {frame ? <details className="rounded-xl border border-slate-200 p-2 dark:border-slate-700">
      <summary className="cursor-pointer text-xs font-bold">实际佩戴尺寸</summary>
      <div className="mt-2 flex max-w-full gap-2 overflow-x-auto py-2">
        {[24, 32, 40, 48, 64, 96, 144].map(size => (
          <div key={size} className="grid shrink-0 place-items-center gap-1 text-[11px] tabular-nums text-slate-500">
            <div className="grid place-items-center rounded-lg bg-slate-50 dark:bg-slate-950"
              style={{ width: Math.max(44, size * extent + 12), height: Math.max(44, size * extent + 12) }}>
              <span style={{ width: size, height: size }} className="block">
                <SafeAvatar key={previewAvatar || 'fallback'} src={previewAvatar} name="佩戴头像框预览" className="h-full w-full rounded-full" frame={frame} />
              </span>
            </div>
            <span>{size}px</span>
          </div>
        ))}
      </div>
    </details> : null}
  </div>
}