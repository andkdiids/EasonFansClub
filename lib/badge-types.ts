export type BadgeVisibility = 'PUBLIC' | 'HIDDEN' | 'SECRET'
export type BadgeRarity = 'COMMON' | 'RARE' | 'EPIC' | 'LEGENDARY' | 'LIMITED'
export type BadgeGrantType = 'AUTO' | 'MANUAL' | 'EVENT'
export type BadgeEffectType = 'NONE' | 'SHINE' | 'GLOW' | 'SPARKLE'
export type BadgeNicknameEffect = 'NONE' | 'COLOR' | 'GOLD' | 'GRADIENT' | 'GLOW'
export type BadgeAvailabilityStatus = 'PERMANENT' | 'UPCOMING' | 'AVAILABLE' | 'ENDED'
export type BadgeValidityType = 'PERMANENT' | 'DAYS'
export type UserBadgeStatus = 'ACTIVE' | 'GRAYED' | 'EXPIRED' | 'REVOKED'

export type BadgeSeriesView = {
  id: string
  code: string
  name: string
  description?: string | null
  sortOrder: number
  isEnabled?: boolean
}

export type BadgeProgressView = {
  current: number
  target: number
  percentage: number
  operator: 'GTE' | 'LTE' | 'EQ'
  unitLabel?: string
  progressUnsupported?: boolean
}

export type BadgeOwnershipStatsView = {
  ownerCount: number
  totalUsers: number
  rate: number
  display: string
}

export type BadgeShowcaseItemView = {
  slot: number
  badge: BadgeView
}

export type BadgeSeriesProgressView = {
  collected: number
  total: number
  /** Legacy numeric display, capped below 100 for undisclosed incomplete series. */
  percentage: number
  completed: boolean
  /** null means an exact visible percentage cannot be displayed. */
  displayPercentage?: number | null
  completionState?: 'COMPLETE' | 'INCOMPLETE' | 'INCOMPLETE_UNDISCLOSED' | 'VISITOR_VISIBLE_ONLY' | 'NO_TARGETS'
}

export type BadgeSeriesCompletionView = BadgeSeriesProgressView & {
  series: BadgeSeriesView
  reward: BadgeView | null
}

export type EquippedBadgeView = {
  id: string
  /** Stable user-selected order in the equipped-badge relation. */
  position?: number
  code?: string
  name: string
  imageUrl: string | null
  effectType: BadgeEffectType
  nicknameEffect: BadgeNicknameEffect
  nicknameColor: string | null
  nicknameGradientStart: string | null
  nicknameGradientEnd: string | null
  rarity?: BadgeRarity
  obtainedAt?: string | null
  expiresAt?: string | null
  validityType?: BadgeValidityType
  validityDays?: number | null
  description?: string | null
  acquisitionDescription?: string | null
  isWearable?: boolean
  isEnabled?: boolean
  series?: BadgeSeriesView | null
  tierGroupCode?: string | null
  tierLevel?: number | null
  isHighestTier?: boolean
}

export type BadgeView = Omit<EquippedBadgeView, 'rarity' | 'obtainedAt'> & {
  /** Details may request signed motion independently; gallery artwork is always the poster for these assets. */
  hasMotion?: boolean
  serialEdition?: { kind: 'LIMITED' | 'TIMED'; total: number | null; text: string }
  rarity: BadgeRarity
  description: string | null
  acquisitionDescription: string | null
  visibility: BadgeVisibility
  grantType: BadgeGrantType
  isWearable: boolean
  isEnabled: boolean
  sortOrder: number
  status: 'OBTAINED' | 'NOT_OBTAINED' | 'HIDDEN'
  obtainedAt: string | null
  expiresAt?: string | null
  validityType?: BadgeValidityType
  validityDays?: number | null
  remainingDays?: number | null
  isEquipped: boolean
  /** Current ownership lifecycle; grayed ownership remains in the gallery but cannot be equipped. */
  ownershipStatus?: 'ACTIVE' | 'GRAYED'
  isGrayed?: boolean
  series?: BadgeSeriesView | null
  tierGroupCode?: string | null
  tierLevel?: number | null
  isHighestTier?: boolean
  availabilityStatus?: BadgeAvailabilityStatus
  availableFrom?: string | null
  availableUntil?: string | null
  progress?: BadgeProgressView | null
  ownershipStats?: BadgeOwnershipStatsView | null
}

export type BadgeHistoryView = {
  recordId: string
  badge: Pick<BadgeView, 'id' | 'code' | 'name' | 'imageUrl' | 'effectType' | 'rarity' | 'description' | 'acquisitionDescription' | 'visibility' | 'series' | 'validityType' | 'validityDays'>
  awardedAt: string
  obtainedAt: string
  expiresAt: string | null
  expiredAt: string | null
  revokedAt: string | null
  revokeReason?: string | null
  status: UserBadgeStatus
  sourceType: string | null
  grantReason?: string | null
}

export type BadgeEquipmentSummary = { obtained: number; equipped: number; unequipped: number; eligibleUnequipped: number }

