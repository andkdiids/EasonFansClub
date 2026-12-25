'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { effectPngBox, effectPngDragOffset } from '@/lib/avatar-frame-effect-png-geometry'
import { AVATAR_FRAME_EFFECT_LABELS, AVATAR_FRAME_EFFECT_PNG_MAX_LAYERS, AVATAR_FRAME_EFFECT_TYPES, isAvatarFrameEffectType, type AvatarFrameEffectPngOverlay as Layer } from '@/lib/avatar-frame-effects'

const size = 140
const limits = { offsetX: [-100, 100], offsetY: [-100, 100], scale: [.05, 2], angle: [-360, 360], opacity: [0, 1] } as const
const labels = { offsetX: '水平位置（%）', offsetY: '垂直位置（%）', scale: '缩放', angle: '角度', opacity: '不透明度' } as const
type Field = keyof typeof limits
const fields = Object.keys(limits) as Field[]
const clamp = (field: Field, value: number) => Math.min(limits[field][1], Math.max(limits[field][0], value))
const defaultGeometry = { offsetX: 0, offsetY: 0, scale: 1, angle: 0, opacity: 1 }

export function FrameEffectPngEditor({ layers, uploadEnabled, onChange, onUpload }: {
  layers: readonly Layer[]
  uploadEnabled: boolean
  onChange: (layers: readonly Layer[]) => void
  onUpload?: (busy: boolean) => void
}) {
  const [selected, setSelected] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const inFlight = useRef<AbortController | null>(null)
  useEffect(() => () => { inFlight.current?.abort() }, [])
  const drag = useRef<{ pointer: number; id: string; x: number; y: number; offsetX: number; offsetY: number; size: number } | null>(null)
  const board = useRef<HTMLDivElement>(null)
  const active = layers.find(layer => layer.id === selected) ?? layers[0]
  const box = active ? effectPngBox(size, active) : null

  function patch(id: string, changes: Partial<Layer>) {
    onChange(layers.map(layer => layer.id === id ? { ...layer, ...changes } : layer))
  }

  function moveLayer(id: string, distance: -1 | 1) {
    const index = layers.findIndex(item => item.id === id)
    const next = index + distance
    if (index < 0 || next < 0 || next >= layers.length) return
    const ordered = [...layers]
    ;[ordered[index], ordered[next]] = [ordered[next], ordered[index]]
    onChange(ordered)
  }

  async function upload(file: File) {
    if (inFlight.current || !uploadEnabled || layers.length >= AVATAR_FRAME_EFFECT_PNG_MAX_LAYERS) return
    const controller = new AbortController()
    inFlight.current = controller
    setBusy(true)
    onUpload?.(true)
    setMessage('')
    try {
      const response = await fetch('/api/admin/avatar-frames/effect-png', {
        method: 'POST', headers: { 'Content-Type': 'image/png' }, body: file, signal: controller.signal,
      })
      const result = await response.json().catch(() => null)
      if (!response.ok || typeof result?.imageUrl !== 'string' || typeof result?.uploadReceipt !== 'string' ||
          !Number.isInteger(result.width) || !Number.isInteger(result.height)) throw new Error(result?.message || '特效上传失败')
      if (controller.signal.aborted) return
      const id = new URL(result.imageUrl).pathname.split('/').at(-1)?.replace(/\.png$/, '')
      if (!id || !/^[a-f0-9-]{36}$/.test(id) || layers.some(layer => layer.id === id)) throw new Error('上传返回的素材编号无效')
      onChange([...layers, { id, assetUrl: result.imageUrl, uploadReceipt: result.uploadReceipt, sourceWidth: result.width,
        sourceHeight: result.height, alphaBounds: result.alphaBounds || undefined, enabled: true, layer: 'FRONT', ...defaultGeometry }])
      setSelected(id)
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : '特效上传失败')
    } finally {
      inFlight.current = null
      if (!controller.signal.aborted) setBusy(false)
      onUpload?.(false)
    }
  }

  function patchMotion(id: string, values: Partial<NonNullable<Layer['motion']>>) {
    if (!active?.motion || active.id !== id) return
    patch(id, { motion: { ...active.motion, ...values } })
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    const width = board.current?.getBoundingClientRect().width ?? 0
    if (!active || !width || !event.isPrimary || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { pointer: event.pointerId, id: active.id, x: event.clientX, y: event.clientY,
      offsetX: active.offsetX, offsetY: active.offsetY, size: width }
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const state = drag.current
    if (!state || state.pointer !== event.pointerId) return
    patch(state.id, {
      offsetX: clamp('offsetX', effectPngDragOffset(state.offsetX, event.clientX - state.x, state.size)),
      offsetY: clamp('offsetY', effectPngDragOffset(state.offsetY, event.clientY - state.y, state.size)),
    })
  }

  return (
    <section className="space-y-2 border-t border-slate-200 pt-3 dark:border-slate-700" aria-label="已保存的独立特效 PNG">
      {uploadEnabled && <label className="block">添加特效 PNG（保留原图比例）
        <input aria-label="添加特效 PNG" className="block w-full" type="file" accept=".png,image/png"
          disabled={busy || layers.length >= AVATAR_FRAME_EFFECT_PNG_MAX_LAYERS}
          onChange={event => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = '' }} />
      </label>}
      <p role="status">{busy ? '正在上传并校验 PNG…' : message}</p>
      {layers.length > 0 && <label>编辑图层 <select aria-label="编辑图层" value={active?.id} onChange={event => setSelected(event.target.value)}>
        {layers.map((layer, index) => <option key={layer.id} value={layer.id}>图层 {index + 1} · {layer.sourceWidth}×{layer.sourceHeight}</option>)}
      </select></label>}
      {active && box && <div className="flex flex-wrap items-center gap-4">
        <div className="grid h-[210px] w-[210px] place-items-center overflow-hidden rounded-md border border-slate-200 dark:border-slate-700">
          <div ref={board} className="relative outline outline-1 outline-slate-500" style={{ width: size, height: size,
            backgroundColor: '#f2f2f2', backgroundImage: 'conic-gradient(#d4d4d4 25%, #f2f2f2 0 50%, #d4d4d4 0 75%, #f2f2f2 0)', backgroundSize: '16px 16px' }}>
            <button type="button" aria-label="拖动特效位置" className="!min-h-0 !rounded-none !border-0 !p-0 absolute touch-none outline outline-1 outline-blue-500"
              style={{ left: box.centerX, top: box.centerY, width: box.width, height: box.height, transform: `translate(-50%, -50%) rotate(${active.angle}deg)` }}
              onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={() => { drag.current = null }}
              onPointerCancel={() => { drag.current = null }} onLostPointerCapture={() => { drag.current = null }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="" draggable={false} src={active.assetUrl} className="pointer-events-none h-full w-full" style={{ opacity: active.opacity }} />
              {active.alphaBounds && <span aria-hidden="true" className="pointer-events-none absolute border border-dashed border-white mix-blend-difference"
                style={{ left: active.alphaBounds.left * box.width / active.sourceWidth, top: active.alphaBounds.top * box.height / active.sourceHeight,
                  width: active.alphaBounds.width * box.width / active.sourceWidth, height: active.alphaBounds.height * box.height / active.sourceHeight }} />}
            </button>
          </div>
        </div>
        <div className="grid max-w-md grid-cols-2 gap-2">
          {fields.map(field => <label key={field}>{labels[field]}
            <input type="number" aria-label={labels[field]} className="block w-full border border-slate-300 bg-transparent px-2 py-1"
              min={limits[field][0]} max={limits[field][1]} step={.01} defaultValue={active[field]}
              key={active.id + field + active[field]}
              onBlur={e => { const value = e.target.valueAsNumber; if (Number.isFinite(value)) patch(active.id, { [field]: clamp(field, value) }); else e.target.value = String(active[field]) }}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }} />
          </label>)}
          <label>显示位置 <select value={active.layer} onChange={event => patch(active.id, { layer: event.target.value === 'BACK' ? 'BACK' : 'FRONT' })}>
            <option value="FRONT">头像框前</option><option value="BACK">头像框后</option>
          </select></label>
          <label>动画 <select aria-label="动画" value={active.motion?.type ?? ''} onChange={event => {
            const type = event.target.value
            patch(active.id, { motion: isAvatarFrameEffectType(type)
              ? { duration: 4, speed: 1, distance: 1, rotation: 0, direction: 1, ...active.motion, type } : undefined })
          }}>
            <option value="">无动画</option>
            {AVATAR_FRAME_EFFECT_TYPES.map(type => <option key={type} value={type}>{AVATAR_FRAME_EFFECT_LABELS[type]}</option>)}
          </select></label>
          {active.motion && <>
            {([['duration', '动画时长', .4, 20], ['speed', '动画速度', .2, 4], ['distance', '位移幅度', .1, 2], ['rotation', '动画旋转', -720, 720]] as const).map(([field, label, min, max]) =>
              <label key={field}>{label}<input type="number" min={min} max={max} step={.1} className="block w-full border border-slate-300 bg-transparent px-2 py-1"
                key={active.id + field + active.motion?.[field]} defaultValue={active.motion?.[field]}
                onBlur={e => { if (Number.isFinite(e.target.valueAsNumber)) patchMotion(active.id, { [field]: Math.max(min, Math.min(max, e.target.valueAsNumber)) }) }}
                onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur() } }} /></label>
            )}
            <button type="button" onClick={() => patchMotion(active.id, { direction: active.motion?.direction === -1 ? 1 : -1 })}>
              {active.motion.direction === -1 ? '逆时针' : '顺时针'}
            </button>
          </>}
          <button type="button" onClick={() => patch(active.id, { offsetX: 0 })}>水平居中</button>
          <button type="button" onClick={() => patch(active.id, { offsetY: 0 })}>垂直居中</button>
          <button type="button" onClick={() => patch(active.id, defaultGeometry)}>恢复默认</button>
          <button type="button" onClick={() => patch(active.id, { scale: 1 })}>恢复原比例</button>
          <button type="button" disabled={layers[0]?.id === active.id} onClick={() => moveLayer(active.id, -1)}>图层前移</button>
          <button type="button" disabled={layers.at(-1)?.id === active.id} onClick={() => moveLayer(active.id, 1)}>图层后移</button>
          <button type="button" onClick={() => onChange(layers.filter(layer => layer.id !== active.id))}>移除选中图层</button>
        </div>
      </div>}
    </section>
  )
}
