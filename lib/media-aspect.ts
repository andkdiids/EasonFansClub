/**
 * Media aspect helpers.
 *
 * The post detail page used to size every media box with a hard-coded `4 / 3`.
 * A portrait still was therefore letterboxed inside a landscape box (the "wide
 * blank bars" report) while the live-photo video filled that same box with
 * `object-fit: cover` (the "zoomed and cropped" report). Both symptoms came
 * from one place: a container ratio that had nothing to do with the picture.
 *
 * The carded ratio below is derived from the still cover's own pixel size, so
 * the box, the still and the clip share one geometry.
 */

/** Used only until the cover reports its real size. */
export const DEFAULT_MEDIA_ASPECT = '4 / 3'

/** A ratio outside this range is treated as broken metadata, not as media. */
const MIN_ASPECT = 1 / 30
const MAX_ASPECT = 30

export type MediaSize = Readonly<{ width: number; height: number }>

function positiveInteger(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return null
  const rounded = Math.round(parsed)
  return rounded > 0 ? rounded : null
}

/**
 * The CSS `aspect-ratio` value for a still of this pixel size, or `null` when
 * the size is missing or implausible.
 */
export function mediaAspectRatio(width: unknown, height: unknown): string | null {
  const w = positiveInteger(width)
  const h = positiveInteger(height)
  if (!w || !h) return null
  const ratio = w / h
  if (ratio < MIN_ASPECT || ratio > MAX_ASPECT) return null
  return `${w} / ${h}`
}

/** True when the two sizes describe the same shape (within a pixel of slack). */
export function sameMediaAspect(left: MediaSize | null | undefined, right: MediaSize | null | undefined): boolean {
  if (!left || !right) return false
  if (!left.width || !left.height || !right.width || !right.height) return false
  return Math.abs(left.width / left.height - right.width / right.height) < 0.01
}

/**
 * Inline style carrying the container ratio. Callers fall back to
 * {@link DEFAULT_MEDIA_ASPECT} through the CSS custom property default, so an
 * unknown size never collapses the box to zero height.
 */
export function mediaAspectStyle(ratio: string | null): Record<string, string> {
  return { '--post-media-aspect': ratio || DEFAULT_MEDIA_ASPECT }
}

/** Pick the first usable ratio from a still's own measurement, then metadata. */
export function resolveMediaAspect(
  measured: MediaSize | null | undefined,
  metadata: MediaSize | null | undefined,
): string | null {
  return mediaAspectRatio(measured?.width, measured?.height)
    ?? mediaAspectRatio(metadata?.width, metadata?.height)
}

/**
 * A clip whose shape does not match its still must still be shown whole. This
 * mirrors the CSS contract (`object-fit: contain`) in a testable place.
 */
export function shouldLetterboxVideo(still: MediaSize | null | undefined, clip: MediaSize | null | undefined): boolean {
  if (!still?.width || !still?.height || !clip?.width || !clip?.height) return false
  return !sameMediaAspect(still, clip)
}
