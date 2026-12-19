import { spawn } from 'node:child_process'
import { open } from 'node:fs/promises'
import type { GifAnimation } from './gif-display-verification'

export type BadgeGifStructure = Readonly<{
  width: number
  height: number
  loop: number | null
  delays: readonly number[]
  bytes: number
}>
export type BadgeGifDecodeBudget = { framePixels: number; maxFrames: number; sourceBytes: number; timeoutMs: number }

/** Read the actual GIF timing fields, not timing inferred by a video editor.
 * Disk cursor uses one bounded sliding window rather than an input-size buffer.
 */
export async function readBadgeGifStructure(path: string, budget: BadgeGifDecodeBudget): Promise<BadgeGifStructure> {
  if (![budget.sourceBytes, budget.framePixels, budget.maxFrames, budget.timeoutMs].every(n => Number.isSafeInteger(n) && n > 0)) {
    throw new Error('BADGE_GIF_INVALID_DECODE_BUDGET')
  }
  const file = await open(path, 'r')
  const invalid = () => new Error('BADGE_GIF_STRUCTURE_INVALID')
  const started = Date.now()
  try {
    const size = (await file.stat()).size
    if (!Number.isSafeInteger(size) || size < 14 || size > budget.sourceBytes) throw new Error('BADGE_GIF_SOURCE_BUDGET')
    const window = Buffer.allocUnsafe(64 * 1024)
    let position = 0, windowOffset = -1, windowLength = 0
    async function take(count: number) {
      if (position + count > size || Date.now() - started > budget.timeoutMs) throw invalid()
      if (windowOffset === -1 || position < windowOffset || position + count > windowOffset + windowLength) {
        windowOffset = position
        windowLength = (await file.read(window, 0, window.length, windowOffset)).bytesRead
        if (count > windowLength) throw invalid()
      }
      const from = position - windowOffset
      position += count
      return window.subarray(from, from + count)
    }
    function skip(count: number) {
      if (position + count > size) throw invalid()
      position += count
    }
    async function subBlocks() {
      for (;;) {
        const count = (await take(1))[0]
        if (count === 0) return
        skip(count)
      }
    }
    const screen = await take(13)
    if (!['GIF87a', 'GIF89a'].includes(screen.toString('ascii', 0, 6))) throw invalid()
    const width = screen.readUInt16LE(6), height = screen.readUInt16LE(8), flags = screen[10]
    if (!width || !height || width * height > budget.framePixels) throw new Error('BADGE_GIF_PIXEL_BUDGET')
    const globalPalette = Boolean(flags & 128)
    if (globalPalette) skip(3 * 2 ** ((flags & 7) + 1))
    let loop: number | null = null
    let delay: number | null = null
    const delays: number[] = []
    for (;;) {
      const marker = (await take(1))[0]
      if (marker === 59) {
        if (position !== size || delay !== null || !delays.length) throw invalid()
        return { width, height, loop, delays, bytes: size }
      }
      if (marker === 44) {
        if (delays.length >= budget.maxFrames) throw new Error('BADGE_GIF_FRAME_BUDGET')
        const descriptor = await take(9)
        const x = descriptor.readUInt16LE(0), y = descriptor.readUInt16LE(2)
        const w = descriptor.readUInt16LE(4), h = descriptor.readUInt16LE(6), local = descriptor[8]
        if (!w || !h || x + w > width || y + h > height) throw invalid()
        if (local & 128) skip(3 * 2 ** ((local & 7) + 1))
        else if (!globalPalette) throw invalid()
        const lzw = (await take(1))[0]
        if (lzw < 2 || lzw > 8) throw invalid()
        await subBlocks()
        delays.push(delay ?? 0)
        delay = null
        continue
      }
      if (marker !== 33) throw invalid()
      const label = (await take(1))[0]
      if (label === 249) {
        const control = await take(6)
        if (delay !== null || control[0] !== 4 || control[5] !== 0 || ((control[1] >> 2) & 7) > 3) throw invalid()
        delay = control.readUInt16LE(2)
      } else if (label === 254) {
        await subBlocks()
      } else if (label === 255) {
        if ((await take(1))[0] !== 11) throw invalid()
        const application = (await take(11)).toString('ascii')
        if (application === 'NETSCAPE2.0' || application === 'ANIMEXTS1.0') {
          const block = await take(5)
          if (loop !== null || block[0] !== 3 || block[1] !== 1 || block[4] !== 0) throw invalid()
          loop = block.readUInt16LE(2)
        } else await subBlocks()
      } else {
        // Plain Text extensions and unknown graphic blocks can change visual
        // content but aren't composited reliably across renderers.
        throw invalid()
      }
    }
  } finally {
    await file.close()
  }
}

/** Framewise decode in a constrained worker, using independently parsed delays.
 * The worker caller supplies an administrator-configured executable and a
 * generated local file, never a shell string or a user-controlled URL.
 */
export function decodedBadgeGif(path: string, ffmpeg: string, info: BadgeGifStructure, timeoutMs: number, signal?: AbortSignal): GifAnimation {
  return {
    width: info.width, height: info.height, loop: info.loop,
    frames: (async function* () {
      signal?.throwIfAborted()
      const proc = spawn(ffmpeg, ['-nostdin', '-v', 'error', '-xerror', '-threads', '1', '-f', 'gif', '-ignore_loop', '1',
        '-protocol_whitelist', 'file,pipe', '-i', path, '-map', '0:v:0', '-an', '-sn', '-dn', '-vsync', '0',
        '-c:v', 'rawvideo', '-threads', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'], {
        stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
      })
      const result = new Promise<number | null>(resolve => {
        proc.once('error', () => resolve(null))
        proc.once('close', resolve)
      })
      proc.stderr.resume()
      const stop = () => { proc.kill('SIGKILL') }
      signal?.addEventListener('abort', stop, { once: true })
      const timer = setTimeout(stop, timeoutMs)
      const length = info.width * info.height * 4
      let consumed = 0, index = 0
      let frame = Buffer.allocUnsafe(length)
      try {
        for await (const block of proc.stdout) {
          const bytes = block as Buffer
          for (let from = 0; from < bytes.length;) {
            const next = Math.min(bytes.length - from, length - consumed)
            bytes.copy(frame, consumed, from, from + next)
            consumed += next
            from += next
            if (consumed === length) {
              if (index >= info.delays.length) throw new Error('BADGE_GIF_DECODER_FRAME_COUNT')
              yield { rgba: frame, delayCentiseconds: info.delays[index++] }
              consumed = 0
              frame = Buffer.allocUnsafe(length)
            }
          }
        }
        if ((await result) !== 0 || consumed || index !== info.delays.length) throw new Error('BADGE_GIF_DECODE_FAILED')
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', stop)
        if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL')
        await result
      }
    })(),
  }
}
