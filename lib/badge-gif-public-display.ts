import { BADGE_GIF_DISPLAY_LIMIT_BYTES } from './gif-display-verification'

const part = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}'
const displayPattern = new RegExp('^badge-gif/ready/(' + part + ')/(' + part + ')/display\\.gif$')

export function badgeGifPublicDisplayKey(key: string, assetId?: string) {
  const match = displayPattern.exec(key)
  if (!match || (assetId && match[1] !== assetId)) return null
  return 'badges/motion/' + match[1] + '/' + match[2] + '/display.gif'
}

/** Immutable, separate high-resolution detail still; never the gallery icon. */
export function badgeGifPublicDetailPosterKey(key: string, assetId?: string) {
  return badgeGifPublicDisplayKey(key, assetId)?.replace(/display\.gif$/, 'detail-v1.webp') ?? null
}

/** The public grant and detail DTO must agree on the same verified immutable asset. */
export function getVerifiedPublicBadgeMotion(badge: { visibility: string; isActive: boolean; isEnabled: boolean; MotionAsset?: { id: string; state: string; displayKey: string | null; displayBytes: number | null; verifiedAt: Date | null } | null }) {
  if (badge.visibility !== 'PUBLIC' || !badge.isEnabled || !badge.isActive) return null
  const asset = badge.MotionAsset
  if (asset?.state !== 'READY' || !asset.verifiedAt || !asset.displayKey || !asset.displayBytes ||
      asset.displayBytes < 1 || asset.displayBytes >= BADGE_GIF_DISPLAY_LIMIT_BYTES) return null
  const key = badgeGifPublicDisplayKey(asset.displayKey, asset.id)
  return key ? { key, detailKey: badgeGifPublicDetailPosterKey(asset.displayKey, asset.id), displayBytes: asset.displayBytes } : null
}
