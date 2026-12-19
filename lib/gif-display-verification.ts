/** This verifier only accepts decoded, composited RGBA frames from an isolated worker. */
export const GIF_DISPLAY_LIMIT_BYTES = 5_000_000
export const BADGE_GIF_DISPLAY_LIMIT_BYTES = 7_000_000
export type GifAnimation = {
  width: number
  height: number
  loop: number | null
  frames: AsyncIterable<{ rgba: Uint8Array; delayCentiseconds: number }>
}

export function gifCompressionPhase(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new Error('GIF_INVALID_SIZE')
  return bytes < GIF_DISPLAY_LIMIT_BYTES ? 'VERIFY_ORIGINAL' : 'LOSSLESS'
}

function verifyDimensions(width: number, height: number, framePixels: number) {
  if (![width, height, framePixels].every(Number.isSafeInteger) ||
      width < 1 || height < 1 || width > 65535 || height > 65535 || width * height > framePixels) {
    throw new Error('GIF_DECODE_BUDGET')
  }
}

export async function verifyGifDisplay(original: GifAnimation, candidate: GifAnimation, bytes: number,
  options: { mode: 'LOSSLESS' | 'RESIZE'; framePixels: number; maxFrames: number; policy?: 'BADGE_ORIGINAL' }) {
  if (options.policy === 'BADGE_ORIGINAL') {
    if (options.mode !== 'LOSSLESS') throw new Error('BADGE_GIF_RESIZE_FORBIDDEN')
    if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes >= BADGE_GIF_DISPLAY_LIMIT_BYTES) throw new Error('GIF_DISPLAY_TOO_LARGE')
  } else if (gifCompressionPhase(bytes) !== 'VERIFY_ORIGINAL') throw new Error('GIF_DISPLAY_TOO_LARGE')
  const { width: sw, height: sh } = original
  const { width: dw, height: dh } = candidate
  verifyDimensions(sw, sh, options.framePixels)
  verifyDimensions(dw, dh, options.framePixels)
  if (!Number.isSafeInteger(options.maxFrames) || options.maxFrames < 1) throw new Error('GIF_DECODE_BUDGET')
  if (original.loop !== candidate.loop || (original.loop !== null && (!Number.isInteger(original.loop) ||
      original.loop < 0 || original.loop > 65535))) throw new Error('GIF_LOOP_CHANGED')
  const lossless = options.mode === 'LOSSLESS'
  if (dw > sw || dh > sh ||
      (lossless ? dw !== sw || dh !== sh : (dw === sw && dh === sh) || (sw >= sh
        ? dh !== Math.max(1, Math.round(sh * dw / sw))
        : dw !== Math.max(1, Math.round(sw * dh / sh))))) throw new Error('GIF_DIMENSIONS_CHANGED')
  const a = original.frames[Symbol.asyncIterator](), b = candidate.frames[Symbol.asyncIterator]()
  try {
    let frames = 0, durationCentiseconds = 0, transparent = false
    for (;;) {
      const [input, output] = await Promise.all([a.next(), b.next()])
      if (input.done || output.done) {
        if (input.done !== output.done || frames === 0) throw new Error('GIF_FRAME_COUNT_CHANGED')
        return { frames, durationCentiseconds, transparent, width:dw, height:dh, bytes }
      }
      if (++frames > options.maxFrames) throw new Error('GIF_DECODE_BUDGET')
      const { rgba: from, delayCentiseconds: delay } = input.value
      const { rgba: to, delayCentiseconds: nextDelay } = output.value
      if (!Number.isInteger(delay) || delay < 0 || delay > 65535 || delay !== nextDelay) throw new Error('GIF_FRAME_DELAY_CHANGED')
      if (from.length !== sw * sh * 4 || to.length !== dw * dh * 4) throw new Error('GIF_INVALID_DECODED_FRAME')
      durationCentiseconds += delay
      let visible = false, clear = false
      for (let y = 0; y < dh; y++) {
        const sy = Math.min(sh - 1, Math.floor((y + 0.5) * sh / dh))
        for (let x = 0; x < dw; x++) {
          const sx = Math.min(sw - 1, Math.floor((x + 0.5) * sw / dw))
          const i = (sy * sw + sx) * 4, j = (y * dw + x) * 4
          const alpha = from[i + 3]
          if ((alpha !== 0 && alpha !== 255) || alpha !== to[j + 3]) throw new Error('GIF_TRANSPARENCY_CHANGED')
          if (alpha === 0) {
            transparent = true
            clear = true
          } else visible = true
          if (alpha !== 0 && (from[i] !== to[j] || from[i+1] !== to[j+1] || from[i+2] !== to[j+2])) throw new Error('GIF_FRAME_PIXELS_CHANGED')
        }
      }
      // A legal geometric sample must still not make a frame disappear or fill
      // all its transparency. Try a higher size or leave the asset unpublished.
      if (!lossless && (!visible || !clear)) {
        for (let i = 3; i < from.length; i += 4) {
          if ((!visible && from[i] !== 0) || (!clear && from[i] === 0)) throw new Error('GIF_FRAME_COVERAGE_LOST')
        }
      }
    }
  } finally {
    await Promise.allSettled([a.return?.(), b.return?.()])
  }
}
