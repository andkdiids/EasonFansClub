import { buildPublicMediaUrl, toPublicMediaUrl, toStoredMediaUrl } from './media-url'
import { BadgeServiceError, lockBadgeForMutation, writeBadgeAdminAction } from './badge-service'
import { BADGE_GIF_DISPLAY_LIMIT_BYTES } from './gif-display-verification'
import { prisma } from './prisma'
import { badgeGifPublicDisplayKey } from './badge-gif-public-display'

const idPattern = /^[a-zA-Z0-9_-]{1,191}$/
const assetIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const posterPattern = /^badges\/motion-posters\/[a-f0-9-]{36}\/[a-f0-9-]{36}\.webp$/

export async function attachReadyBadgeGif(input: { badgeId: string; assetId: string; actorId: string; expectedRevision: Date }) {
  if (!idPattern.test(input.badgeId) || !assetIdPattern.test(input.assetId) || !Number.isFinite(input.expectedRevision.getTime())) {
    return { code: 'BADGE_GIF_ATTACH_INVALID' as const }
  }
  try {
    return await prisma.$transaction(async tx => {
      await lockBadgeForMutation(tx, input.badgeId)
      const badge = await tx.badge.findUniqueOrThrow({ where: { id: input.badgeId }, select: { iconUrl: true, motionAssetId: true, updatedAt: true, visibility: true } })
      if (badge.visibility !== 'PUBLIC') return { code: 'BADGE_GIF_PUBLIC_BADGE_REQUIRED' as const }
      const asset = await tx.badgeGifAsset.findFirst({
        where: { id: input.assetId, uploaderId: input.actorId, state: 'READY', verifiedAt: { not: null } },
        select: { id: true, posterKey: true, displayKey: true, displayBytes: true, Badge: { select: { id: true } } },
      })
      if (!asset?.posterKey || !posterPattern.test(asset.posterKey) || !asset.posterKey.startsWith('badges/motion-posters/' + asset.id + '/') ||
          !asset.displayKey || !badgeGifPublicDisplayKey(asset.displayKey, asset.id) ||
          !asset.displayBytes || asset.displayBytes < 1 || asset.displayBytes >= BADGE_GIF_DISPLAY_LIMIT_BYTES) {
        return { code: 'BADGE_GIF_ASSET_NOT_READY' as const }
      }
      if (badge.motionAssetId === asset.id) return { code: 'ATTACHED' as const, iconUrl: toPublicMediaUrl(badge.iconUrl), revision: badge.updatedAt }
      if (badge.updatedAt.getTime() !== input.expectedRevision.getTime()) return { code: 'BADGE_GIF_STALE_BADGE' as const }
      if (asset.Badge) return { code: 'BADGE_GIF_ASSET_ALREADY_ATTACHED' as const }
      const updated = await tx.badge.update({ where: { id: input.badgeId }, data: {
        iconUrl: toStoredMediaUrl(buildPublicMediaUrl(asset.posterKey)), motionAssetId: asset.id,
      }, select: { iconUrl: true, updatedAt: true } })
      await writeBadgeAdminAction(tx, { actorId: input.actorId, action: 'BADGE_ANIMATED_ART_ATTACH', badgeId: input.badgeId,
        detail: { assetId: asset.id, previousAssetId: badge.motionAssetId, verifiedDisplayBytes: asset.displayBytes } })
      return { code: 'ATTACHED' as const, iconUrl: toPublicMediaUrl(updated.iconUrl), revision: updated.updatedAt }
    })
  } catch (error) {
    if (error instanceof BadgeServiceError && error.code === 'BADGE_NOT_FOUND') return { code: 'BADGE_GIF_BADGE_NOT_FOUND' as const }
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') return { code: 'BADGE_GIF_ASSET_ALREADY_ATTACHED' as const }
    throw error
  }
}
