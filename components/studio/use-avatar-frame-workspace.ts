'use client'

import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { emptyFrameDocument, FrameDocument, FrameLayer, FrameAsset, renderFrameDocument } from '@/lib/studio/frame-document'
import { frameCenter, hitFrameLayer, layerDisplaySize, reorderFrameLayer, transformFrameLayer, within, type FramePoint, type TransformKind } from '@/lib/studio/frame-workspace-geometry'
import { useFrameCloudDraft } from '@/lib/studio/use-frame-cloud-draft'

type AssetEntry = FrameAsset & { source: string; url: string }
type Gesture = { doc: FrameDocument; layer: FrameLayer; origin: FramePoint; kind: TransformKind; changed: boolean; pinch?: { distance: number; scale: number } }
type Geometry = { box: DOMRect }

function asDataUrl(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = reject
    reader.readAsDataURL(file)
  })
}
function packedPngHasAlpha(bytes: Uint8Array) {
  if (![137,80,78,71,13,10,26,10].every((n,i) => bytes[i] === n)) return false
  if (bytes[25] === 4 || bytes[25] === 6) return true
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = new DataView(bytes.buffer, bytes.byteOffset + offset, 4).getUint32(0)
    if (offset + 12 + length > bytes.length) break
    if (String.fromCharCode(...bytes.slice(offset + 4, offset + 8)) === 'tRNS') return true
    offset += 12 + length
  }
  return false
}
function defaultPosition(kind: FrameLayer['kind']) {
  return { x: frameCenter, y: frameCenter, scale: kind === 'DECORATION' ? 0.25 : 1, rotation: 0, opacity: 1 }
}
function filePoint(event: PointerEvent, geometry: Geometry): FramePoint {
  const r = geometry.box
  return { x: (event.clientX - r.left) * 1024 / r.width, y: (event.clientY - r.top) * 1024 / r.height }
}
function pngBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('PNG 导出失败')), 'image/png'))
}

