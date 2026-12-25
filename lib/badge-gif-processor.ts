import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { readBadgeGifStructure, decodedBadgeGif, type BadgeGifDecodeBudget, type BadgeGifStructure } from './badge-gif-decoder'
import { chooseBadgeGifDisplay, type BadgeGifCandidate } from './badge-gif-display-policy'

const exec = promisify(execFile)
type LocalCandidate = BadgeGifCandidate & { path: string; structure: BadgeGifStructure }
const maxDecodedPixels = 200_000_000

export class InvalidBadgeGifSource extends Error {
  constructor() { super('BADGE_GIF_SOURCE_INVALID') }
}

async function checkedStructure(path: string, budget: BadgeGifDecodeBudget) {
  const structure = await readBadgeGifStructure(path, budget)
  if (structure.delays.length < 2 || structure.width * structure.height * structure.delays.length > maxDecodedPixels) {
    throw new InvalidBadgeGifSource()
  }
  return structure
}

export async function badgeGifFileDigest(path: string) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function decodeBadgeGifPoster(path: string, ffmpeg: string, budget: BadgeGifDecodeBudget, signal: AbortSignal) {
  let posterFrame: Uint8Array | null = null
  const source = await checkedStructure(path, budget)
  const decoded = decodedBadgeGif(path, ffmpeg, source, budget.timeoutMs, signal)
  for await (const frame of decoded.frames) {
    // A fully transparent terminal frame is not a usable thumbnail.
    if (frame.rgba.some((pixel, index) => index % 4 === 3 && pixel !== 0)) posterFrame = frame.rgba
  }
  if (!posterFrame) throw new InvalidBadgeGifSource()
  return { source, posterFrame }
}

async function encodeBadgeGifPoster(posterFrame: Uint8Array, source: BadgeGifStructure) {
  const poster = await sharp(posterFrame, { raw: { width: source.width, height: source.height, channels: 4 } })
    .resize(192, 192, { fit: 'inside', withoutEnlargement: true }).webp({ lossless: true }).toBuffer()
  if (!(poster.byteLength < 2 * 1024 * 1024)) throw new Error('BADGE_GIF_POSTER_SIZE')
  return poster
}

async function encodeBadgeGifDetailPoster(posterFrame: Uint8Array, source: BadgeGifStructure) {
  // Keep native dimensions up to the detail-card resolution budget, then use
  // lossless WebP with the exact same terminal alpha/frame as the small icon.
  for (const size of [1024, 864, 768, 640, 512]) {
    const poster = await sharp(posterFrame, { raw: { width: source.width, height: source.height, channels: 4 } })
      .resize(size, size, { fit: 'inside', withoutEnlargement: true }).webp({ lossless: true }).toBuffer()
    if (poster.byteLength < 2 * 1024 * 1024) return poster
  }
  throw new Error('BADGE_GIF_DETAIL_POSTER_SIZE')
}

export async function buildBadgeGifDetailPoster(path: string, ffmpeg: string, budget: BadgeGifDecodeBudget, signal: AbortSignal) {
  const { source, posterFrame } = await decodeBadgeGifPoster(path, ffmpeg, budget, signal)
  return encodeBadgeGifDetailPoster(posterFrame, source)
}

export async function buildBadgeGifPoster(path: string, ffmpeg: string, budget: BadgeGifDecodeBudget, signal: AbortSignal) {
  const { source, posterFrame } = await decodeBadgeGifPoster(path, ffmpeg, budget, signal)
  return encodeBadgeGifPoster(posterFrame, source)
}

/** This processor only handles generated private spool paths. It neither runs
 * in HTTP requests nor receives a client-provided executable or shell command.
 */
export async function processBadgeGifSpool(dir: string, tools: { ffmpeg: string; gifsicle?: string },
  budget: BadgeGifDecodeBudget, signal: AbortSignal) {
  const sourcePath = join(dir, 'source.gif')
  let result: Awaited<ReturnType<typeof decodeBadgeGifPoster>>
  try {
    result = await decodeBadgeGifPoster(sourcePath, tools.ffmpeg, budget, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof InvalidBadgeGifSource || error instanceof Error && /^BADGE_GIF_(STRUCTURE|PIXEL|FRAME|DECODER|DECODE|SOURCE)/.test(error.message)) {
      throw new InvalidBadgeGifSource()
    }
    throw error
  }
  const { source, posterFrame } = result
  const candidates: LocalCandidate[] = [{ id: 'original', kind: 'ORIGINAL', bytes: source.bytes, path: sourcePath, structure: source }]
  if (tools.gifsicle) {
    for (const level of [1, 2, 3]) {
      signal.throwIfAborted()
      const path = join(dir, `lossless-${level}.gif`)
      try {
        await exec(tools.gifsicle, ['--no-ignore-errors', '-Okeep-empty', '--no-comments', '-O' + level,
          '--conserve-memory', sourcePath, '-o', path],
        { shell: false, windowsHide: true, maxBuffer: 32 * 1024, timeout: Math.min(budget.timeoutMs, 25_000), signal })
        const bytes = (await stat(path)).size
        if (bytes > source.bytes) continue
        const structure = await checkedStructure(path, budget)
        candidates.push({ id: 'lossless-' + level, kind: 'LOSSLESS', bytes, path, structure })
      } catch {
        // Optimizer unavailable, malformed or resource-bound: original remains a candidate.
        signal.throwIfAborted()
      }
    }
  }
  const outcome = await chooseBadgeGifDisplay({
    sourceBytes: source.bytes, candidates, decodedSource: async () => decodedBadgeGif(sourcePath, tools.ffmpeg, source, budget.timeoutMs, signal),
    decodedCandidate: async candidate => decodedBadgeGif(candidate.path, tools.ffmpeg, candidate.structure, budget.timeoutMs, signal),
    framePixels: budget.framePixels, maxFrames: budget.maxFrames,
  })
  signal.throwIfAborted()
  if (!outcome) return null
  const poster = await encodeBadgeGifPoster(posterFrame, source)
  return {
    path: outcome.candidate.path,
    poster,
    detailPoster: await encodeBadgeGifDetailPoster(posterFrame, source).catch(() => null),
    proof: { displayBytes: outcome.decoded.bytes, displaySha256: await badgeGifFileDigest(outcome.candidate.path),
      width: outcome.decoded.width, height: outcome.decoded.height, frameCount: outcome.decoded.frames,
      durationCs: outcome.decoded.durationCentiseconds, rawRepeatCount: source.loop, metBytesTarget: outcome.meetsTarget },
  }
}