export type BadgeCollectionView = {
  equipmentSummary?: BadgeEquipmentSummary
  target: { id: string; uid: number }
  isSelf: boolean
  /** All currently equipped badges, ordered by position. */
  equippedBadges: EquippedBadgeView[]
  /** Legacy compatibility field; always mirrors equippedBadges[0] when present. */
  equippedBadgeId: string | null
  obtainedCount: number
  visibleTotal: number
  publicObtainedCount?: number
  publicTotal?: number
  hiddenObtainedCount?: number
  hiddenTotal?: number
  completionPercentage?: number
  items: BadgeView[]
  showcase?: BadgeShowcaseItemView[]
  recent?: BadgeView[]
  history?: BadgeHistoryView[]
  seriesCompletions?: BadgeSeriesCompletionView[]
}

/** The client-safe mirror of the server-side tracking eligibility rules. */
export function canTrackBadgeView(badge: BadgeView) {
  return badge.status === 'NOT_OBTAINED'
    && badge.visibility === 'PUBLIC'
    && badge.grantType === 'AUTO'
    && badge.isEnabled
    && Boolean(badge.progress && !badge.progress.progressUnsupported)
    && (badge.availabilityStatus === 'PERMANENT' || badge.availabilityStatus === 'AVAILABLE')
}

export type BadgeGallerySeriesView = {
  series: BadgeSeriesView
  collected: number
  total: number
  /** Null when visible members are complete but the exact remaining progress is private. */
  percentage: number | null
  completed: boolean
  reward: BadgeView | null
}

/**
 * The bounded, privacy-filtered DTO used by the public badge exhibition hall.
 * It intentionally contains BadgeView fields only; BadgeRule is never exposed.
 */
export type BadgeGalleryView = {
  isAuthenticated: boolean
  items: BadgeView[]
  total: number
  obtainedCount: number
  collectibleTotal: number
  collectibleObtainedCount: number
  completionPercentage: number
  series: BadgeGallerySeriesView[]
}

export const BADGE_VISIBILITIES: BadgeVisibility[] = ['PUBLIC', 'HIDDEN', 'SECRET']
export const BADGE_RARITIES: BadgeRarity[] = ['COMMON', 'RARE', 'EPIC', 'LEGENDARY', 'LIMITED']
export const BADGE_GRANT_TYPES: BadgeGrantType[] = ['AUTO', 'MANUAL', 'EVENT']
export const BADGE_EFFECT_TYPES: BadgeEffectType[] = ['NONE', 'SHINE', 'GLOW', 'SPARKLE']
export const BADGE_NICKNAME_EFFECTS: BadgeNicknameEffect[] = ['NONE', 'COLOR', 'GOLD', 'GRADIENT', 'GLOW']
export const BADGE_VALIDITY_TYPE_LABELS: Record<BadgeValidityType, string> = { PERMANENT: '永久有效', DAYS: '自定义有效期' }

export const BADGE_RARITY_LABELS: Record<BadgeRarity, string> = {
  COMMON: '普通',
  RARE: '稀有',
  EPIC: '史诗',
  LEGENDARY: '传说',
  LIMITED: '限定',
}

export const BADGE_VISIBILITY_LABELS: Record<BadgeVisibility, string> = {
  PUBLIC: '公开',
  HIDDEN: '隐藏',
  SECRET: '秘密',
}

export const BADGE_GRANT_TYPE_LABELS: Record<BadgeGrantType, string> = {
  AUTO: '自动',
  MANUAL: '手动',
  EVENT: '活动',
}

export const BADGE_EFFECT_TYPE_LABELS: Record<BadgeEffectType, string> = {
  NONE: '无效果',
  SHINE: '闪耀（扫光）',
  GLOW: '呼吸光',
  SPARKLE: '闪烁点缀',
}

export const BADGE_NICKNAME_EFFECT_LABELS: Record<BadgeNicknameEffect, string> = {
  NONE: '无',
  COLOR: '单色',
  GOLD: '浅金',
  GRADIENT: '渐变',
  GLOW: '轻微发光',
}

export const BADGE_COLOR_PATTERN = /^#[0-9a-f]{6}$/i

export function normalizeBadgeColor(value: unknown) {
  if (typeof value !== 'string') return null
  const color = value.trim().toLowerCase()
  return BADGE_COLOR_PATTERN.test(color) ? color : null
}

// The legacy nicknameEffect enum remains in the database for compatibility.
// In the nickname renderer, every non-NONE value now means "shine enabled";
// nicknameColor is the shine color and never controls the base text color.
export const BADGE_NICKNAME_SHINE_FALLBACK = '#f3d98b'

export function isBadgeNicknameShineEnabled(badge?: Pick<EquippedBadgeView, 'nicknameEffect'> | null) {
  return Boolean(badge && badge.nicknameEffect !== 'NONE')
}

export function getBadgeNicknameShineColor(badge?: Pick<EquippedBadgeView, 'nicknameColor'> | null) {
  return normalizeBadgeColor(badge?.nicknameColor) || BADGE_NICKNAME_SHINE_FALLBACK
}