export function useAvatarFrameWorkspace({ viewerUid, projectId, fresh }: { viewerUid?: number; projectId?: string; fresh?: string }) {
  const [doc, setDoc] = useState(emptyFrameDocument)
  const [sources, setSources] = useState<Record<string, string>>({})
  const [selected, setSelected] = useState('')
  const [message, setMessage] = useState('')
  const [history, setHistory] = useState<FrameDocument[]>([])
  const [future, setFuture] = useState<FrameDocument[]>([])
  const [assets, setAssets] = useState<ReadonlyMap<string, AssetEntry>>(() => new Map())
  const [labels, setLabels] = useState<Record<string, string>>({})
  const [kinds, setKinds] = useState<Record<string, FrameLayer['kind']>>({})
  const [preview, setPreview] = useState('')
  const [uploading, setUploading] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [editing, setEditing] = useState(false)
  const [exportSize, setExportSize] = useState(1024)
  const canvas = useRef<HTMLCanvasElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const cached = useRef(new Map<string, AssetEntry>())
  const wearUrl = useRef('')
  const working = useRef(false)
  const latest = useRef(doc)
  const gesture = useRef<Gesture | null>(null)
  const pointers = useRef(new Map<number, FramePoint>())
  const draft = useFrameCloudDraft({ viewerUid, projectId, fresh, doc, sources, sourceNames: labels, sourceKinds: kinds, setSourceNames: setLabels, setSourceKinds: setKinds, setDoc, setSources, setMessage })
  const active = doc.layers.find(layer => layer.id === selected)
  const size = active && assets.get(active.assetId) ? layerDisplaySize(active, assets.get(active.assetId)!, doc.mode) : undefined
  const editable = draft.ready && !draft.busy && !uploading && !exporting

  useEffect(() => { latest.current = doc }, [doc])
  useEffect(() => () => {
    for (const row of cached.current.values()) URL.revokeObjectURL(row.url)
    cached.current.clear()
    if (wearUrl.current) URL.revokeObjectURL(wearUrl.current)
  }, [])

  useEffect(() => {
    let listening = true
    const retired = cached.current
    for (const [id, row] of retired) if (sources[id] !== row.source) {
      URL.revokeObjectURL(row.url)
      retired.delete(id)
    }
    void Promise.allSettled(Object.entries(sources).map(async ([id, source]) => {
      if (retired.has(id)) return
      const blob = await (await fetch(source)).blob()
      if (!listening) return
      const url = URL.createObjectURL(blob)
      const image = new Image()
      try {
        image.src = url
        await image.decode()
        if (!listening) { URL.revokeObjectURL(url); return }
        retired.set(id, { image, width: image.naturalWidth, height: image.naturalHeight, source, url })
      } catch (error) {
        URL.revokeObjectURL(url)
        throw error
      }
    })).then(results => {
      if (!listening) return
      setAssets(new Map(retired))
      if (results.some(result => result.status === 'rejected')) setMessage('部分素材无法读取，请检查素材或重新上传。')
    })
    return () => { listening = false }
  }, [sources])

  useEffect(() => {
    const tick = requestAnimationFrame(() => {
      if (!canvas.current || doc.layers.some(layer => layer.visible && !assets.has(layer.assetId))) return
      renderFrameDocument(canvas.current, doc, assets, editing ? 512 : 1024)
    })
    return () => cancelAnimationFrame(tick)
  }, [doc, assets, editing])

  useEffect(() => {
    if (editing || doc.layers.some(layer => layer.visible && !assets.has(layer.assetId))) return
    let listening = true
    const timer = setTimeout(() => {
      if (!doc.layers.some(layer => layer.visible)) {
        if (wearUrl.current) URL.revokeObjectURL(wearUrl.current)
        wearUrl.current = ''
        setPreview('')
        return
      }
      const small = document.createElement('canvas')
      renderFrameDocument(small, doc, assets, 256)
      small.toBlob(blob => {
        if (!blob || !listening) return
        const previous = wearUrl.current
        wearUrl.current = URL.createObjectURL(blob)
        setPreview(wearUrl.current)
        if (previous) requestAnimationFrame(() => URL.revokeObjectURL(previous))
      }, 'image/png')
    }, 100)
    return () => { listening = false; clearTimeout(timer) }
  }, [doc, assets, editing])

  function change(next: FrameDocument) {
    const last = latest.current
    if (last === next) return
    setHistory(list => [...list.slice(-49), last])
    setFuture([])
    latest.current = next
    setDoc(next)
  }
  function undo() {
    if (!editable || !history.length || gesture.current) return
    const next = history.at(-1)!, previous = latest.current
    setFuture(list => [previous, ...list])
    setHistory(list => list.slice(0, -1))
    latest.current = next; setDoc(next)
  }
  function redo() {
    if (!editable || !future.length || gesture.current) return
    const next = future[0], previous = latest.current
    setHistory(list => [...list.slice(-49), previous])
    setFuture(list => list.slice(1))
    latest.current = next; setDoc(next)
  }
  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null
      if (target?.closest('input,textarea,select,[contenteditable="true"]')) return
      const key = event.key.toLowerCase()
      if (!(event.ctrlKey || event.metaKey) || (key !== 'z' && key !== 'y') || !editable) return
      event.preventDefault()
      if (key === 'y' || event.shiftKey) redo()
      else undo()
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  })

  function patch(values: Partial<FrameLayer>, id = selected, allowLocked = false) {
    if (!editable) return
    const previous = latest.current, layer = previous.layers.find(row => row.id === id)
    if (!layer || (!allowLocked && layer.locked)) return
    if (Object.entries(values).every(([name, value]) => layer[name as keyof FrameLayer] === value)) return
    change({ ...previous, layers: previous.layers.map(row => row.id === id ? { ...row, ...values } : row) })
  }
  function remove(id: string) {
    if (!editable) return
    const last = latest.current
    if (!last.layers.some(row => row.id === id && !row.locked)) return
    change({ ...last, layers: last.layers.filter(row => row.id !== id) })
    if (selected === id) setSelected('')
  }
  function arrange(source: string, target: string) {
    if (!editable) return
    const previous = latest.current, layers = reorderFrameLayer(previous.layers, source, target)
    if (layers !== previous.layers) change({ ...previous, layers })
  }
  function addLayer(id: string, name: string, kind: FrameLayer['kind']) {
    const previous = latest.current, body = previous.layers.find(row => row.kind === 'BODY')
    if (kind === 'BODY' && body?.locked) throw Error('请先解锁主体再替换。')
    if (previous.layers.length >= 256 && !(kind === 'BODY' && body)) throw Error('画布最多支持 256 个图层。')
    const row: FrameLayer = { id: crypto.randomUUID(), assetId: id, kind, name, ...defaultPosition(kind), visible: true, locked: false }
    const layers = kind === 'BODY' ? (body ? previous.layers.map(layer => layer.id === body.id ? row : layer) : [row, ...previous.layers]) : [...previous.layers, row]
    change({ ...previous, layers })
    setSelected(row.id)
  }
  function reuse(id: string) {
    if (!editable) return
    try {
      const original = doc.layers.find(layer => layer.assetId === id)
      const kind = kinds[id] || original?.kind
      if (!kind || !assets.has(id)) throw Error('该素材尚未准备完毕。')
      if (kind === 'BODY' && doc.mode === 'FREE_PNG') {
        // Keep a JPEG draft intact on mode changes, but don't add a new JPEG to FREE_PNG.
        if (!sources[id]?.startsWith('data:image/png')) throw Error('普通图片请在自动裁剪模式中使用。')
      }
      addLayer(id, labels[id] || original?.name || '我的素材', kind)
    } catch (error) { setMessage(error instanceof Error ? error.message : '素材无法使用') }
  }
  async function upload(files: File[], kind: FrameLayer['kind']) {
    if (!editable || working.current || !files.length) return
    working.current = true; setUploading(true)
    const nextSources = { ...sources }, nextLabels = { ...labels }, nextKinds = { ...kinds }
    let added = 0
    try {
      for (const file of (kind === 'BODY' ? files.slice(0, 1) : files)) {
        if (!file.size || file.size > 2097152) throw Error('单个素材不能超过 2 MB。')
        const bytes = new Uint8Array(await file.arrayBuffer())
        if (kind === 'DECORATION' || latest.current.mode === 'FREE_PNG') {
          if (!packedPngHasAlpha(bytes)) throw Error('自由 PNG 和装饰挂件需要带透明通道的 PNG。')
        } else {
          const png = [137,80,78,71,13,10,26,10].every((n,i) => bytes[i] === n)
          const jpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
          const webp = String.fromCharCode(...bytes.slice(0,4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8,12)) === 'WEBP'
          if (!(png || jpeg || webp)) throw Error('自动裁剪仅支持真实 PNG、JPG 或 WebP 图片。')
        }
        const url = URL.createObjectURL(file)
        try {
          const image = new Image(); image.src = url; await image.decode()
          if (image.naturalWidth * image.naturalHeight > 40000000) throw Error('图片像素过大，请缩小后重试。')
        } finally { URL.revokeObjectURL(url) }
        const src = await asDataUrl(file)
        if (Object.values(nextSources).reduce((n, value) => n + value.length, 0) + src.length > 16000000) throw Error('本设备的素材已达到容量上限，请优化图片体积。')
        const id = crypto.randomUUID(), name = file.name.slice(0, 120)
        addLayer(id, name, kind)
        nextSources[id] = src; nextLabels[id] = name; nextKinds[id] = kind
        added++
      }
      setMessage('已添加 ' + added + ' 个素材，可以在画布上拖动。')
    } catch (error) { setMessage(error instanceof Error ? error.message : '素材上传失败。') }
    finally {
      if (added) { setSources(nextSources); setLabels(nextLabels); setKinds(nextKinds) }
      working.current = false; setUploading(false)
    }
  }

  function start(event: PointerEvent<HTMLDivElement>) {
    if (!editable || event.button !== 0 || !stage.current) return
    const kind = ((event.target as HTMLElement).closest<HTMLElement>('[data-transform]')?.dataset.transform || 'move') as TransformKind
    const point = filePoint(event, { box: stage.current.getBoundingClientRect() })
    const prev = latest.current
    if (gesture.current) {
      if (pointers.current.size !== 1 || gesture.current.kind !== 'move') return
      stage.current.setPointerCapture(event.pointerId); pointers.current.set(event.pointerId, point)
      const [a,b] = [...pointers.current.values()]
      const layer = prev.layers.find(row => row.id === gesture.current?.layer.id)
      if (layer) gesture.current.pinch = { distance: Math.max(1, Math.hypot(a.x-b.x,a.y-b.y)), scale: layer.scale }
      return
    }
    const asset = active && assets.get(active.assetId)
    // Prefer the selected layer inside its frame, otherwise pick the visible topmost layer.
    const selectedHit = active && asset && hitFrameLayer([active], assets, prev.mode, point)
    const layer = kind !== 'move' ? active : selectedHit || hitFrameLayer(prev.layers, assets, prev.mode, point) || (active?.kind === 'BODY' && active.visible ? active : undefined)
    if (!layer || layer.locked || !layer.visible) return
    stage.current.setPointerCapture(event.pointerId)
    pointers.current.set(event.pointerId, point)
    gesture.current = { doc: prev, layer, origin: point, kind, changed: false }
    setSelected(layer.id)
    setEditing(true)
  }
  function move(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current
    if (!current || !stage.current || !pointers.current.has(event.pointerId)) return
    const box = stage.current.getBoundingClientRect(), point = filePoint(event, { box })
    pointers.current.set(event.pointerId, point)
    if (!current.changed && pointers.current.size === 1 && Math.hypot(point.x-current.origin.x,point.y-current.origin.y) < 2) return
    let values: Partial<FrameLayer>
    if (current.pinch && pointers.current.size === 2) {
      const [a,b] = [...pointers.current.values()]
      values = { scale: within(current.pinch.scale * Math.hypot(a.x-b.x,a.y-b.y) / current.pinch.distance, 0.01, 16) }
    } else {
      if (current.pinch) return
      values = transformFrameLayer(current.layer, current.kind, current.origin, point, event.altKey ? 0 : 6 * 1024 / box.width)
    }
    const last = latest.current, next = { ...last, layers: last.layers.map(row => row.id === current.layer.id ? { ...row, ...values } : row) }
    current.changed = true
    latest.current = next; setDoc(next)
  }
  function finish(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId) || pointers.current.size) return
    const current = gesture.current
    gesture.current = null
    setEditing(false)
    if (!current?.changed) return
    setHistory(list => [...list.slice(-49), current.doc])
    setFuture([])
  }
  async function makePng(outputSize: number, submission = false) {
    const documentState = latest.current
    if (documentState.mode === 'AUTO_CROP' && !documentState.cropEnabled) throw Error('请先执行圆环裁剪，或切换为自由 PNG。')
    if (submission && !documentState.layers.some(layer => layer.kind === 'BODY' && layer.visible && layer.opacity > 0 && assets.has(layer.assetId))) throw Error('提交前请添加并显示头像框主体。')
    const out = document.createElement('canvas')
    renderFrameDocument(out, documentState, assets, outputSize)
    if (submission) {
      const pixels = out.getContext('2d')!.getImageData(0,0,out.width,out.height).data
      let hasArt = false, hasAlpha = false
      for (let i = 3; i < pixels.length && !(hasArt && hasAlpha); i += 4) {
        if (pixels[i] > 0) hasArt = true
        if (pixels[i] < 255) hasAlpha = true
      }
      if (!hasArt || !hasAlpha) throw Error('画布必须包含可见作品和透明区域。')
    }
    let blob = await pngBlob(out)
    if (blob.size > 2097152) {
      const response = await fetch('/api/studio/avatar-frame/optimize', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: blob })
      if (!response.ok) {
        const result = await response.json().catch(() => ({}))
        throw Error(result.message || '无损优化后仍超过 2 MB。请简化作品后重试。')
      }
      blob = await response.blob()
    }
    return blob
  }
  async function download() {
    if (!editable || working.current) return
    working.current = true; setExporting(true)
    try {
      const url = URL.createObjectURL(await makePng(exportSize)), a = document.createElement('a')
      a.href = url; a.download = 'avatar-frame-' + exportSize + '.png'; a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setMessage('透明 PNG 已下载，头像和辅助线未包含在成品中。')
    } catch (error) { setMessage(error instanceof Error ? error.message : '导出失败') }
    finally { working.current = false; setExporting(false) }
  }
  const resetPosition = () => { patch({ x: frameCenter, y: frameCenter }) }
  function duplicate() {
    if (!editable || !active || active.locked || active.kind !== 'DECORATION' || doc.layers.length >= 256) return
    const next = { ...active, id: crypto.randomUUID() }
    change({ ...doc, layers: [...doc.layers, next] }); setSelected(next.id)
  }
  function forgetAsset(id: string) {
    if (![doc, ...history, ...future].every(entry => entry.layers.every(layer => layer.assetId !== id))) {
      setMessage('该素材仍被画布或撤销记录引用。'); return
    }
    setSources(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => key !== id)))
  }
  return {
    doc, sources, active, assets, labels, kinds, draft, selected, setSelected, message, setMessage, size, preview,
    stage, canvas, editing, editable, uploading, exporting, change, undo, redo, patch, remove, arrange, upload, reuse, duplicate,
    start, move, finish, resetPosition, forgetAsset, resetTransform: () => active && patch(defaultPosition(active.kind)),
    download, exportSize, setExportSize, makePng, canUndo: Boolean(history.length), canRedo: Boolean(future.length),
  }
}
