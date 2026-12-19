export type EffectPngGeometry = Readonly<{
  sourceWidth: number
  sourceHeight: number
  offsetX: number
  offsetY: number
  scale: number
  angle: number
  opacity: number
}>

export type EffectPngAlphaBounds = Readonly<{ left: number; top: number; width: number; height: number }>

export function effectPngBox(frameSize: number, value: EffectPngGeometry) {
  const longest = Math.max(value.sourceWidth, value.sourceHeight)
  const unit = frameSize * value.scale / longest
  return {
    width: value.sourceWidth * unit,
    height: value.sourceHeight * unit,
    centerX: frameSize * (0.5 + value.offsetX / 100),
    centerY: frameSize * (0.5 + value.offsetY / 100),
  }
}

export function effectPngDragOffset(start: number, delta: number, frameSize: number) {
  if (!Number.isFinite(delta) || !Number.isFinite(frameSize) || frameSize <= 0) return start
  return Math.round((start + delta * 100 / frameSize) * 100) / 100
}
