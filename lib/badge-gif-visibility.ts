import { resolveBadgeVisibility } from './badge-visibility'

export function canGrantBadgeGifMotion(viewerId: string | null | undefined,
  badge: { visibility: string; isActive: boolean; isEnabled: boolean },
  owned: { status: string; isHidden?: boolean | null } | null) {
  const verifiedViewerRecord = viewerId ? owned : null
  if ((!verifiedViewerRecord && (!badge.isEnabled || !badge.isActive)) || verifiedViewerRecord?.status === 'GRAYED') return false
  const resolved = resolveBadgeVisibility({ viewerId, ownerId: viewerId, badge, userBadge: verifiedViewerRecord, context: 'BADGE_DETAIL' })
  return resolved.renderMode === 'FULL' && resolved.canSeeMetadata
}
