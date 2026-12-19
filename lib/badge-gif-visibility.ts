import { resolveBadgeVisibility } from './badge-visibility'

export function canGrantBadgeGifMotion(viewerId: string | null | undefined,
  badge: { visibility: string; isActive: boolean; isEnabled: boolean },
  owned: { status: string; isHidden?: boolean | null } | null) {
  if ((!owned && (!badge.isEnabled || !badge.isActive)) || owned?.status === 'GRAYED') return false
  const resolved = resolveBadgeVisibility({ viewerId, ownerId: viewerId, badge, userBadge: owned, context: 'BADGE_DETAIL' })
  return resolved.renderMode === 'FULL' && resolved.canSeeMetadata
}
