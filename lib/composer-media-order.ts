/** Versioned order for otherwise unchanged type-specific arrays. Each image occurrence is distinct. */
export type ComposerMediaOrder = { version: 1; kinds: string }

export function parseComposerMediaOrder(raw: unknown, imageCount: number, videoCount: number) {
  if (raw === undefined) return undefined
  if (!Number.isInteger(imageCount) || !Number.isInteger(videoCount) || imageCount < 0 || imageCount > 9 ||
      videoCount < 0 || videoCount > 3 || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('invalid_composer_media_order')
  }
  const {version, kinds} = raw as Record<string, unknown>
  if (version !== 1 || typeof kinds !== 'string' || kinds.length !== imageCount + videoCount ||
      /[^IV]/.test(kinds) || [...kinds].filter(kind => kind === 'I').length !== imageCount) {
    throw new Error('invalid_composer_media_order')
  }
  return {version: 1, kinds} as const
}

export function composerMediaPositions(order: ComposerMediaOrder) {
  const images: number[] = [], videos: number[] = []
  for (let i = 0; i < order.kinds.length; i++) {
    ;(order.kinds[i] === 'I' ? images : videos).push(i)
  }
  return {images, videos}
}

export function reconcileComposerMediaPositions(raw: unknown, occupied: readonly number[], videoCount: number) {
  const order = parseComposerMediaOrder(raw, occupied.length, videoCount)
  if (!order) return undefined
  const {images, videos} = composerMediaPositions(order)
  const sorted = [...occupied].sort((a, b) => a - b)
  if (images.some((position, i) => position !== sorted[i])) throw new Error('composer_media_reservation_mismatch')
  return videos
}
