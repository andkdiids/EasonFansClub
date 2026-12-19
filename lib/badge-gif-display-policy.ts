import { BADGE_GIF_DISPLAY_LIMIT_BYTES, verifyGifDisplay, type GifAnimation } from './gif-display-verification'

export const BADGE_GIF_OUTCOME_FORMAT = 'image/gif'
type VerifiedGif = Awaited<ReturnType<typeof verifyGifDisplay>>
export type BadgeGifCandidate = { id: string; kind: 'ORIGINAL' | 'LOSSLESS'; bytes: number }
export type AcceptedBadgeGifCandidate<T extends BadgeGifCandidate = BadgeGifCandidate> = Readonly<{
  candidate: T
  decoded: VerifiedGif
  meetsTarget: boolean
}>

export function meetsBadgeGifBytesGoal(bytes: number, originalBytes: number) {
  return Number.isSafeInteger(bytes) && bytes > 0 && Number.isSafeInteger(originalBytes) && originalBytes > 0 &&
    BigInt(bytes) * BigInt(5) <= BigInt(originalBytes) * BigInt(4)
}

/** Optimization is optional; choose only a full-fidelity, strictly eligible image.
 * The byte-identical original wins a tie to avoid pointless changes.
 * The original must be a validated animation, not merely from a trusted upload.
 */
export async function chooseBadgeGifDisplay<T extends BadgeGifCandidate>({
  sourceBytes, candidates, decodedSource, decodedCandidate, framePixels, maxFrames,
}: {
  sourceBytes: number
  candidates: readonly T[]
  decodedSource: () => Promise<GifAnimation>
  decodedCandidate: (candidate: T) => Promise<GifAnimation>
  framePixels: number
  maxFrames: number
}): Promise<AcceptedBadgeGifCandidate<T> | null> {
  if (!Number.isSafeInteger(sourceBytes) || sourceBytes <= 0) throw new Error('BADGE_GIF_INVALID_SOURCE_SIZE')
  const eligible = candidates.filter(candidate => Number.isSafeInteger(candidate.bytes) && candidate.bytes > 0 &&
    candidate.bytes < BADGE_GIF_DISPLAY_LIMIT_BYTES && candidate.bytes <= sourceBytes &&
    (candidate.kind !== 'ORIGINAL' || candidate.bytes === sourceBytes))
    .sort((a, b) => a.bytes - b.bytes || (a.kind === b.kind ? 0 : a.kind === 'ORIGINAL' ? -1 : 1))
  for (const candidate of eligible) {
    try {
      const decoded = await verifyGifDisplay(await decodedSource(), await decodedCandidate(candidate), candidate.bytes, {
        mode: 'LOSSLESS', policy: 'BADGE_ORIGINAL', framePixels, maxFrames,
      })
      if (decoded.frames < 2) continue
      return { candidate, decoded, meetsTarget: meetsBadgeGifBytesGoal(candidate.bytes, sourceBytes) }
    } catch {
      // A corrupt/changed candidate cannot replace a fully verified original.
    }
  }
  return null
}
