import { FRAME_CANVAS_SIZE, type FrameDocument, type FrameLayer } from './frame-document'

export type FramePoint = { x: number; y: number }
export type FrameImageSize = { width: number; height: number }
export type TransformKind = 'move' | 'resize' | 'rotate'
export const frameCenter = FRAME_CANVAS_SIZE / 2
export const within = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

/** Mirror the existing renderer's aspect-preserving fit; document V1 stays unchanged. */
export function layerDisplaySize(layer: FrameLayer, image: FrameImageSize, mode: FrameDocument['mode']) {
  const edge = layer.kind === 'BODY' && mode === 'AUTO_CROP'
    ? Math.min(image.width, image.height) : Math.max(image.width, image.height)
  const fit = FRAME_CANVAS_SIZE * layer.scale / edge
  return { width: image.width * fit, height: image.height * fit }
}

export function hitFrameLayer(layers: FrameLayer[], assets: ReadonlyMap<string, FrameImageSize>, mode: FrameDocument['mode'], point: FramePoint) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i], asset = assets.get(layer.assetId)
    if (!layer.visible || layer.locked || !asset) continue
    const { width, height } = layerDisplaySize(layer, asset, mode)
    const angle = layer.rotation * Math.PI / 180
    const dx = point.x - layer.x, dy = point.y - layer.y
    if (Math.abs(dx * Math.cos(angle) + dy * Math.sin(angle)) <= width / 2 &&
        Math.abs(dy * Math.cos(angle) - dx * Math.sin(angle)) <= height / 2) return layer
  }
  return undefined
}

export function transformFrameLayer(original: FrameLayer, kind: TransformKind, start: FramePoint, now: FramePoint, snap: number): Partial<FrameLayer> {
  if (kind === 'move') {
    const align = (value: number) => Math.abs(value - frameCenter) <= snap ? frameCenter : within(value, -4096, 5120)
    return { x: align(original.x + now.x - start.x), y: align(original.y + now.y - start.y) }
  }
  const a = { x: start.x - original.x, y: start.y - original.y }, b = { x: now.x - original.x, y: now.y - original.y }
  if (kind === 'resize') return { scale: within(original.scale * Math.hypot(b.x, b.y) / Math.max(1, Math.hypot(a.x, a.y)), 0.01, 16) }
  const delta = (Math.atan2(b.y, b.x) - Math.atan2(a.y, a.x)) * 180 / Math.PI
  return { rotation: within(original.rotation + ((delta + 540) % 360 - 180), -36000, 36000) }
}

/** Visual drag order and renderer order share this same array. Locked layers cannot be moved. */
export function reorderFrameLayer(layers: FrameLayer[], source: string, target: string) {
  const from = layers.findIndex(layer => layer.id === source), to = layers.findIndex(layer => layer.id === target)
  if (from < 0 || to < 0 || from === to || layers[from].locked || layers[to].locked) return layers
  const next = [...layers]
  const [moved] = next.splice(from, 1)
  next.splice(to, 0, moved)
  return next
}
