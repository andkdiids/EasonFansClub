import { bindBadgeSerialGrant, lockBadgeSerialEdition, planBadgeSerialGrant } from '@/lib/badge-serial-service'
import { prescriptionAmountMetricKey } from '@/lib/badge-prescription-amount'
import { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import { toPublicMediaUrl } from '@/lib/media-url'
import { prisma } from '@/lib/prisma'
import { orderedAdminUserResults, rankAdminUsers } from '@/lib/admin-user-search-server'
import type { BadgeSerialEdition } from '@prisma/client'
import { formatBadgeCollectionNumber } from './badge-serial-policy'
import type { BadgeCollectionView, BadgeGalleryView, BadgeHistoryView, BadgeShowcaseItemView, BadgeView, EquippedBadgeView } from '@/lib/badge-types'
import { calculateBadgeRuleProgress, canExposeLiveBadgeProgress, getBadgeAvailability, getBadgeOwnershipStats, getUserBadgeRuleProgress, type BadgeOwnershipStats } from '@/lib/badge-phase2'
import { getUserBadgeMetric } from '@/lib/badge-metrics'
import { resolveBadgeAcquisitionDescription } from '@/lib/badge-acquisition'
import { generateBadgeAcquisitionDescription, getZodiacFromRuleConfig, type SupportedBadgeRuleType } from '@/lib/badge-rules'
import { activeUserBadgeWhere, calculateBadgeExpiresAt, currentUserBadgeWhere, isUserBadgeActive, remainingBadgeDays } from '@/lib/badge-validity'
import { canGrantBadgeGifMotion } from '@/lib/badge-gif-visibility'
import { getVerifiedPublicBadgeMotion } from '@/lib/badge-gif-public-display'
import { INCIDENT_INVALID_ZODIAC_PERIOD_GRANT, isBadgeRevokeReason, type BadgeRevokeReason } from '@/lib/badge-revocation'
import { resolveZodiacBadgeGrantEligibility, type ZodiacGrantHistoryRecord } from '@/lib/birthday-zodiac-grant'
import { completeTask } from '@/lib/growth-tasks/service'
import { getShanghaiDateKey } from '@/lib/checkin'
import { resolveBadgeVisibility } from '@/lib/badge-visibility'
import { getMuseumSeriesProgress } from '@/lib/badge-museum'
import { getCollectionSeriesProgress } from '@/lib/badge-series-progress'

const BADGE_SELECT = {
  id: true,
  code: true,
  slug: true,
  name: true,
  description: true,
  acquisitionDescription: true,
  acquisitionDescriptionCustomized: true,
  iconUrl: true,
  visibility: true,
  rarity: true,
  grantType: true,
  validityType: true,
  validityDays: true,
  isWearable: true,
  isEnabled: true,
  isActive: true,
  effectType: true,
  nicknameEffect: true,
  nicknameColor: true,
  nicknameGradientStart: true,
  nicknameGradientEnd: true,
  sortOrder: true,
  seriesId: true,
  tierGroupCode: true,
  tierLevel: true,
  availableFrom: true,
  availableUntil: true,
  announceOnGrant: true,
  countsTowardSeriesCompletion: true,
  Series: { select: { id: true, code: true, name: true, description: true, sortOrder: true, isEnabled: true } },
} as const

// High-frequency nickname/post/comment surfaces only need the equipped badge
// presentation fields. Keep unrelated series/tier metadata out of these
// bounded batch lookups; validity and dynamic acquisition are still required
// to decide whether the equipped badge can be shown.
const EQUIPPED_BADGE_SELECT = {
  id: true,
  code: true,
  name: true,
  iconUrl: true,
  effectType: true,
  nicknameEffect: true,
  nicknameColor: true,
  nicknameGradientStart: true,
  nicknameGradientEnd: true,
  rarity: true,
  visibility: true,
  description: true,
  acquisitionDescription: true,
  acquisitionDescriptionCustomized: true,
  isWearable: true,
  isEnabled: true,
  isActive: true,
  validityType: true,
  validityDays: true,
  BadgeRule: { select: { ruleType: true, threshold: true, configJson: true } },
  PharmacyPrize: {
    where: { type: 'BADGE', enabled: true, Campaign: { status: { not: 'ENDED' } } },
    select: { id: true },
    take: 1,
  },
} as const

type DbBadge = Prisma.BadgeGetPayload<{ select: typeof BADGE_SELECT }>
const BADGE_COLLECTION_SELECT = {
  ...BADGE_SELECT,
  BadgeRule: { select: { id: true, ruleType: true, operator: true, threshold: true, secondaryThreshold: true, configJson: true, isEnabled: true, sustainedQualification: true, inactiveAfterDays: true, revokeAfterDays: true } },
  PharmacyPrize: {
    where: { type: 'BADGE', enabled: true, Campaign: { status: { not: 'ENDED' } } },
    select: { id: true },
    take: 1,
  },
} as const
type DbCollectionBadge = Prisma.BadgeGetPayload<{ select: typeof BADGE_COLLECTION_SELECT }>
const USER_BADGE_SELECT = {
  id: true,
  isHidden: true,
  obtainedAt: true,
  awardedAt: true,
  grantedAt: true,
  expiresAt: true,
  expiredAt: true,
  revokedAt: true,
  revokeReason: true,
  status: true,
  lastQualifiedAt: true,
  sourceType: true,
  sourceId: true,
  grantReason: true,
  Badge: { select: BADGE_COLLECTION_SELECT },
} as const
type DbUserBadge = Prisma.UserBadgeGetPayload<{ select: typeof USER_BADGE_SELECT }>
const BADGE_SERIAL_DISPLAY_SELECT = { enabled: true, kind: true, total: true, digits: true } as const
const BADGE_SERIAL_BADGE_SELECT = { ...BADGE_COLLECTION_SELECT, serialEdition: { select: BADGE_SERIAL_DISPLAY_SELECT } } as const
const BADGE_SERIAL_OWNERSHIP_SELECT = { ...USER_BADGE_SELECT, serialSlot: { select: { serial: true, firstObtainedAt: true } } } as const
const BADGE_PROFILE_SERIAL_SELECT = { ...BADGE_SERIAL_OWNERSHIP_SELECT, Badge: { select: BADGE_SERIAL_BADGE_SELECT } } as const
function badgeSerialView(edition: Pick<BadgeSerialEdition, 'enabled'|'kind'|'total'|'digits'> | null, serial?: number, owned = false) {
  if (!edition?.enabled || owned && serial === undefined) return undefined
  const total = edition.kind === 'LIMITED' ? edition.total : null
  if (edition.kind === 'LIMITED' && total === null) return undefined
  return {
    kind: edition.kind, total,
    text: serial === undefined
      ? total === null ? '尚未收藏' : '尚未收藏 · 限量 ' + total + ' 枚'
      : formatBadgeCollectionNumber(serial, edition.digits, total),
  }
}

const USER_EQUIPPED_BADGE_SELECT = {
  id: true,
  userId: true,
  badgeId: true,
  position: true,
  equippedAt: true,
  Badge: { select: EQUIPPED_BADGE_SELECT },
} as const
type DbUserEquippedBadge = Prisma.UserEquippedBadgeGetPayload<{ select: typeof USER_EQUIPPED_BADGE_SELECT }>
type DbEquippedOwnership = {
  userId: string
  badgeId: string
  obtainedAt: Date
  expiresAt: Date | null
  status: string
  isHidden: boolean
}

export type BadgeGrantAvailabilityMode = 'CURRENT' | 'HISTORICAL_WINDOW' | 'ADMIN_MANUAL'

export type GrantBadgeInput = {
  userId: string
  badgeId: string
  sourceType?: string | null
  sourceId?: string | null
  grantReason?: string | null
  actorId?: string | null
  /** Only the permissioned manual grant route can specify a collection number. */
  specifiedSerial?: number
  obtainedAt?: Date
  /**
   * The default mode is the live eligibility path. Historical and admin
   * grants must opt in explicitly so a normal event evaluator can never
   * accidentally award an ended or upcoming badge.
   */
  availabilityMode?: BadgeGrantAvailabilityMode
  historicalWindow?: { from: Date; until: Date }
  /** Stable event/period/operation identity. It is namespaced by user+badge in the service. */
  grantKey?: string | null
  /** Optional acquisition-cycle identity for rules that must preserve revoked source history. */
  acquisitionCycleKey?: string | null
  /** Shanghai timestamp of the first fully qualified day for a sustained rule. */
  initialQualificationAt?: Date | null
  /** Used by a batch evaluator so Phase 3 effects can be emitted once. */
  deferPhase3Effects?: boolean
  /** Internal guard used while a chained BADGE_OWNERSHIP evaluation is running. */
  deferOwnershipRecheck?: boolean
  /** Require an explicit Salon manual-dispatch opt-in on the Badge row. */
  requireSalonAssignable?: boolean
  /** Reject a grant when the user already has current ownership. */
  rejectIfAlreadyOwned?: boolean
}

export type BadgeOperationResult = {
  created: boolean
  alreadyOwned?: boolean
  skipped?: boolean
  skipReason?: string
  /** True when this call added a new durable earning source to an existing aggregate. */
  sourceAttached?: boolean
  recordId: string
  userId: string
  badgeId: string
  badgeName: string
  /** Collection rewards created in the same ownership transaction. */
  derivedGrants?: Array<{ badgeId: string; recordId: string }>
}

async function recordFirstNonInitialBadge(
  tx: Prisma.TransactionClient,
  input: GrantBadgeInput,
  result: BadgeOperationResult,
) {
  const sourceType = input.sourceType?.trim().toUpperCase() || null
  // Legacy/imported ownership has no new user action. Any explicit durable
  // source produced by the existing badge system is a real non-initial grant.
  if (!sourceType || sourceType === 'LEGACY' || (!result.created && !result.sourceAttached)) return
  await completeTask(tx, {
    userId: result.userId,
    taskCode: 'FIRST_BADGE',
    periodKey: 'ALL',
    sourceEventId: result.recordId,
  })
}

export class BadgeServiceError extends Error {
  code: 'USER_NOT_FOUND' | 'BADGE_NOT_FOUND' | 'BADGE_NOT_SALON_ASSIGNABLE' | 'BADGE_ALREADY_OWNED' | 'BADGE_DISABLED' | 'BADGE_NOT_WEARABLE' | 'BADGE_NOT_AVAILABLE' | 'NOT_OWNED' | 'NOT_FOUND' | 'HAS_OWNERS' | 'INVALID_EQUIPPED_ORDER'

  constructor(code: BadgeServiceError['code'], message: string) {
    super(message)
    this.name = 'BadgeServiceError'
    this.code = code
  }
}

type BadgeAdminActionInput = {
  actorId: string
  action: string
  badgeId?: string
  targetUserId?: string
  detail?: Record<string, unknown>
}

/** Keep every administrative badge mutation auditable in the same transaction as the mutation. */
export async function writeBadgeAdminAction(tx: Prisma.TransactionClient, input: BadgeAdminActionInput) {
  await tx.adminActionLog.create({
    data: {
      adminId: input.actorId,
      action: input.action,
      targetUserId: input.targetUserId || input.actorId,
      detail: { ...(input.badgeId ? { badgeId: input.badgeId } : {}), ...(input.detail || {}) } as Prisma.InputJsonValue,
    },
  })
}

/** Serialize badge ownership/equipment mutations with admin state changes. */
export async function lockBadgeForMutation(tx: Prisma.TransactionClient, badgeId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`Badge\` WHERE id = ${badgeId} FOR UPDATE`
  if (!rows.length) throw new BadgeServiceError('BADGE_NOT_FOUND', '勋章不存在')
}

function resolvedAcquisitionForBadge(badge: DbBadge | DbCollectionBadge | Prisma.BadgeGetPayload<{ select: typeof EQUIPPED_BADGE_SELECT }>) {
  const rule = 'BadgeRule' in badge ? badge.BadgeRule : null
  const generatedDescription = rule
    ? generateBadgeAcquisitionDescription(rule.ruleType as SupportedBadgeRuleType, rule.threshold, rule.configJson)
    : null
  const usesCanonicalAspirinDescription = rule?.ruleType === 'CLINIC_CONSULTATION_STREAK' && !badge.acquisitionDescriptionCustomized
  return resolveBadgeAcquisitionDescription({
    storedDescription: usesCanonicalAspirinDescription ? null : badge.acquisitionDescription,
    generatedDescription,
    hasAngelGiftPrize: 'PharmacyPrize' in badge && badge.PharmacyPrize.length > 0,
  })
}

function publicBadge(badge: DbBadge | DbCollectionBadge): Omit<BadgeView, 'status' | 'obtainedAt' | 'isEquipped'> {
  return {
    id: badge.id,
    code: badge.code,
    name: badge.name,
    imageUrl: toPublicMediaUrl(badge.iconUrl),
    description: badge.description,
    acquisitionDescription: resolvedAcquisitionForBadge(badge),
    visibility: badge.visibility,
    rarity: badge.rarity,
    grantType: badge.grantType,
    validityType: badge.validityType,
    validityDays: badge.validityDays,
    isWearable: badge.isWearable,
    isEnabled: badge.isEnabled && badge.isActive,
    effectType: badge.effectType,
    nicknameEffect: badge.nicknameEffect,
    nicknameColor: badge.nicknameColor,
    nicknameGradientStart: badge.nicknameGradientStart,
    nicknameGradientEnd: badge.nicknameGradientEnd,
    sortOrder: badge.sortOrder,
    series: badge.Series ? {
      id: badge.Series.id,
      code: badge.Series.code,
      name: badge.Series.name,
      description: badge.Series.description,
      sortOrder: badge.Series.sortOrder,
      isEnabled: badge.Series.isEnabled,
    } : null,
    tierGroupCode: badge.tierGroupCode,
    tierLevel: badge.tierLevel,
    availabilityStatus: getBadgeAvailability(badge),
    availableFrom: badge.availableFrom?.toISOString() || null,
    availableUntil: badge.availableUntil?.toISOString() || null,
  }
}

function equippedBadgeView(row: DbUserEquippedBadge, ownership: DbEquippedOwnership): EquippedBadgeView {
  return {
    id: row.Badge.id,
    position: row.position,
    code: row.Badge.code,
    name: row.Badge.name,
    imageUrl: toPublicMediaUrl(row.Badge.iconUrl),
    effectType: row.Badge.effectType,
    nicknameEffect: row.Badge.nicknameEffect,
    nicknameColor: row.Badge.nicknameColor,
    nicknameGradientStart: row.Badge.nicknameGradientStart,
    nicknameGradientEnd: row.Badge.nicknameGradientEnd,
    rarity: row.Badge.rarity,
    obtainedAt: ownership.obtainedAt.toISOString(),
    expiresAt: ownership.expiresAt?.toISOString() || null,
    validityType: row.Badge.validityType,
    validityDays: row.Badge.validityDays,
    description: row.Badge.description,
    acquisitionDescription: resolvedAcquisitionForBadge(row.Badge),
    isWearable: row.Badge.isWearable,
    isEnabled: row.Badge.isEnabled && row.Badge.isActive,
  }
}

function obtainedBadgeView(record: DbUserBadge & { serialSlot?: { serial: number; firstObtainedAt?: Date | null } | null; Badge: DbCollectionBadge & { serialEdition?: Pick<BadgeSerialEdition, 'enabled'|'kind'|'total'|'digits'> | null } }, isEquipped: boolean, ownershipStats?: BadgeOwnershipStats | null, isHighestTier = false, position?: number): BadgeView {
  const badge = publicBadge(record.Badge)
  const isGrayed = record.status === 'GRAYED'
  // Keep the public source wording stable: 于「天使的礼物」执药获得.
  return {
    ...badge,
    acquisitionDescription: resolveBadgeAcquisitionDescription({
      storedDescription: badge.acquisitionDescription,
      hasAngelGiftPrize: 'PharmacyPrize' in record.Badge && record.Badge.PharmacyPrize.length > 0,
      obtainedFromAngelGift: record.sourceType === 'ANGEL_GIFT',
      obtainedFromAngelGiftCollection: record.sourceType === 'ANGEL_GIFT_COLLECTION',
    }),
    status: 'OBTAINED',
    obtainedAt: (record.serialSlot?.firstObtainedAt ?? record.obtainedAt).toISOString(),
    expiresAt: record.expiresAt?.toISOString() || null,
    validityType: record.Badge.validityType,
    validityDays: record.Badge.validityDays,
    remainingDays: remainingBadgeDays(record.expiresAt),
    isEquipped: isGrayed ? false : isEquipped,
    ownershipStatus: isGrayed ? 'GRAYED' : 'ACTIVE',
    isGrayed,
    isWearable: isGrayed ? false : badge.isWearable,
    ...(isEquipped && typeof position === 'number' ? { position } : {}),
    isHighestTier,
    ownershipStats: ownershipStats || null,
    ...(record.Badge.serialEdition?.enabled ? { serialEdition: badgeSerialView(record.Badge.serialEdition, record.serialSlot?.serial, true) } : {}),
  }
}

function badgeHistoryView(record: DbUserBadge): BadgeHistoryView {
  const runtimeExpired = record.status === 'ACTIVE' && !isUserBadgeActive(record)
  const status = runtimeExpired ? 'EXPIRED' : record.status
  return {
    recordId: record.id,
    badge: publicBadge(record.Badge),
    awardedAt: record.awardedAt.toISOString(),
    obtainedAt: record.obtainedAt.toISOString(),
    expiresAt: record.expiresAt?.toISOString() || null,
    expiredAt: record.expiredAt?.toISOString() || (runtimeExpired ? record.expiresAt?.toISOString() || null : null),
    revokedAt: record.revokedAt?.toISOString() || null,
    revokeReason: record.revokeReason,
    status,
    sourceType: record.sourceType,
    grantReason: record.grantReason,
  }
}

function hiddenBadgeView(badge: DbBadge): BadgeView {
  return {
    id: badge.id,
    name: '???',
    imageUrl: null,
    description: null,
    acquisitionDescription: null,
    visibility: 'HIDDEN',
    rarity: 'COMMON',
    grantType: 'MANUAL',
    isWearable: false,
    isEnabled: badge.isEnabled && badge.isActive,
    effectType: 'NONE',
    nicknameEffect: 'NONE',
    nicknameColor: null,
    nicknameGradientStart: null,
    nicknameGradientEnd: null,
    sortOrder: badge.sortOrder,
    status: 'HIDDEN',
    obtainedAt: null,
    isEquipped: false,
    availabilityStatus: undefined,
    progress: null,
    ownershipStats: null,
  }
}

function hiddenBadgePlaceholder(badge: DbBadge): BadgeView[] {
  if (badge.visibility === 'HIDDEN') return [hiddenBadgeView(badge)]
  return []
}

function sortBadgeViews(items: BadgeView[], equippedPositions: ReadonlyMap<string, number>) {
  return items.sort((left, right) => {
    const leftPosition = equippedPositions.get(left.id)
    const rightPosition = equippedPositions.get(right.id)
    if (leftPosition !== undefined || rightPosition !== undefined) {
      if (leftPosition === undefined) return 1
      if (rightPosition === undefined) return -1
      if (leftPosition !== rightPosition) return leftPosition - rightPosition
    }
    const rank = (item: BadgeView) => item.status === 'OBTAINED' ? 0 : item.progress ? 1 : item.status === 'HIDDEN' ? 3 : 2
    if (rank(left) !== rank(right)) return rank(left) - rank(right)
    if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder
    const leftTime = left.obtainedAt ? new Date(left.obtainedAt).getTime() : 0
    const rightTime = right.obtainedAt ? new Date(right.obtainedAt).getTime() : 0
    return rightTime - leftTime || left.name.localeCompare(right.name, 'zh-CN')
  })
}

function seriesView(series: NonNullable<DbCollectionBadge['Series']>) {
  return {
    id: series.id,
    code: series.code,
    name: series.name,
    description: series.description,
    sortOrder: series.sortOrder,
    isEnabled: series.isEnabled,
  }
}

async function buildShowcaseViews(
  userId: string,
  isSelf: boolean,
  recordByBadgeId: ReadonlyMap<string, DbUserBadge>,
): Promise<BadgeShowcaseItemView[]> {
  const rows = await prisma.userBadgeShowcase.findMany({
    where: {
      userId,
      Badge: {
        isEnabled: true,
        isActive: true,
        ...(isSelf ? {} : { visibility: { not: 'SECRET' as const } }),
      },
    },
    orderBy: [{ slot: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: { slot: true, badgeId: true },
  })
  return rows.flatMap((row) => {
    const record = recordByBadgeId.get(row.badgeId)
    if (!record) return []
    return [{ slot: row.slot, badge: obtainedBadgeView(record, false) }]
  })
}

async function buildSeriesCompletionViews(
  badges: readonly DbCollectionBadge[],
  ownedIds: ReadonlySet<string>,
  itemByBadgeId: ReadonlyMap<string, BadgeView>,
) {
  const seriesIds = [...new Set(badges.map((badge) => badge.seriesId).filter((id): id is string => Boolean(id)))]
  if (!seriesIds.length) return []
  const seriesRows = await prisma.badgeSeries.findMany({
    where: { id: { in: seriesIds } },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    select: {
      id: true,
      code: true,
      name: true,
      description: true,
      sortOrder: true,
      isEnabled: true,
      CompletionRewardBadge: { select: BADGE_COLLECTION_SELECT },
    },
  })
  return seriesRows.flatMap((series) => {
    const progress = getCollectionSeriesProgress(badges, series.id, ownedIds, series.CompletionRewardBadge?.id)
    if (!progress) return []
    const rewardBadge = series.CompletionRewardBadge
    let reward: BadgeView | null = null
    if (rewardBadge) {
      const ownedReward = itemByBadgeId.get(rewardBadge.id)
      if (ownedReward) reward = ownedReward
      else if (rewardBadge.visibility === 'PUBLIC') reward = { ...publicBadge(rewardBadge), status: 'NOT_OBTAINED', obtainedAt: null, isEquipped: false, progress: null }
      else if (rewardBadge.visibility === 'HIDDEN') reward = hiddenBadgeView(rewardBadge)
    }
    return [{ series: seriesView({ ...series, id: series.id }), ...progress, reward }]
  })
}

function getHighestOwnedTierByGroup(badges: readonly DbCollectionBadge[], ownedIds: ReadonlySet<string>) {
  const highest = new Map<string, number>()
  for (const badge of badges) {
    if (!ownedIds.has(badge.id) || !badge.tierGroupCode || !badge.tierLevel) continue
    const current = highest.get(badge.tierGroupCode) || 0
    if (badge.tierLevel > current) highest.set(badge.tierGroupCode, badge.tierLevel)
  }
  return highest
}

async function addProgressToUnownedBadges(userId: string, badges: readonly DbCollectionBadge[], items: BadgeView[]) {
  const candidates = badges.filter((badge) => canExposeLiveBadgeProgress(badge))
  if (!candidates.length) return
  const metrics = new Map<string, number>()
  const itemByBadgeId = new Map(items.map((item) => [item.id, item]))
  for (const badge of candidates) {
    const rule = badge.BadgeRule
    if (!rule) continue
    const type = rule.ruleType as Parameters<typeof getUserBadgeMetric>[1]
    const item = itemByBadgeId.get(badge.id)
    if (type === 'CLINIC_CONSULTATION_STREAK') {
      if (item?.status === 'NOT_OBTAINED') item.progress = await getUserBadgeRuleProgress(userId, { ...rule, badgeId: badge.id })
      continue
    }
    const metricKey = type === 'PRESCRIPTION_AMOUNT_DRAW_COUNT' ? prescriptionAmountMetricKey(rule.configJson) : type
    if (!metrics.has(metricKey)) metrics.set(metricKey, await getUserBadgeMetric(userId, type, rule.configJson))
    if (item?.status === 'NOT_OBTAINED') item.progress = calculateBadgeRuleProgress(metrics.get(metricKey) || 0, rule)
  }
}


function badgeEquipmentSummaryFromCollection(records: DbUserBadge[], equipped: number, now: Date) {
  const obtained = new Set(records.map((record) => record.Badge.id)).size
  const eligible = new Set(records.filter((record) => isUserBadgeActive(record, now) &&
    record.Badge.isEnabled && record.Badge.isActive && record.Badge.isWearable).map((record) => record.Badge.id)).size
  return { obtained, equipped, unequipped: Math.max(0, obtained - equipped), eligibleUnequipped: Math.max(0, eligible - equipped) }
}

const BADGE_HISTORY_PAGE_SIZE = 24

export function parseBadgeHistoryCursor(value: string | null) {
  if (!value) return value === null ? null : undefined
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)~([a-zA-Z0-9_-]{1,64})$/.exec(value)
  if (!match) return undefined
  const obtainedAt = new Date(match[1])
  return Number.isFinite(obtainedAt.getTime()) && obtainedAt.toISOString() === match[1]
    ? { obtainedAt, id: match[2] }
    : undefined
}

/** An authorized, target-scoped page. The caller enforces showBadgeHistory. */
export async function getBadgeAcquisitionPage(userId: string, viewerId: string | null | undefined, cursor: NonNullable<ReturnType<typeof parseBadgeHistoryCursor>> | null) {
  const isSelf = userId === viewerId
  const records = await prisma.userBadge.findMany({
    where: {
      userId,
      ...(isSelf ? {} : { isHidden: false, Badge: { visibility: 'PUBLIC' }, AND: [currentUserBadgeWhere()] }),
      ...(cursor ? { OR: [{ obtainedAt: { lt: cursor.obtainedAt } }, { obtainedAt: cursor.obtainedAt, id: { lt: cursor.id } }] } : {}),
    },
    orderBy: [{ obtainedAt: 'desc' }, { id: 'desc' }],
    take: BADGE_HISTORY_PAGE_SIZE + 1,
    select: BADGE_PROFILE_SERIAL_SELECT,
  })
  const page = records.slice(0, BADGE_HISTORY_PAGE_SIZE)
  const visible = page.filter((record) => {
    const decision = resolveBadgeVisibility({ viewerId, ownerId: userId, badge: record.Badge, userBadge: record, context: 'PROFILE' })
    return decision.canSeeMetadata && decision.canSeeOwnership && decision.canSeeAcquisition
  })
  const current = new Set(visible.filter((record) => isUserBadgeActive(record)).map((record) => record.Badge.id))
  const equipped = isSelf && current.size ? await prisma.userEquippedBadge.findMany({
    where: { userId, badgeId: { in: [...current] } },
    select: { badgeId: true },
  }) : []
  const equippedIds = new Set(equipped.map((row) => row.badgeId))
  const end = page[page.length - 1]
  return {
    items: visible.map((record) => {
      const canEquip = isUserBadgeActive(record)
      const badge = obtainedBadgeView(record, canEquip && equippedIds.has(record.Badge.id))
      return { recordId: record.id, badge: { ...badge, isWearable: canEquip && badge.isWearable }, status: record.status === 'ACTIVE' && !canEquip ? 'EXPIRED' : record.status }
    }),
    nextCursor: records.length > BADGE_HISTORY_PAGE_SIZE && end ? end.obtainedAt.toISOString() + '~' + end.id : null,
  }
}
export async function getBadgeCollection(userId: string, viewerId?: string | null): Promise<BadgeCollectionView | null> {
  const target = await prisma.user.findFirst({
    where: { id: userId, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    select: {
      id: true,
      uid: true,
    },
  })
  if (!target) return null

  const isSelf = viewerId === userId
  const now = new Date()
  const [equippedBadges, records, historyRecords, rawAllBadges] = await Promise.all([
    getEquippedBadgesForUser(userId, isSelf ? userId : viewerId),
    prisma.userBadge.findMany({
      where: { userId, ...currentUserBadgeWhere(now), ...(isSelf ? {} : { isHidden: false }) },
      orderBy: [{ awardedAt: 'desc' }, { grantedAt: 'desc' }, { id: 'desc' }],
      select: BADGE_PROFILE_SERIAL_SELECT,
    }),
    isSelf
      ? prisma.userBadge.findMany({ where: { userId, ...currentUserBadgeWhere(now) }, orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }], select: BADGE_PROFILE_SERIAL_SELECT })
      : Promise.resolve([] as Prisma.UserBadgeGetPayload<{ select: typeof BADGE_PROFILE_SERIAL_SELECT }>[]),
    isSelf
      ? prisma.badge.findMany({
          // Previously owned badges are only retained in the owner's catalog
          // while an active ownership row still exists. A revoked/expired
          // hidden or secret badge must not reappear as a user-facing catalog
          // placeholder after it has left current ownership.
          where: { OR: [{ isEnabled: true, isActive: true }, { UserBadge: { some: { userId, ...currentUserBadgeWhere(now) } } }] },
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          select: BADGE_SERIAL_BADGE_SELECT,
        })
      : Promise.resolve([] as Prisma.BadgeGetPayload<{ select: typeof BADGE_SERIAL_BADGE_SELECT }>[]),
  ])

  const allBadges = rawAllBadges
  const visibleRecords = records.filter((record) => {
    const decision = resolveBadgeVisibility({
      viewerId: isSelf ? userId : viewerId,
      ownerId: userId,
      badge: record.Badge,
      userBadge: record,
      context: 'PROFILE',
    })
    return decision.canSeeOwnership && decision.canSeeMetadata
  })
  const relationVisibleRecords = visibleRecords
  const visibleRecordIds = new Set(relationVisibleRecords.map((record) => record.Badge.id))
  const visibleEquippedBadges = equippedBadges.filter((badge) => visibleRecordIds.has(badge.id))
  const equippedBadgeId = visibleEquippedBadges[0]?.id || null
  const equippedPositions = new Map(visibleEquippedBadges.map((badge, index) => [badge.id, badge.position ?? index]))
  const recordByBadgeId = new Map(visibleRecords.map((record) => [record.Badge.id, record]))

  if (!isSelf) {
    const stats = await getBadgeOwnershipStats(relationVisibleRecords.filter((record) => record.Badge.visibility === 'PUBLIC').map((record) => record.Badge.id))
    const highest = getHighestOwnedTierByGroup(relationVisibleRecords.map((record) => record.Badge), new Set(relationVisibleRecords.map((record) => record.Badge.id)))
    const recordByVisibleBadgeId = new Map(relationVisibleRecords.map((record) => [record.Badge.id, record]))
    const showcase = await buildShowcaseViews(userId, false, recordByVisibleBadgeId)
    const recent = relationVisibleRecords.slice(0, 6).map((record) => obtainedBadgeView(record, equippedPositions.has(record.Badge.id), undefined, false, equippedPositions.get(record.Badge.id)))
    return {
      target: { id: target.id, uid: target.uid },
      isSelf: false,
      equippedBadges: visibleEquippedBadges,
      equippedBadgeId,
      obtainedCount: relationVisibleRecords.length,
      visibleTotal: relationVisibleRecords.length,
      publicObtainedCount: relationVisibleRecords.filter((record) => record.Badge.visibility === 'PUBLIC').length,
      publicTotal: relationVisibleRecords.filter((record) => record.Badge.visibility === 'PUBLIC').length,
      hiddenObtainedCount: relationVisibleRecords.filter((record) => record.Badge.visibility === 'HIDDEN').length,
      items: sortBadgeViews(relationVisibleRecords.map((record) => obtainedBadgeView(record, equippedPositions.has(record.Badge.id), stats.get(record.Badge.id) || null, Boolean(record.Badge.tierGroupCode && record.Badge.tierLevel && highest.get(record.Badge.tierGroupCode) === record.Badge.tierLevel), equippedPositions.get(record.Badge.id))), equippedPositions),
      showcase,
      recent,
      seriesCompletions: [],
    }
  }

  const ownershipStats = await getBadgeOwnershipStats(allBadges.filter((badge) => badge.visibility === 'PUBLIC').map((badge) => badge.id))
  const ownedIds = new Set(records.map((record) => record.Badge.id))
  const highest = getHighestOwnedTierByGroup(allBadges, ownedIds)
  const items = allBadges.flatMap((badge) => {
    const record = recordByBadgeId.get(badge.id)
    if (record) return [obtainedBadgeView(record, equippedPositions.has(badge.id), ownershipStats.get(badge.id) || null, Boolean(badge.tierGroupCode && badge.tierLevel && highest.get(badge.tierGroupCode) === badge.tierLevel), equippedPositions.get(badge.id))]
    if (badge.visibility === 'SECRET') return []
    return [badge.visibility === 'HIDDEN'
      ? hiddenBadgeView(badge)
      : { ...publicBadge(badge), status: 'NOT_OBTAINED' as const, obtainedAt: null, isEquipped: false, progress: null, ownershipStats: ownershipStats.get(badge.id) || null, serialEdition: badgeSerialView(badge.serialEdition) }]
  })

  await addProgressToUnownedBadges(userId, allBadges, items)

  const publicBadges = allBadges.filter((badge) => badge.isEnabled && badge.isActive && badge.visibility === 'PUBLIC')
  const hiddenBadges = allBadges.filter((badge) => badge.isEnabled && badge.isActive && badge.visibility === 'HIDDEN')
  const publicObtainedCount = records.filter((record) => record.Badge.visibility === 'PUBLIC').length
  const hiddenObtainedCount = records.filter((record) => record.Badge.visibility === 'HIDDEN').length
  const itemByBadgeId = new Map(items.map((item) => [item.id, item]))
  const showcase = await buildShowcaseViews(userId, true, recordByBadgeId)
  const recent = records.slice(0, 6).flatMap((record) => itemByBadgeId.get(record.Badge.id) ? [itemByBadgeId.get(record.Badge.id)!] : [])
  const seriesCompletions = await buildSeriesCompletionViews(allBadges, ownedIds, itemByBadgeId)

  return {
    target: { id: target.id, uid: target.uid },
    isSelf: true,
    equippedBadges: equippedBadges,
    equippedBadgeId,
    equipmentSummary: badgeEquipmentSummaryFromCollection(records, equippedBadges.length, now),
    obtainedCount: records.length,
    visibleTotal: allBadges.filter((badge) => badge.isEnabled && badge.isActive && badge.visibility !== 'SECRET').length,
    publicObtainedCount,
    publicTotal: publicBadges.length,
    hiddenObtainedCount,
    hiddenTotal: hiddenBadges.length,
    completionPercentage: publicBadges.length ? Math.floor((publicObtainedCount / publicBadges.length) * 100) : 0,
    items: sortBadgeViews(items, equippedPositions),
    showcase,
    recent,
    history: historyRecords.map(badgeHistoryView),
    seriesCompletions,
  }
}

/**
 * Reload the detail DTO for the current user. The detail modal uses this
 * no-store path so a newly completed check-in is reflected without trusting a
 * stale museum/collection payload or calculating metrics in the browser.
 */
export async function getBadgeDetailForUser(userId: string, badgeId: string, viewerId = userId, isAdmin = false): Promise<BadgeView | null> {
  const exposeMotion = process.env.BADGE_GIF_DETAIL_ENABLED === '1'
  const [badge, record, equippedBadges] = await Promise.all([
    prisma.badge.findUnique({ where: { id: badgeId }, select: { ...BADGE_SERIAL_BADGE_SELECT,
      ...(exposeMotion ? { MotionAsset: { select: { id: true, state: true, displayKey: true, displayBytes: true, verifiedAt: true } } } : {}),
    } }),
    prisma.userBadge.findFirst({
      where: { userId, badgeId, ...currentUserBadgeWhere() },
      orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
      select: BADGE_SERIAL_OWNERSHIP_SELECT,
    }),
    getEquippedBadgesForUser(userId, viewerId),
  ])
  if (!badge) return null
  if (!record && (!badge.isEnabled || !badge.isActive)) return null
  const decision = resolveBadgeVisibility({
    viewerId,
    ownerId: userId,
    isAdmin,
    badge,
    userBadge: record,
    context: 'BADGE_DETAIL',
  })
  if (!decision.canSeeExistence) return null

  const ownershipStats = badge.visibility === 'PUBLIC'
    ? (await getBadgeOwnershipStats([badge.id])).get(badge.id) || null
    : null
  const equippedPosition = equippedBadges.find((equipped) => equipped.id === badge.id)?.position
  // A no-store detail refresh replaces the entire gallery DTO. Preserve only a fresh,
  // server-verified motion hint (never merge a stale client hint after revocation).
  const hasMotion = exposeMotion && viewerId === userId && Boolean(getVerifiedPublicBadgeMotion(badge))
    && canGrantBadgeGifMotion(viewerId, badge, record ?? null)
  if (record) {
    if (!decision.canSeeMetadata) return null
    const detail = obtainedBadgeView(record, equippedPosition !== undefined, ownershipStats, false, equippedPosition)
    if (hasMotion) detail.hasMotion = true
    detail.serialEdition = badgeSerialView(badge.serialEdition,record.serialSlot?.serial,true)
    detail.obtainedAt = (record.serialSlot?.firstObtainedAt ?? record.obtainedAt).toISOString()
    // Ownership does not make the live progress stale: sustained badges still
    // expose today's server-derived clinic progress in their detail view.
    if (canExposeLiveBadgeProgress(badge)) {
      detail.progress = await getUserBadgeRuleProgress(userId, { ...badge.BadgeRule!, badgeId: badge.id })
    }
    return detail
  }
  if (decision.renderMode === 'PLACEHOLDER') return hiddenBadgeView(badge)

  const detail: BadgeView = {
    ...publicBadge(badge),
    ...(hasMotion ? { hasMotion: true } : {}),
      serialEdition: badgeSerialView(badge.serialEdition),
    status: 'NOT_OBTAINED',
    obtainedAt: null,
    isEquipped: false,
    progress: null,
    ownershipStats,
  }
  if (canExposeLiveBadgeProgress(badge)) {
    detail.progress = await getUserBadgeRuleProgress(userId, { ...badge.BadgeRule!, badgeId: badge.id })
  }
  return detail
}

/**
 * Load the public exhibition hall in one bounded catalog query plus one bounded
 * ownership query. The response is already privacy-filtered; the client never
 * receives an unearned SECRET or an unearned HIDDEN badge's real metadata.
 */
export async function getBadgeExhibitionGallery(viewerId?: string | null): Promise<BadgeGalleryView> {
  const isAuthenticated = Boolean(viewerId)
  const exposeMotion = process.env.BADGE_GIF_DETAIL_ENABLED === '1'
  const [rawAllBadges, ownedRecords, equippedBadges] = await Promise.all([
    prisma.badge.findMany({
      where: viewerId
        ? { OR: [{ isEnabled: true, isActive: true }, { UserBadge: { some: { userId: viewerId, ...currentUserBadgeWhere() } } }] }
        : { isEnabled: true, isActive: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { ...BADGE_SERIAL_BADGE_SELECT, ...(exposeMotion ? { motionAssetId: true } : {}) },
    }),
    viewerId
      ? prisma.userBadge.findMany({
          where: { userId: viewerId, ...currentUserBadgeWhere() },
          orderBy: [{ awardedAt: 'desc' }, { grantedAt: 'desc' }, { id: 'desc' }],
          select: BADGE_SERIAL_OWNERSHIP_SELECT,
        })
      : Promise.resolve([] as Array<Prisma.UserBadgeGetPayload<{select:typeof BADGE_SERIAL_OWNERSHIP_SELECT}>>),
    viewerId ? getEquippedBadgesForUser(viewerId, viewerId) : Promise.resolve([] as EquippedBadgeView[]),
  ])

  const allBadges = rawAllBadges
  const ownedIds = new Set(ownedRecords.map((record) => record.Badge.id))
  const recordByBadgeId = new Map(ownedRecords.map((record) => [record.Badge.id, record]))
  const equippedIds = new Set(equippedBadges.filter((badge) => ownedIds.has(badge.id)).map((badge) => badge.id))
  const equippedPositions = new Map(equippedBadges.filter((badge) => ownedIds.has(badge.id)).map((badge, index) => [badge.id, badge.position ?? index]))
  const publicIds = allBadges
    .filter((badge) => badge.isEnabled && badge.isActive && badge.visibility === 'PUBLIC')
    .map((badge) => badge.id)
  const ownershipStats = await getBadgeOwnershipStats(publicIds)
  const highest = getHighestOwnedTierByGroup(allBadges, ownedIds)
  const visibleBadges = allBadges.filter((badge) => resolveBadgeVisibility({
    viewerId,
    ownerId: viewerId,
    badge,
    userBadge: recordByBadgeId.get(badge.id),
    context: 'GALLERY',
  }).canSeeExistence)
  const items = visibleBadges.flatMap((badge) => {
    const owned = recordByBadgeId.get(badge.id)
    const motion = exposeMotion && Boolean(badge.motionAssetId)
      && canGrantBadgeGifMotion(viewerId, badge, owned ?? null) ? { hasMotion: true } : {}
    const decision = resolveBadgeVisibility({
      viewerId,
      ownerId: viewerId,
      badge,
      userBadge: owned,
      context: 'GALLERY',
    })
    if (!decision.canSeeExistence || !decision.canSeeMetadata && decision.renderMode === 'HIDDEN') return []
    if (owned) {
      if (!decision.canSeeMetadata) return []
      return [{...obtainedBadgeView(
        owned,
        equippedIds.has(badge.id),
        ownershipStats.get(badge.id) || null,
        Boolean(badge.tierGroupCode && badge.tierLevel && highest.get(badge.tierGroupCode) === badge.tierLevel),
        equippedPositions.get(badge.id),
      ), ...motion, obtainedAt:(owned.serialSlot?.firstObtainedAt ?? owned.obtainedAt).toISOString(), serialEdition: badgeSerialView(badge.serialEdition, owned.serialSlot?.serial,true)}]
    }
    if (decision.renderMode === 'PLACEHOLDER') return hiddenBadgePlaceholder(badge)
    if (!decision.canSeeMetadata) return []
    return [{
      ...publicBadge(badge),
      ...motion,
      serialEdition: badgeSerialView(badge.serialEdition),
      status: 'NOT_OBTAINED' as const,
      obtainedAt: null,
      isEquipped: false,
      progress: null,
      ownershipStats: ownershipStats.get(badge.id) || null,
    }]
  })

  if (viewerId) await addProgressToUnownedBadges(viewerId, allBadges, items)

  // Hidden unearned badges are intentionally excluded from these named
  // sections, so a series name cannot be used to infer a hidden condition.
  const seriesIds = [...new Set(visibleBadges
    .filter((badge) => badge.visibility !== 'HIDDEN' || ownedIds.has(badge.id))
    .map((badge) => badge.seriesId)
    .filter((id): id is string => Boolean(id)))]
  const seriesRows = seriesIds.length
    ? await prisma.badgeSeries.findMany({
        where: { id: { in: seriesIds } },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          sortOrder: true,
          isEnabled: true,
          CompletionRewardBadge: { select: BADGE_COLLECTION_SELECT },
        },
      })
    : []
  const itemByBadgeId = new Map(items.map((item) => [item.id, item]))
  const series = seriesRows.flatMap((row) => {
    const progress = getMuseumSeriesProgress(allBadges, row.id, ownedIds, row.CompletionRewardBadge?.id)
    if (!progress) return []
    const rewardBadge = row.CompletionRewardBadge
    let reward: BadgeView | null = null
    if (rewardBadge) {
      const existing = itemByBadgeId.get(rewardBadge.id)
      if (existing) reward = existing
      else if (rewardBadge.visibility === 'PUBLIC') reward = {
        ...publicBadge(rewardBadge),
        status: 'NOT_OBTAINED',
        obtainedAt: null,
        isEquipped: false,
        progress: null,
        ownershipStats: ownershipStats.get(rewardBadge.id) || null,
      }
      else if (rewardBadge.visibility === 'HIDDEN') reward = hiddenBadgeView(rewardBadge)
    }
    return [{
      series: seriesView(row),
      ...progress,
      reward,
    }]
  })

  const collectibleTotal = allBadges.filter((badge) => badge.isEnabled && badge.isActive && badge.visibility === 'PUBLIC').length
  const collectibleObtainedCount = allBadges.filter((badge) => badge.isEnabled && badge.isActive && badge.visibility === 'PUBLIC' && ownedIds.has(badge.id)).length
  return {
    isAuthenticated,
    items,
    total: items.length,
    obtainedCount: items.filter((item) => item.status === 'OBTAINED').length,
    collectibleTotal,
    collectibleObtainedCount,
    completionPercentage: collectibleTotal ? Math.floor((collectibleObtainedCount / collectibleTotal) * 100) : 0,
    series,
  }
}

/** Lightweight profile payload: it never loads the full catalog or computes live progress. */
export async function getBadgeProfileSummary(userId: string, viewerId?: string | null): Promise<BadgeCollectionView | null> {
  const target = await prisma.user.findFirst({
    where: { id: userId, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    select: { id: true, uid: true },
  })
  if (!target) return null
  const isSelf = viewerId === userId
  const now = new Date()
  const visibleBadgeFilter = {}
  const [ownedCount, publicObtainedCount, hiddenObtainedCount, publicTotal, hiddenTotal, records, showcaseRows, equippedBadges] = await Promise.all([
    prisma.userBadge.count({ where: { userId, ...currentUserBadgeWhere(now) } }),
    prisma.userBadge.count({ where: { userId, ...currentUserBadgeWhere(now), ...(isSelf ? {} : { isHidden: false }), Badge: { visibility: 'PUBLIC', ...visibleBadgeFilter } } }),
    prisma.userBadge.count({ where: { userId, ...currentUserBadgeWhere(now), ...(isSelf ? {} : { isHidden: false }), Badge: { visibility: 'HIDDEN', ...visibleBadgeFilter } } }),
    prisma.badge.count({ where: { isEnabled: true, isActive: true, visibility: 'PUBLIC', ...visibleBadgeFilter } }),
    prisma.badge.count({ where: { isEnabled: true, isActive: true, visibility: 'HIDDEN', ...visibleBadgeFilter } }),
    prisma.userBadge.findMany({
      where: { userId, ...currentUserBadgeWhere(now), ...(isSelf ? {} : { isHidden: false }) },
      orderBy: [{ awardedAt: 'desc' }, { grantedAt: 'desc' }, { id: 'desc' }],
      take: 6,
      select: USER_BADGE_SELECT,
    }),
    prisma.userBadgeShowcase.findMany({
      where: {
        userId,
        Badge: { isEnabled: true, isActive: true, ...visibleBadgeFilter, ...(isSelf ? {} : { visibility: { not: 'SECRET' as const } }) },
      },
      orderBy: [{ slot: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: { slot: true, badgeId: true, Badge: { select: BADGE_COLLECTION_SELECT } },
    }),
    getEquippedBadgesForUser(userId, isSelf ? userId : viewerId),
  ])
  const visibleRecords = records.filter((record) => {
    const decision = resolveBadgeVisibility({
      viewerId,
      ownerId: userId,
      badge: record.Badge,
      userBadge: record,
      context: 'PROFILE',
    })
    return decision.canSeeOwnership && decision.canSeeMetadata
  })
  const equippedOwnershipRows = equippedBadges.length
    ? await prisma.userBadge.findMany({
        where: { userId, badgeId: { in: equippedBadges.map((badge) => badge.id) }, ...activeUserBadgeWhere(now) },
        select: { badgeId: true, isHidden: true, Badge: { select: { visibility: true } } },
      })
    : []
  const equippedOwnershipByBadgeId = new Map(equippedOwnershipRows.map((row) => [row.badgeId, row]))
  const visibleEquippedBadges = equippedBadges.filter((badge) => {
    const ownership = equippedOwnershipByBadgeId.get(badge.id)
    return Boolean(ownership && (isSelf || (!ownership.isHidden && ownership.Badge.visibility !== 'SECRET')))
  })
  const equippedPositions = new Map(visibleEquippedBadges.map((badge, index) => [badge.id, badge.position ?? index]))
  const equippedBadgeId = visibleEquippedBadges[0]?.id || null
  const showcaseOwnedRecords = showcaseRows.length
    ? await prisma.userBadge.findMany({
      where: { userId, badgeId: { in: showcaseRows.map((row) => row.badgeId) }, ...currentUserBadgeWhere(now), ...(isSelf ? {} : { isHidden: false }) },
      orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
        select: USER_BADGE_SELECT,
      })
    : []
  const recordByBadgeId = new Map(showcaseOwnedRecords.filter((record) => {
    const decision = resolveBadgeVisibility({
      viewerId,
      ownerId: userId,
      badge: record.Badge,
      userBadge: record,
      context: 'PROFILE',
    })
    return decision.canSeeOwnership && decision.canSeeMetadata
  }).map((record) => [record.Badge.id, record]))
  const showcase = showcaseRows.flatMap((row) => {
    const record = recordByBadgeId.get(row.badgeId)
    if (!record) return []
    return [{ slot: row.slot, badge: obtainedBadgeView(record, equippedPositions.has(row.badgeId), undefined, false, equippedPositions.get(row.badgeId)) }]
  })
  const recent = visibleRecords.map((record) => obtainedBadgeView(record, equippedPositions.has(record.Badge.id), undefined, false, equippedPositions.get(record.Badge.id)))
  return {
    target: { id: target.id, uid: target.uid },
    isSelf,
    equippedBadges: visibleEquippedBadges,
    equippedBadgeId,
    obtainedCount: isSelf ? ownedCount : publicObtainedCount + hiddenObtainedCount,
    visibleTotal: publicTotal + hiddenTotal,
    publicObtainedCount,
    publicTotal,
    hiddenObtainedCount,
    hiddenTotal,
    completionPercentage: publicTotal ? Math.floor((publicObtainedCount / publicTotal) * 100) : 0,
    items: recent,
    recent,
    showcase,
    seriesCompletions: [],
  }
}

export async function updateUserBadgeShowcase(userId: string, badgeIds: readonly string[]) {
  const normalized = [...new Set(badgeIds.map((value) => value.trim()).filter(Boolean))]
  if (normalized.length > 6) throw new BadgeServiceError('NOT_FOUND', '荣誉橱窗最多展示 6 枚勋章')
  if (normalized.some((badgeId) => badgeId.length > 191)) throw new BadgeServiceError('NOT_FOUND', '荣誉橱窗勋章标识无效')
  return prisma.$transaction(async (tx) => {
    const owned = await tx.userBadge.findMany({
      where: {
        userId,
        badgeId: { in: normalized },
        ...currentUserBadgeWhere(),
        Badge: { isEnabled: true, isActive: true },
      },
      select: { badgeId: true },
    })
    if (owned.length !== normalized.length) throw new BadgeServiceError('NOT_OWNED', '橱窗只能展示自己当前拥有且仍启用的勋章')
    await tx.userBadgeShowcase.deleteMany({ where: { userId } })
    if (normalized.length) await tx.userBadgeShowcase.createMany({ data: normalized.map((badgeId, index) => ({ userId, badgeId, slot: index + 1 })) })
    return { badgeIds: normalized, count: normalized.length }
  })
}

export async function getUserBadgeShowcase(userId: string, viewerId?: string | null) {
  const summary = await getBadgeProfileSummary(userId, viewerId)
  return summary?.showcase || []
}

export async function getRecentUserBadges(userId: string, viewerId?: string | null, limit = 5) {
  const summary = await getBadgeProfileSummary(userId, viewerId)
  return (summary?.recent || []).slice(0, Math.min(5, Math.max(1, Math.trunc(limit) || 5)))
}

/**
 * Resolve all currently equipped badges for a batch of users. The relation and
 * ownership records are loaded in bounded queries, then joined in memory so a
 * feed with many authors never creates one query per nickname.
 */
export async function getEquippedBadgesForUsers(userIds: Iterable<string>, now = new Date(), viewerId?: string | null,
  database: typeof prisma = prisma) {
  const ids = [...new Set([...userIds].filter(Boolean))]
  const result = new Map<string, EquippedBadgeView[]>(ids.map((id) => [id, []]))
  if (!ids.length) return result

  const rows = await database.userEquippedBadge.findMany({
    where: {
      userId: { in: ids },
      Badge: { isEnabled: true, isActive: true, isWearable: true },
    },
    orderBy: [{ position: 'asc' }, { equippedAt: 'asc' }, { id: 'asc' }],
    select: USER_EQUIPPED_BADGE_SELECT,
  })
  if (!rows.length) return result

  const visibleRows = rows

  const records = await database.userBadge.findMany({
    where: {
      userId: { in: ids },
      badgeId: { in: [...new Set(visibleRows.map((row) => row.badgeId))] },
      ...activeUserBadgeWhere(now),
    },
    orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
      select: { userId: true, badgeId: true, obtainedAt: true, expiresAt: true, status: true, isHidden: true },
  })
  const recordByUserBadge = new Map<string, DbEquippedOwnership>()
  for (const record of records) {
    if (isUserBadgeActive(record, now)) {
      const key = `${record.userId}:${record.badgeId}`
      if (!recordByUserBadge.has(key)) recordByUserBadge.set(key, record)
    }
  }

  for (const row of visibleRows) {
    const ownership = recordByUserBadge.get(`${row.userId}:${row.badgeId}`)
    if (!ownership) continue
    const decision = resolveBadgeVisibility({
      viewerId,
      ownerId: row.userId,
      badge: row.Badge,
      userBadge: ownership,
      context: 'SOCIAL',
    })
    if (!decision.canSeeOwnership || !decision.canSeeMetadata) continue
    result.get(row.userId)?.push(equippedBadgeView(row, ownership))
  }
  return result
}

/**
 * Lightweight social projection for the scrolling feed and conversation list.
 * Preserve the canonical equipment ordering and latest ownership visibility,
 * and never materialize artwork effects or full badge definitions here.
 */
export async function getFirstEquippedBadgeForUsers(userIds: Iterable<string>, now = new Date()) {
  const ids = [...new Set([...userIds].filter(Boolean))]
  const result = new Map<string, EquippedBadgeView[]>()
  if (!ids.length) return result
  const equipment = await prisma.userEquippedBadge.findMany({
    where: { userId: { in: ids }, Badge: { isEnabled: true, isActive: true, isWearable: true, visibility: { not: 'SECRET' } } },
    orderBy: [{ position: 'asc' }, { equippedAt: 'asc' }, { id: 'asc' }],
    select: { userId: true, badgeId: true, position: true, Badge: { select: { id: true, name: true, iconUrl: true, visibility: true } } },
  })
  if (!equipment.length) return result
  const records = await prisma.userBadge.findMany({
    where: { userId: { in: ids }, badgeId: { in: [...new Set(equipment.map(row => row.badgeId))] }, ...activeUserBadgeWhere(now) },
    orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
    select: { userId: true, badgeId: true, status: true, expiresAt: true, isHidden: true },
  })
  const ownership = new Map<string, typeof records[number]>()
  for (const row of records) {
    const key = row.userId + ':' + row.badgeId
    if (!ownership.has(key) && isUserBadgeActive(row, now)) ownership.set(key, row)
  }
  for (const row of equipment) {
    if (result.has(row.userId)) continue
    const userBadge = ownership.get(row.userId + ':' + row.badgeId)
    if (!userBadge) continue
    const visibility = resolveBadgeVisibility({ ownerId: row.userId, badge: row.Badge, userBadge, context: 'SOCIAL' })
    if (!visibility.canSeeOwnership || !visibility.canSeeMetadata) continue
    result.set(row.userId, [{
      id: row.Badge.id, position: row.position, name: row.Badge.name, imageUrl: toPublicMediaUrl(row.Badge.iconUrl),
      effectType: 'NONE', nicknameEffect: 'NONE', nicknameColor: null, nicknameGradientStart: null, nicknameGradientEnd: null,
    }])
  }
  return result
}

export async function getEquippedBadgesForUser(userId: string, viewerId?: string | null,
  database: typeof prisma = prisma): Promise<EquippedBadgeView[]> {
  // Preserve the legacy one-argument self-view contract while treating an
  // explicit undefined viewer as anonymous on public target surfaces.
  const effectiveViewerId = arguments.length < 2 ? userId : viewerId
  return (await getEquippedBadgesForUsers([userId], new Date(), effectiveViewerId, database)).get(userId) || []
}

/**
 * Compatibility projection for legacy single-badge DTOs. The canonical
 * equipment query remains plural; older public payloads deliberately expose
 * only the first ordered badge until their contracts are upgraded.
 */
export function getPrimaryEquippedBadgeMap(equippedBadges: ReadonlyMap<string, EquippedBadgeView[]>) {
  return new Map<string, EquippedBadgeView>(
    [...equippedBadges.entries()].flatMap(([userId, badges]) => badges[0] ? [[userId, badges[0]] as const] : []),
  )
}

/** Compatibility helper for callers that still need the first badge only. */
export async function getEquippedBadgeForUser(userId: string): Promise<EquippedBadgeView | null> {
  return (await getEquippedBadgesForUser(userId, userId))[0] || null
}

function stableGrantHash(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

function activeBadgeKey(userId: string, badgeId: string) {
  return stableGrantHash(`active:${userId}:${badgeId}`)
}

function namespacedGrantKey(input: GrantBadgeInput) {
  const raw = input.grantKey?.trim() || (input.sourceType?.trim() && input.sourceId?.trim() ? `${input.sourceType.trim()}:${input.sourceId.trim()}` : null)
  return raw ? stableGrantHash(`grant:${input.userId}:${input.badgeId}:${raw}`) : null
}

function acquisitionSourceKey(userId: string, badgeId: string, sourceType: string | null, sourceId: string | null, grantKey: string | null, acquisitionCycleKey: string | null = null) {
  const type = sourceType || 'UNSPECIFIED'
  const identity = acquisitionCycleKey || sourceId || grantKey || 'default'
  return stableGrantHash(`badge-source:${userId}:${badgeId}:${type}:${identity}`)
}

async function lockUserForMutation(tx: Prisma.TransactionClient, userId: string) {
  await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM \`User\` WHERE id = ${userId} FOR UPDATE`
}

function operationResult(input: GrantBadgeInput, badgeName: string, recordId: string, sourceAttached = false): BadgeOperationResult {
  return { created: false, alreadyOwned: true, sourceAttached, recordId, userId: input.userId, badgeId: input.badgeId, badgeName }
}

function skippedGrantResult(input: GrantBadgeInput, badgeName: string, recordId: string, skipReason: string): BadgeOperationResult {
  return { created: false, alreadyOwned: false, skipped: true, skipReason, recordId, userId: input.userId, badgeId: input.badgeId, badgeName }
}

async function loadActiveBadgeSources(tx: Prisma.TransactionClient, userId: string, badgeId: string, now: Date) {
  return tx.userBadgeSource.findMany({
    where: { userId, badgeId, isActive: true, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { id: true, sourceType: true, sourceId: true, isActive: true, expiresAt: true },
  })
}

async function clearBadgePresentationIfUnowned(tx: Prisma.TransactionClient, userId: string, badgeId: string) {
  await tx.userEquippedBadge.deleteMany({ where: { userId, badgeId } })
  // Keep clearing the legacy column while old rows may still exist during the
  // migration boundary. New runtime writes never use this column.
  await tx.user.updateMany({ where: { id: userId, equippedBadgeId: badgeId }, data: { equippedBadgeId: null } })
  await tx.userBadgeShowcase.deleteMany({ where: { userId, badgeId } })
}

/** Gray ownership keeps the historical/catalog row and showcase, but cannot remain equipped. */
async function clearBadgeEquipmentOnly(tx: Prisma.TransactionClient, userId: string, badgeId: string) {
  await tx.userEquippedBadge.deleteMany({ where: { userId, badgeId } })
  await tx.user.updateMany({ where: { id: userId, equippedBadgeId: badgeId }, data: { equippedBadgeId: null } })
}

/** Recompute the aggregate UserBadge expiry from all currently valid sources. */
async function refreshBadgeAggregate(tx: Prisma.TransactionClient, userId: string, badgeId: string, now: Date) {
  const record = await tx.userBadge.findFirst({
    where: { userId, badgeId, status: { in: ['ACTIVE', 'GRAYED'] } },
    orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
    select: { id: true, expiresAt: true, status: true },
  })
  if (!record) return { owned: false, recordId: null as string | null, changed: false }
  const sources = await loadActiveBadgeSources(tx, userId, badgeId, now)
  if (!sources.length) return { owned: false, recordId: record.id, changed: false }
  const expiresAt = sources.some((source) => !source.expiresAt)
    ? null
    : sources.reduce<Date | null>((latest, source) => !latest || (source.expiresAt && source.expiresAt > latest) ? source.expiresAt : latest, null)
  // A gray row is retained while its single sustained source is inactive.
  // When another valid source is attached, the aggregate becomes active again.
  const restoreFromGray = record.status === 'GRAYED'
    && (sources.length > 1 || sources.some((source) => source.sourceType !== 'AUTO_RULE'))
  const changed = (record.expiresAt?.getTime() || null) !== (expiresAt?.getTime() || null) || restoreFromGray
  if (changed) await tx.userBadge.update({ where: { id: record.id }, data: { expiresAt, expiredAt: null, revokedAt: null, revokeReason: null, ...(restoreFromGray ? { status: 'ACTIVE' as const } : {}), activeKey: activeBadgeKey(userId, badgeId) } })
  return { owned: true, recordId: record.id, changed }
}

export type SustainedBadgeOwnership = {
  id: string
  status: 'ACTIVE' | 'GRAYED'
  awardedAt: Date
  lastQualifiedAt: Date | null
  expiresAt: Date | null
  activeSource: { id: string; sourceId: string | null; revokeReason: string | null }
}

/** Read the aggregate/source pair used by the generic sustained lifecycle. */
export async function getSustainedBadgeOwnership(userId: string, badgeId: string, ruleId: string, now = new Date()): Promise<SustainedBadgeOwnership | null> {
  const record = await prisma.userBadge.findFirst({
    where: {
      userId,
      badgeId,
      ...currentUserBadgeWhere(now),
      UserBadgeSource: { some: { sourceType: 'AUTO_RULE', sourceId: ruleId, isActive: true } },
    },
    orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
    select: {
      id: true,
      status: true,
      awardedAt: true,
      lastQualifiedAt: true,
      expiresAt: true,
      UserBadgeSource: {
        where: { sourceType: 'AUTO_RULE', sourceId: ruleId, isActive: true },
        orderBy: [{ grantedAt: 'desc' }, { id: 'desc' }],
        take: 1,
        select: { id: true, sourceId: true, revokeReason: true },
      },
    },
  })
  const source = record?.UserBadgeSource[0]
  if (!record || !source || (record.status !== 'ACTIVE' && record.status !== 'GRAYED')) return null
  return { id: record.id, status: record.status, awardedAt: record.awardedAt, lastQualifiedAt: record.lastQualifiedAt, expiresAt: record.expiresAt, activeSource: source }
}

/** Mark only a sustained auto-owned aggregate gray; other active earning sources keep it active. */
export async function markBadgeGrayed(input: { userId: string; badgeId: string; ruleId: string; lastQualifiedAt?: Date | null; now?: Date }) {
  return prisma.$transaction(async (tx) => {
    const now = input.now || new Date()
    await lockUserForMutation(tx, input.userId)
    await lockBadgeForMutation(tx, input.badgeId)
    const record = await tx.userBadge.findFirst({
      where: {
        userId: input.userId,
        badgeId: input.badgeId,
        status: { in: ['ACTIVE', 'GRAYED'] },
        UserBadgeSource: { some: { sourceType: 'AUTO_RULE', sourceId: input.ruleId, isActive: true } },
      },
      orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, status: true, lastQualifiedAt: true },
    })
    if (!record) return { changed: false, blockedByOtherSource: false, recordId: null as string | null }
    const otherSources = await tx.userBadgeSource.count({
      where: {
        userBadgeId: record.id,
        isActive: true,
        NOT: { sourceType: 'AUTO_RULE', sourceId: input.ruleId },
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
    })
    if (otherSources > 0) return { changed: false, blockedByOtherSource: true, recordId: record.id }
    const changed = record.status !== 'GRAYED'
    await tx.userBadge.update({
      where: { id: record.id },
      data: {
        status: 'GRAYED',
        activeKey: null,
        ...(input.lastQualifiedAt !== undefined ? { lastQualifiedAt: input.lastQualifiedAt } : {}),
      },
    })
    await clearBadgeEquipmentOnly(tx, input.userId, input.badgeId)
    return { changed, blockedByOtherSource: false, recordId: record.id }
  })
}

/** Restore gray ownership in place; this never creates a second UserBadge row. */
export async function restoreGrayedBadge(input: { userId: string; badgeId: string; ruleId: string; lastQualifiedAt: Date }) {
  return prisma.$transaction(async (tx) => {
    await lockUserForMutation(tx, input.userId)
    await lockBadgeForMutation(tx, input.badgeId)
    const record = await tx.userBadge.findFirst({
      where: {
        userId: input.userId,
        badgeId: input.badgeId,
        status: 'GRAYED',
        UserBadgeSource: { some: { sourceType: 'AUTO_RULE', sourceId: input.ruleId, isActive: true } },
      },
      orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    })
    if (!record) return { changed: false, recordId: null as string | null }
    await tx.userBadge.update({ where: { id: record.id }, data: { status: 'ACTIVE', activeKey: activeBadgeKey(input.userId, input.badgeId), lastQualifiedAt: input.lastQualifiedAt, revokedAt: null, revokeReason: null } })
    return { changed: true, recordId: record.id }
  })
}

/** Update the sustained checkpoint only after a complete qualified natural day. */
export async function recordBadgeQualificationDay(input: { userId: string; badgeId: string; ruleId: string; lastQualifiedAt: Date }) {
  return prisma.$transaction(async (tx) => {
    await lockUserForMutation(tx, input.userId)
    const record = await tx.userBadge.findFirst({
      where: {
        userId: input.userId,
        badgeId: input.badgeId,
        status: { in: ['ACTIVE', 'GRAYED'] },
        UserBadgeSource: { some: { sourceType: 'AUTO_RULE', sourceId: input.ruleId, isActive: true } },
      },
      select: { id: true, lastQualifiedAt: true },
    })
    if (!record) return { changed: false, recordId: null as string | null }
    if (record.lastQualifiedAt && getShanghaiDateKey(record.lastQualifiedAt) === getShanghaiDateKey(input.lastQualifiedAt)) return { changed: false, recordId: record.id }
    await tx.userBadge.update({ where: { id: record.id }, data: { lastQualifiedAt: input.lastQualifiedAt } })
    return { changed: true, recordId: record.id }
  })
}

async function expireStaleUserBadgeRows(tx: Prisma.TransactionClient, input: GrantBadgeInput, now: Date) {
  await tx.userBadgeSource.updateMany({
    where: { userId: input.userId, badgeId: input.badgeId, isActive: true, expiresAt: { not: null, lte: now } },
    data: { isActive: false, expiredAt: now, revokeReason: 'NORMAL_EXPIRED' },
  })
  const aggregate = await refreshBadgeAggregate(tx, input.userId, input.badgeId, now)
  if (aggregate.owned) return
  const stale = await tx.userBadge.findMany({
    where: { userId: input.userId, badgeId: input.badgeId, status: { in: ['ACTIVE', 'GRAYED'] }, expiresAt: { not: null, lte: now } },
    select: { id: true },
  })
  if (!stale.length) return
  await tx.userBadge.updateMany({
    where: { id: { in: stale.map((row) => row.id) }, status: { in: ['ACTIVE', 'GRAYED'] } },
    data: { status: 'EXPIRED', expiredAt: now, revokeReason: 'NORMAL_EXPIRED', activeKey: null },
  })
  await clearBadgePresentationIfUnowned(tx, input.userId, input.badgeId)
}

async function upsertBadgeAcquisitionSource(tx: Prisma.TransactionClient, input: {
  userId: string
  badgeId: string
  userBadgeId: string
  sourceKey: string
  sourceType: string | null
  sourceId: string | null
  grantReason: string | null
  grantedBy: string | null
  grantedAt: Date
  expiresAt: Date | null
  active: boolean
}) {
  const sourceType = input.sourceType || 'UNSPECIFIED'
  await tx.userBadgeSource.upsert({
    where: { sourceKey: input.sourceKey },
    update: {
      userBadgeId: input.userBadgeId,
      userId: input.userId,
      badgeId: input.badgeId,
      sourceType,
      sourceId: input.sourceId,
      isActive: input.active,
      grantedAt: input.grantedAt,
      expiresAt: input.expiresAt,
      expiredAt: input.active ? null : input.expiresAt,
      revokedAt: null,
      revokeReason: null,
      grantReason: input.grantReason,
      grantedBy: input.grantedBy,
    },
    create: {
      sourceKey: input.sourceKey,
      userBadgeId: input.userBadgeId,
      userId: input.userId,
      badgeId: input.badgeId,
      sourceType,
      sourceId: input.sourceId,
      isActive: input.active,
      grantedAt: input.grantedAt,
      expiresAt: input.expiresAt,
      expiredAt: input.active ? null : input.expiresAt,
      revokeReason: null,
      grantReason: input.grantReason,
      grantedBy: input.grantedBy,
    },
  })
}

function isValidHistoricalWindow(window: GrantBadgeInput['historicalWindow']) {
  return Boolean(
    window
    && window.from instanceof Date
    && window.until instanceof Date
    && !Number.isNaN(window.from.getTime())
    && !Number.isNaN(window.until.getTime())
    && window.from <= window.until,
  )
}

function assertBadgeEnabledForCurrentGrant(badge: { isEnabled: boolean; isActive: boolean }, historicalBackfill: boolean) {
  if (historicalBackfill) return
  if (!badge.isEnabled || !badge.isActive) throw new BadgeServiceError('BADGE_DISABLED', '这枚勋章当前已停用')
}

async function grantBadgeInTransaction(tx: Prisma.TransactionClient, input: GrantBadgeInput): Promise<BadgeOperationResult> {
  const now = new Date()
  const awardedAt = input.obtainedAt || now
  const sourceType = input.sourceType?.trim().slice(0, 32) || null
  const sourceId = input.sourceId?.trim().slice(0, 191) || null
  const grantReason = input.grantReason?.trim().slice(0, 500) || null
  const grantKey = namespacedGrantKey(input)
  const sourceKey = acquisitionSourceKey(
    input.userId,
    input.badgeId,
    sourceType,
    sourceId,
    input.grantKey?.trim() || null,
    input.acquisitionCycleKey?.trim() || null,
  )

  // All grant paths lock the User row first. This serializes concurrent
  // evaluators for one badge holder while activeKey remains the DB invariant.
  await lockUserForMutation(tx, input.userId)
  const user = await tx.user.findUnique({ where: { id: input.userId }, select: { id: true, birthMonth: true, birthDay: true } })
  const badge = await tx.badge.findUnique({
    where: { id: input.badgeId },
    select: { id: true, name: true, salonAssignable: true, isEnabled: true, isActive: true, availableFrom: true, availableUntil: true, validityType: true, validityDays: true, BadgeRule: { select: { ruleType: true, configJson: true } } },
  })
  if (!user) throw new BadgeServiceError('USER_NOT_FOUND', '目标用户不存在')
  if (!badge) throw new BadgeServiceError('BADGE_NOT_FOUND', '勋章不存在')
  if (input.requireSalonAssignable && !badge.salonAssignable) throw new BadgeServiceError('BADGE_NOT_SALON_ASSIGNABLE', '该勋章未配置为可从沙龙派发')

  const isAutomaticZodiacGrant = sourceType === 'AUTO_RULE' && badge.BadgeRule?.ruleType === 'BIRTHDAY_ZODIAC'
  const availabilityMode = input.availabilityMode || 'CURRENT'
  if (input.specifiedSerial !== undefined && (availabilityMode !== 'ADMIN_MANUAL' || !input.actorId)) {
    throw new BadgeServiceError('BADGE_NOT_AVAILABLE', '只能由管理员指定收藏编号')
  }
  const availability = getBadgeAvailability(badge)
  const historicalWindowValid = isValidHistoricalWindow(input.historicalWindow)
  const historicalBackfill = availabilityMode === 'HISTORICAL_WINDOW'
    && (badge.availableFrom !== null || badge.availableUntil !== null)
    && availability !== 'UPCOMING'
    && historicalWindowValid
  assertBadgeEnabledForCurrentGrant(badge, historicalBackfill)
  if (availabilityMode === 'CURRENT' && availability !== 'PERMANENT' && availability !== 'AVAILABLE') {
    throw new BadgeServiceError('BADGE_NOT_AVAILABLE', availability === 'UPCOMING' ? '这枚限定勋章尚未开放' : '这枚限定勋章已经绝版，当前不能再授予')
  }
  if (availabilityMode === 'HISTORICAL_WINDOW') {
    if (availability === 'UPCOMING') throw new BadgeServiceError('BADGE_NOT_AVAILABLE', '这枚限定勋章尚未开始，不能进行历史资格补发')
    if (availability !== 'PERMANENT' && !historicalWindowValid) throw new BadgeServiceError('BADGE_NOT_AVAILABLE', '历史资格补发缺少有效的限定时间窗口')
  }
  if (availabilityMode === 'ADMIN_MANUAL' && availability !== 'PERMANENT' && !grantReason) {
    throw new BadgeServiceError('BADGE_NOT_AVAILABLE', '限定勋章手动补发必须填写补发原因')
  }

  let regrantRecordId: string | null = null
  if (grantKey) {
    const sameGrant = await tx.userBadge.findUnique({ where: { grantKey }, select: { id: true, status: true, expiresAt: true, revokeReason: true } })
    if (sameGrant) {
      const sameSource = await tx.userBadgeSource.findUnique({ where: { sourceKey }, select: { isActive: true, revokeReason: true } })
      if (isAutomaticZodiacGrant && sameGrant.status === 'REVOKED') {
        const reasons = [sameGrant.revokeReason, sameSource?.revokeReason].filter((reason): reason is string => Boolean(reason))
        if (!reasons.length || reasons.some((reason) => reason !== INCIDENT_INVALID_ZODIAC_PERIOD_GRANT)) {
          return skippedGrantResult(input, badge.name, sameGrant.id, 'NORMAL_REVOKED')
        }
      }
      // A retained automatic source may be revoked when eligibility is lost,
      // then become eligible again within the same event/period key. Reuse the
      // durable record and reactivate its source instead of being stopped by
      // the idempotency key forever.
      const sameGrantIsActive = sameGrant.status === 'ACTIVE'
        && (!sameGrant.expiresAt || sameGrant.expiresAt > now)
      if (sameGrantIsActive && (!sameSource || sameSource.isActive)) return operationResult(input, badge.name, sameGrant.id)
      if (isAutomaticZodiacGrant && sameGrantIsActive && sameSource && !sameSource.isActive
        && (!sameSource.revokeReason || sameSource.revokeReason !== INCIDENT_INVALID_ZODIAC_PERIOD_GRANT)) {
        return skippedGrantResult(input, badge.name, sameGrant.id, 'NORMAL_REVOKED')
      }
      regrantRecordId = sameGrant.id
    }
    // Older zodiac grants used a calendar-period grant key. Once the
    // qualification became birthday-based, the durable source key is the
    // compatibility bridge that lets a revoked historical row be reactivated
    // instead of being skipped or duplicated under the new stable key.
    if (!regrantRecordId) {
      const sameSource = await tx.userBadgeSource.findUnique({ where: { sourceKey }, select: { userBadgeId: true, isActive: true, revokeReason: true } })
      if (sameSource && !sameSource.isActive) {
        if (isAutomaticZodiacGrant && sameSource.revokeReason !== INCIDENT_INVALID_ZODIAC_PERIOD_GRANT) {
          return skippedGrantResult(input, badge.name, sameSource.userBadgeId, 'NORMAL_REVOKED')
        }
        regrantRecordId = sameSource.userBadgeId
      }
    }
  }

  const serialEdition = await lockBadgeSerialEdition(tx, input.badgeId)
  await expireStaleUserBadgeRows(tx, input, now)
  if (isAutomaticZodiacGrant) {
    const history = await tx.userBadge.findMany({
      where: { userId: input.userId, badgeId: input.badgeId },
      orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        badgeId: true,
        status: true,
        expiresAt: true,
        sourceType: true,
        revokeReason: true,
        UserBadgeSource: { select: { isActive: true, sourceType: true, sourceId: true, expiresAt: true, revokeReason: true } },
      },
    })
    const decision = resolveZodiacBadgeGrantEligibility({
      badgeId: input.badgeId,
      birthMonth: user.birthMonth,
      birthDay: user.birthDay,
      targetZodiac: getZodiacFromRuleConfig(badge.BadgeRule?.configJson),
      history: history as ZodiacGrantHistoryRecord[],
      now,
    })
    if (decision.hasBlockedTargetHistory) {
      const recordId = history.find((record) => record.status === 'REVOKED')?.id || regrantRecordId || ''
      return skippedGrantResult(input, badge.name, recordId, decision.regrantDecision.reason)
    }
    if (decision.regrantDecision.reason === 'INCIDENT_REVOKED' && !regrantRecordId) {
      const incidentRecord = history.find((record) => record.status === 'REVOKED' && (
        record.revokeReason === INCIDENT_INVALID_ZODIAC_PERIOD_GRANT
        || record.UserBadgeSource.some((source) => source.sourceType === 'AUTO_RULE' && source.revokeReason === INCIDENT_INVALID_ZODIAC_PERIOD_GRANT)
      ))
      regrantRecordId = incidentRecord?.id || null
    }
  }
  const active = await tx.userBadge.findFirst({
    // GRAYED is still a retained ownership row. Attach a newly valid source
    // to it instead of creating a second aggregate, then refresh will restore
    // the aggregate to ACTIVE when more than the graying source remains.
    where: { userId: input.userId, badgeId: input.badgeId, ...currentUserBadgeWhere(now) },
    orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  })
  const expiresAt = calculateBadgeExpiresAt(awardedAt, badge.validityType, badge.validityDays)
  const awardedIsActive = !expiresAt || expiresAt > now
  if (active) {
    if (input.specifiedSerial !== undefined) return skippedGrantResult(input, badge.name, active.id, 'SERIAL_ALREADY_OWNED')
    if (input.rejectIfAlreadyOwned) throw new BadgeServiceError('BADGE_ALREADY_OWNED', '该用户已拥有此勋章')
    // UserBadge is the aggregate visible ownership row. Keep each earning
    // source independently so a later derived-rule revoke cannot remove a
    // manual, event, or other automatic source.
    const existingSource = await tx.userBadgeSource.findUnique({ where: { sourceKey }, select: { id: true, isActive: true } })
    await upsertBadgeAcquisitionSource(tx, {
      userId: input.userId,
      badgeId: input.badgeId,
      userBadgeId: active.id,
      sourceKey,
      sourceType,
      sourceId,
      grantReason,
      grantedBy: input.actorId || null,
      grantedAt: awardedAt,
      expiresAt,
      active: awardedIsActive,
    })
    if (sourceType === 'ADMIN_GRANT' || sourceType === 'ADMIN_BACKFILL') {
      await tx.userBadge.update({ where: { id: active.id }, data: { sourceType, sourceId, grantReason, grantedBy: input.actorId || null } })
    }
    await refreshBadgeAggregate(tx, input.userId, input.badgeId, now)
    if (input.initialQualificationAt) {
      await tx.userBadge.update({ where: { id: active.id }, data: { lastQualifiedAt: input.initialQualificationAt } })
    }
    const sourceAttached = !existingSource || !existingSource.isActive
    if (sourceAttached && input.actorId) await writeBadgeAdminAction(tx, {
      actorId: input.actorId,
      action: 'BADGE_GRANT',
      targetUserId: input.userId,
      badgeId: input.badgeId,
      detail: { badgeName: badge.name, awardedAt: awardedAt.toISOString(), expiresAt: expiresAt?.toISOString() || null, sourceType, sourceId, grantKey, grantReason, sourceAttached: true },
    })
    if (!sourceAttached) return operationResult(input, badge.name, active.id)
    return { ...operationResult(input, badge.name, active.id), sourceAttached: true }
  }

  const serialPlan = await planBadgeSerialGrant(tx, { badgeId: input.badgeId, userId: input.userId, obtainedAt: awardedAt, specifiedSerial: input.specifiedSerial }, serialEdition)
  if (serialPlan.type === 'deny') return skippedGrantResult(input, badge.name, regrantRecordId ?? '', serialPlan.reason)

  if (regrantRecordId) {
    const status = awardedIsActive ? 'ACTIVE' : 'EXPIRED'
    const record = await tx.userBadge.update({
      where: { id: regrantRecordId },
      data: {
        obtainedAt: awardedAt,
        awardedAt,
        grantedAt: awardedAt,
        expiresAt,
        expiredAt: status === 'EXPIRED' ? now : null,
        revokedAt: null,
        revokeReason: null,
        status,
        lastQualifiedAt: input.initialQualificationAt || null,
        activeKey: status === 'ACTIVE' ? activeBadgeKey(input.userId, input.badgeId) : null,
        grantKey,
        sourceType,
        sourceId,
        grantReason,
        grantedBy: input.actorId || null,
      },
      select: { id: true },
    })
    await bindBadgeSerialGrant(tx, serialPlan, record.id)
    await upsertBadgeAcquisitionSource(tx, {
      userId: input.userId,
      badgeId: input.badgeId,
      userBadgeId: record.id,
      sourceKey,
      sourceType,
      sourceId,
      grantReason,
      grantedBy: input.actorId || null,
      grantedAt: awardedAt,
      expiresAt,
      active: status === 'ACTIVE',
    })
    await tx.userBadgeTracking.deleteMany({ where: { userId: input.userId, badgeId: input.badgeId } })
    if (input.actorId) await writeBadgeAdminAction(tx, {
      actorId: input.actorId,
      action: 'BADGE_GRANT',
      targetUserId: input.userId,
      badgeId: input.badgeId,
      detail: { badgeName: badge.name, awardedAt: awardedAt.toISOString(), expiresAt: expiresAt?.toISOString() || null, sourceType, sourceId, grantKey, grantReason, reactivated: true },
    })
    return { created: true, recordId: record.id, userId: input.userId, badgeId: input.badgeId, badgeName: badge.name }
  }

  const immediatelyExpired = Boolean(expiresAt && expiresAt <= now)
  const status = immediatelyExpired ? 'EXPIRED' : 'ACTIVE'
  const record = await tx.userBadge.create({
    data: {
      userId: input.userId,
      badgeId: input.badgeId,
      obtainedAt: awardedAt,
      awardedAt,
      grantedAt: awardedAt,
      createdAt: awardedAt,
      expiresAt,
      expiredAt: immediatelyExpired ? now : null,
      status,
      lastQualifiedAt: input.initialQualificationAt || null,
      activeKey: status === 'ACTIVE' ? activeBadgeKey(input.userId, input.badgeId) : null,
      grantKey,
      sourceType,
      sourceId,
      grantReason,
      grantedBy: input.actorId || null,
    },
    select: { id: true },
  })

  await bindBadgeSerialGrant(tx, serialPlan, record.id)

  await upsertBadgeAcquisitionSource(tx, {
    userId: input.userId,
    badgeId: input.badgeId,
    userBadgeId: record.id,
    sourceKey,
    sourceType,
    sourceId,
    grantReason,
    grantedBy: input.actorId || null,
    grantedAt: awardedAt,
    expiresAt,
    active: status === 'ACTIVE',
  })

  await tx.userBadgeTracking.deleteMany({ where: { userId: input.userId, badgeId: input.badgeId } })
  if (input.actorId) await writeBadgeAdminAction(tx, {
    actorId: input.actorId,
    action: 'BADGE_GRANT',
    targetUserId: input.userId,
    badgeId: input.badgeId,
    detail: { badgeName: badge.name, awardedAt: awardedAt.toISOString(), expiresAt: expiresAt?.toISOString() || null, sourceType, sourceId, grantKey, grantReason, ...(input.specifiedSerial === undefined ? {} : { specifiedSerial: input.specifiedSerial }) },
  })
  return { created: true, recordId: record.id, userId: input.userId, badgeId: input.badgeId, badgeName: badge.name }
}

/** Attach Angel Gift collection rewards without creating a second grant system. */
async function attachAngelGiftCollectionRewards(tx: Prisma.TransactionClient, result: BadgeOperationResult) {
  if (!result.created && !result.sourceAttached) return [] as Array<{ badgeId: string; recordId: string }>
  const { checkAngelGiftCollectionCompletionInTransaction } = await import('@/lib/angel-gift-collection')
  const completion = await checkAngelGiftCollectionCompletionInTransaction({
    tx,
    userId: result.userId,
    sourceBadgeId: result.badgeId,
    lockUser: false,
    grantBadge: (grant) => grantBadgeInTransaction(tx, grant),
  })
  return completion.grants
}

export async function grantBadge(input: GrantBadgeInput): Promise<BadgeOperationResult> {
  try {
    const result = await prisma.$transaction(async (tx) => {
      const result = await grantBadgeInTransaction(tx, input)
      await recordFirstNonInitialBadge(tx, input, result)
      const derivedGrants = await attachAngelGiftCollectionRewards(tx, result)
      return derivedGrants.length ? { ...result, derivedGrants } : result
    })
    if (result.created && !input.deferPhase3Effects) {
      try {
        const { processBadgeGrantEffects } = await import('@/lib/badge-phase3')
        const grants = result.created ? [{ badgeId: result.badgeId, recordId: result.recordId }, ...(result.derivedGrants || [])] : (result.derivedGrants || [])
        await processBadgeGrantEffects({ userId: result.userId, grants, skipOwnershipRecheck: input.deferOwnershipRecheck })
      } catch (error) {
        console.error('[badge.grant.phase3]', { userId: result.userId, badgeId: result.badgeId, error })
      }
    } else if (result.derivedGrants?.length && !input.deferPhase3Effects) {
      try {
        const { processBadgeGrantEffects } = await import('@/lib/badge-phase3')
        await processBadgeGrantEffects({ userId: result.userId, grants: result.derivedGrants, skipOwnershipRecheck: input.deferOwnershipRecheck })
      } catch (error) {
        console.error('[badge.grant.phase3]', { userId: result.userId, badgeId: result.badgeId, error })
      }
    }
    return result
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const key = namespacedGrantKey(input)
      const existing = (key
        ? await prisma.userBadge.findUnique({ where: { grantKey: key }, select: { id: true, Badge: { select: { name: true } } } })
        : null)
        || await prisma.userBadge.findUnique({ where: { activeKey: activeBadgeKey(input.userId, input.badgeId) }, select: { id: true, Badge: { select: { name: true } } } })
      if (existing) return operationResult(input, existing.Badge.name, existing.id)
    }
    throw error
  }
}

/**
 * Grant a badge inside a caller-owned transaction. Activity verification uses
 * this variant so the verification row and the hidden reward are committed or
 * rolled back together. Phase 3 presentation effects remain outside this
 * primitive and are intentionally not run while the parent transaction is
 * open.
 */
export async function grantBadgeWithTransaction(tx: Prisma.TransactionClient, input: GrantBadgeInput): Promise<BadgeOperationResult> {
  const result = await grantBadgeInTransaction(tx, input)
  await recordFirstNonInitialBadge(tx, input, result)
  const derivedGrants = await attachAngelGiftCollectionRewards(tx, result)
  return derivedGrants.length ? { ...result, derivedGrants } : result
}

export async function hasBadge(userId: string, badgeId: string) {
  const record = await prisma.userBadge.findFirst({ where: { userId, badgeId, ...activeUserBadgeWhere() }, select: { id: true } })
  return Boolean(record)
}

export async function revokeBadgeAcquisitionSource(input: {
  userId: string
  badgeId: string
  sourceType: string
  sourceId: string
  reason?: string | null
  revokeReason?: BadgeRevokeReason
  /** Internal guard/context for chained BADGE_OWNERSHIP evaluation. */
  deferOwnershipRecheck?: boolean
  ownershipVisitedBadgeIds?: ReadonlySet<string>
  /** A managed repair may use existing row locks in its outer transaction. */
  transaction?: Prisma.TransactionClient
  expectedSource?: { id: string; updatedAt: Date }
}) {
  if (input.expectedSource && !input.transaction) throw new Error('Expected source requires a managed transaction')
  if (input.transaction && !input.deferOwnershipRecheck) throw new Error('Managed source revoke requires a deferred ownership recheck')
  const revokeWithin = async (tx: Prisma.TransactionClient) => {
    await lockUserForMutation(tx, input.userId)
    await lockBadgeForMutation(tx, input.badgeId)
    const now = new Date()
    const sourceKey = acquisitionSourceKey(input.userId, input.badgeId, input.sourceType.trim().slice(0, 32), input.sourceId.trim().slice(0, 191), null)
    const source = await tx.userBadgeSource.findUnique({ where: { sourceKey }, select: { id: true, userBadgeId: true, isActive: true } })
      || await tx.userBadgeSource.findFirst({
        // Compatibility for rows created before the normalized source key was
        // introduced. The migration uses the same key for identified legacy
        // rows, while this fallback keeps a partially migrated database safe.
        where: { userId: input.userId, badgeId: input.badgeId, sourceType: input.sourceType.trim().slice(0, 32), sourceId: input.sourceId.trim().slice(0, 191), isActive: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { id: true, userBadgeId: true, isActive: true },
      })
    if (input.expectedSource && (!source?.isActive || source.id !== input.expectedSource.id)) throw new Error('Approved badge source no longer matches')
    if (!source || !source.isActive) return { revoked: false, ownershipChanged: false }

    const aggregate = await tx.userBadge.findFirst({
      where: { id: source.userBadgeId, userId: input.userId, badgeId: input.badgeId, status: { in: ['ACTIVE', 'GRAYED'] } },
      select: { id: true, expiresAt: true },
    })
    const revokeReason: BadgeRevokeReason = isBadgeRevokeReason(input.revokeReason) ? input.revokeReason : 'SYSTEM_REVOKED'
    if (input.expectedSource) {
      const changed = await tx.userBadgeSource.updateMany({ where: { id: source.id, updatedAt: input.expectedSource.updatedAt, isActive: true }, data: { isActive: false, revokedAt: now, revokeReason } })
      if (changed.count !== 1) throw new Error('Approved badge source changed; no action committed')
    } else {
      await tx.userBadgeSource.update({ where: { id: source.id }, data: { isActive: false, revokedAt: now, revokeReason, grantReason: input.reason?.trim().slice(0, 500) || null } })
    }
    const refreshed = await refreshBadgeAggregate(tx, input.userId, input.badgeId, now)
    if (!refreshed.owned && aggregate) {
      const status = aggregate.expiresAt && aggregate.expiresAt <= now ? 'EXPIRED' : 'REVOKED'
      await tx.userBadge.update({ where: { id: aggregate.id }, data: { status, ...(status === 'EXPIRED' ? { expiredAt: now, revokeReason: 'NORMAL_EXPIRED' } : { revokedAt: now, revokeReason }), activeKey: null } })
      await clearBadgePresentationIfUnowned(tx, input.userId, input.badgeId)
    }
    // The aggregate can be stale when a source expires between scheduler
    // runs. Treat the loss of the last valid source as an ownership change
    // even when the runtime ACTIVE query no longer sees that stale row.
    return { revoked: true, ownershipChanged: Boolean(aggregate && !refreshed.owned) }
  }
  const result = input.transaction ? await revokeWithin(input.transaction) : await prisma.$transaction(revokeWithin)
  if (result.ownershipChanged && !input.deferOwnershipRecheck) {
    try {
      const { triggerBadgeOwnershipRecheck } = await import('@/lib/badge-ownership')
      await triggerBadgeOwnershipRecheck(input.userId, input.badgeId, { visitedBadgeIds: input.ownershipVisitedBadgeIds })
    } catch (error) {
      console.error('[badge.source-revoke.ownership-recheck]', { userId: input.userId, badgeId: input.badgeId, error })
    }
  }
  return result
}

export async function revokeBadge({ userId, badgeId, actorId, reason, revokeReason = 'ADMIN_REVOKED' }: { userId: string; badgeId: string; actorId?: string | null; reason?: string | null; revokeReason?: BadgeRevokeReason }) {
  const result = await prisma.$transaction(async (tx) => {
    await lockUserForMutation(tx, userId)
    await lockBadgeForMutation(tx, badgeId)
    await expireStaleUserBadgeRows(tx, { userId, badgeId }, new Date())
    const record = await tx.userBadge.findFirst({
      where: { userId, badgeId, ...currentUserBadgeWhere() },
      orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, Badge: { select: { name: true } } },
    })
    if (!record) throw new BadgeServiceError('NOT_FOUND', '该用户尚未拥有此勋章')

    const revokedAt = new Date()
    await tx.userBadge.update({ where: { id: record.id }, data: { status: 'REVOKED', revokedAt, revokeReason, activeKey: null } })
    await tx.userBadgeSource.updateMany({ where: { userId, badgeId, isActive: true }, data: { isActive: false, revokedAt, revokeReason } })
    await clearBadgePresentationIfUnowned(tx, userId, badgeId)

    if (actorId) await writeBadgeAdminAction(tx, {
      actorId,
      action: 'BADGE_REVOKE',
      targetUserId: userId,
      badgeId,
      detail: { badgeName: record.Badge.name, reason: reason?.trim().slice(0, 500) || null },
    })

    return { userId, badgeId, badgeName: record.Badge.name }
  })
  try {
    const { triggerBadgeOwnershipRecheck } = await import('@/lib/badge-ownership')
    await triggerBadgeOwnershipRecheck(userId, badgeId)
  } catch (error) {
    console.error('[badge.revoke.ownership-recheck]', { userId, badgeId, error })
  }
  return result
}

function equipmentMutationResult(equippedBadges: EquippedBadgeView[], badge?: EquippedBadgeView | null) {
  const first = equippedBadges[0] || null
  return {
    equippedBadges,
    equippedBadgeIds: equippedBadges.map((item) => item.id),
    equippedBadgeId: first?.id || null,
    // Temporary compatibility for older callers; the plural array is the
    // canonical response used by new UI code.
    equippedBadge: first,
    badge: badge || null,
  }
}

export async function equipBadge(userId: string, badgeId: string) {
  await prisma.$transaction(async (tx) => {
    await lockUserForMutation(tx, userId)
    await lockBadgeForMutation(tx, badgeId)
    await expireStaleUserBadgeRows(tx, { userId, badgeId }, new Date())
    const record = await tx.userBadge.findFirst({
      where: { userId, badgeId, ...activeUserBadgeWhere() },
      orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
      select: { id: true, obtainedAt: true, expiresAt: true, Badge: { select: EQUIPPED_BADGE_SELECT } },
    })
    if (!record) throw new BadgeServiceError('NOT_OWNED', '你还没有获得这枚勋章')
    if (!record.Badge.isEnabled || !record.Badge.isActive) throw new BadgeServiceError('BADGE_DISABLED', '这枚勋章当前已停用')
    if (!record.Badge.isWearable) throw new BadgeServiceError('BADGE_NOT_WEARABLE', '这枚勋章不允许佩戴')

    const existing = await tx.userEquippedBadge.findUnique({
      where: { userId_badgeId: { userId, badgeId } },
      select: { id: true },
    })
    if (!existing) {
      const last = await tx.userEquippedBadge.findFirst({
        where: { userId },
        orderBy: [{ position: 'desc' }, { equippedAt: 'desc' }, { id: 'desc' }],
        select: { position: true },
      })
      await tx.userEquippedBadge.create({
        data: { userId, badgeId, position: (last?.position ?? -1) + 1 },
      })
    }
    await completeTask(tx, { userId, taskCode: 'FIRST_BADGE_EQUIP', periodKey: 'ALL', sourceEventId: badgeId })
  })

  const equippedBadges = await getEquippedBadgesForUser(userId, userId)
  return equipmentMutationResult(equippedBadges, equippedBadges.find((badge) => badge.id === badgeId) || null)
}

async function normalizeEquippedPositions(tx: Prisma.TransactionClient, userId: string) {
  const rows = await tx.userEquippedBadge.findMany({
    where: { userId },
    orderBy: [{ position: 'asc' }, { equippedAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
  })
  for (const [position, row] of rows.entries()) {
    await tx.userEquippedBadge.update({ where: { id: row.id }, data: { position } })
  }
}

export async function unequipBadge(userId: string, badgeId?: string | null) {
  await prisma.$transaction(async (tx) => {
    await lockUserForMutation(tx, userId)
    if (badgeId) {
      await tx.userEquippedBadge.deleteMany({ where: { userId, badgeId } })
    } else {
      await tx.userEquippedBadge.deleteMany({ where: { userId } })
      // Legacy cleanup is intentionally retained until the old field is
      // removed in a later migration.
      await tx.user.updateMany({ where: { id: userId }, data: { equippedBadgeId: null } })
    }
    await normalizeEquippedPositions(tx, userId)
  })
  return equipmentMutationResult(await getEquippedBadgesForUser(userId, userId))
}

export async function reorderEquippedBadges(userId: string, badgeIds: readonly string[]) {
  const normalized = badgeIds.map((value) => value.trim())
  if (normalized.some((value) => !value || value.length > 191) || new Set(normalized).size !== normalized.length) {
    throw new BadgeServiceError('INVALID_EQUIPPED_ORDER', '佩戴勋章顺序无效')
  }

  await prisma.$transaction(async (tx) => {
    await lockUserForMutation(tx, userId)
    const current = await tx.userEquippedBadge.findMany({
      where: { userId },
      orderBy: [{ position: 'asc' }, { equippedAt: 'asc' }, { id: 'asc' }],
      select: { id: true, badgeId: true },
    })
    const owned = normalized.length
      ? await tx.userBadge.findMany({
          where: {
            userId,
            badgeId: { in: normalized },
            ...activeUserBadgeWhere(),
            Badge: { isEnabled: true, isActive: true, isWearable: true },
          },
          select: { badgeId: true },
        })
      : []
    const ownedIds = new Set(owned.map((row) => row.badgeId))
    const staleIds = current.filter((row) => !ownedIds.has(row.badgeId)).map((row) => row.id)
    if (staleIds.length) await tx.userEquippedBadge.deleteMany({ where: { id: { in: staleIds } } })
    const currentIds = current.filter((row) => !staleIds.includes(row.id)).map((row) => row.badgeId)
    if (currentIds.length !== normalized.length || currentIds.some((id) => !normalized.includes(id))) {
      throw new BadgeServiceError('INVALID_EQUIPPED_ORDER', '排序必须包含当前全部有效佩戴勋章')
    }
    for (const [position, badgeId] of normalized.entries()) {
      await tx.userEquippedBadge.update({
        where: { userId_badgeId: { userId, badgeId } },
        data: { position },
      })
    }
  })

  return equipmentMutationResult(await getEquippedBadgesForUser(userId, userId))
}



type BatchBadgeAction = 'equip-all' | 'unequip-all'
type BatchBadgeState = Awaited<ReturnType<typeof readBatchBadgeState>>

async function readBatchBadgeState(tx: Pick<Prisma.TransactionClient, 'userBadge' | 'userEquippedBadge'>, userId: string, now: Date) {
  const records = await tx.userBadge.findMany({
    where: { userId, ...currentUserBadgeWhere(now) },
    orderBy: [{ awardedAt: 'desc' }, { id: 'desc' }],
    select: {
      badgeId: true, userId: true, status: true, obtainedAt: true, expiresAt: true, isHidden: true,
      Badge: { select: { isEnabled: true, isActive: true, isWearable: true } },
    },
  })
  const rows = await tx.userEquippedBadge.findMany({
    where: { userId },
    orderBy: [{ position: 'asc' }, { equippedAt: 'asc' }, { id: 'asc' }],
    select: USER_EQUIPPED_BADGE_SELECT,
  })
  const activeRecords = new Map<string, (typeof records)[number]>()
  for (const record of records) {
    if (!isUserBadgeActive(record, now)) continue
    if (!activeRecords.has(record.badgeId)) activeRecords.set(record.badgeId, record)
  }
  return { records, rows, activeRecords }
}

function summarizeBatchBadgeState(userId: string, state: BatchBadgeState) {
  const obtained = new Set(state.records.map((record) => record.badgeId)).size
  const valid = (badge: { isEnabled: boolean; isActive: boolean; isWearable: boolean }) => badge.isEnabled && badge.isActive && badge.isWearable
  const eligible = [...state.activeRecords.values()].filter((record) => valid(record.Badge)).length
  const equippedBadges: EquippedBadgeView[] = []
  const publicEquippedBadges: EquippedBadgeView[] = []
  for (const row of state.rows) {
    const ownership = state.activeRecords.get(row.badgeId)
    if (!ownership || !valid(ownership.Badge) || !valid(row.Badge)) continue
    const ownView = resolveBadgeVisibility({ viewerId: userId, ownerId: userId, badge: row.Badge, userBadge: ownership, context: 'SOCIAL' })
    const publicView = resolveBadgeVisibility({ viewerId: null, ownerId: userId, badge: row.Badge, userBadge: ownership, context: 'SOCIAL' })
    if (ownView.canSeeMetadata && ownView.canSeeOwnership) equippedBadges.push(equippedBadgeView(row, ownership))
    if (publicView.canSeeMetadata && publicView.canSeeOwnership) publicEquippedBadges.push(equippedBadgeView(row, ownership))
  }
  const equipped = equippedBadges.length
  return { ...equipmentMutationResult(equippedBadges), publicEquippedBadges, summary: {
    obtained, equipped, unequipped: obtained - equipped, eligibleUnequipped: eligible - equipped,
  } }
}

export async function getBatchBadgeEquipmentSummary(userId: string) {
  return prisma.$transaction(async (tx) => summarizeBatchBadgeState(userId, await readBatchBadgeState(tx, userId, new Date())).summary)
}

export async function applyBatchBadgeEquipment(userId: string, action: BatchBadgeAction, expectedCount: number) {
  return withBadgeBatchConflictRetry(() => prisma.$transaction(async (tx) => {
    await lockUserForMutation(tx, userId)
    const initial = await readBatchBadgeState(tx, userId, new Date())
    const activeIds = [...initial.activeRecords.keys()].sort()
    // Lock badge definitions with one deterministic statement. The result is
    // a current read, not the transaction's potentially older RR snapshot.
    const locked = activeIds.length ? await tx.$queryRaw<Array<{
      id: string; isEnabled: boolean | number; isActive: boolean | number; isWearable: boolean | number;
    }>>(Prisma.sql`SELECT id, isEnabled, isActive, isWearable FROM Badge WHERE id IN (${Prisma.join(activeIds)}) ORDER BY id LOCK IN SHARE MODE`) : []
    const lockMap = new Map(locked.map((row) => [row.id, {
      isEnabled: Boolean(row.isEnabled), isActive: Boolean(row.isActive), isWearable: Boolean(row.isWearable),
    }]))
    const ineligible = { isEnabled: false, isActive: false, isWearable: false }
    const now = new Date()
    const alive = (entry: BatchBadgeState['records'][number]) => !entry.expiresAt || entry.expiresAt > now
    // Recheck the clock after lock acquisition and never modify historical ownership here.
    const records = initial.records.filter(alive)
    const activeRecords: BatchBadgeState['activeRecords'] = new Map()
    for (const record of records) {
      if (record.status === 'ACTIVE' && !activeRecords.has(record.badgeId)) {
        activeRecords.set(record.badgeId, { ...record, Badge: lockMap.get(record.badgeId) ?? ineligible })
      }
    }
    const rowsWithLiveFlags = (rows: BatchBadgeState['rows']) => rows.map((row) => ({
      ...row, Badge: { ...row.Badge, ...(lockMap.get(row.badgeId) ?? ineligible) },
    }))
    const current = summarizeBatchBadgeState(userId, { records, rows: rowsWithLiveFlags(initial.rows), activeRecords })
    const expected = action === 'equip-all' ? current.summary.eligibleUnequipped : current.summary.equipped
    // Allow a replay after completion to resolve as a successful no-op, but
    // never silently apply a larger or different confirmation count.
    if (expected > 0 && expected !== expectedCount) return { ...current, applied: 0, countChanged: true }

    let applied = 0
    if (action === 'equip-all' && expected > 0) {
      const already = new Set(initial.rows.map((row) => row.badgeId))
      const add = [...activeRecords.values()].filter((entry) => entry.Badge.isEnabled && entry.Badge.isActive && entry.Badge.isWearable && !already.has(entry.badgeId))
        .sort((a,b) => a.obtainedAt.getTime() - b.obtainedAt.getTime() || a.badgeId.localeCompare(b.badgeId, 'en'))
      const start = (initial.rows.at(-1)?.position ?? -1) + 1
      const inserted = await tx.userEquippedBadge.createMany({
        data: add.map((record, offset) => ({ userId, badgeId: record.badgeId, position: start + offset, equippedAt: now })),
      })
      applied = inserted.count
      if (applied) await completeTask(tx, { userId, taskCode: 'FIRST_BADGE_EQUIP', periodKey: 'ALL', sourceEventId: add[0].badgeId })
    } else if (action === 'unequip-all') {
      if (initial.rows.length) await tx.userEquippedBadge.deleteMany({ where: { userId } })
      await tx.user.updateMany({ where: { id: userId, equippedBadgeId: { not: null } }, data: { equippedBadgeId: null } })
      // Count visible current equipment, not stale rows opportunistically purged.
      applied = current.summary.equipped
    }
    if (!applied) return { ...current, applied, countChanged: false }
    const rows = action === 'unequip-all' ? [] : await tx.userEquippedBadge.findMany({
      where: { userId },
      orderBy: [{ position: 'asc' }, { equippedAt: 'asc' }, { id: 'asc' }],
      select: USER_EQUIPPED_BADGE_SELECT,
    })
    return { ...summarizeBatchBadgeState(userId, { records, rows: rowsWithLiveFlags(rows), activeRecords }), applied, countChanged: false }
  }, { maxWait: 5000, timeout: 12000 }))
}

async function withBadgeBatchConflictRetry<T>(operation: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await operation() } catch (error) {
      const transient = error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || (error.code === 'P2010' && ['1213', '1205'].includes(String(error.meta?.code))))
      if (!transient || attempt === 2) throw error
    }
  }
}


export async function disableBadge(badgeId: string, enabled: boolean, actorId?: string | null) {
  return prisma.$transaction(async (tx) => {
    const badge = await tx.badge.update({ where: { id: badgeId }, data: { isEnabled: enabled, isActive: enabled }, select: { id: true, name: true } })
    if (!enabled) {
      await tx.userEquippedBadge.deleteMany({ where: { badgeId } })
      await tx.user.updateMany({ where: { equippedBadgeId: badgeId }, data: { equippedBadgeId: null } })
      await tx.userBadgeShowcase.deleteMany({ where: { badgeId } })
    }
    if (actorId) await writeBadgeAdminAction(tx, {
      actorId,
      action: enabled ? 'BADGE_ENABLE' : 'BADGE_DISABLE',
      badgeId,
      detail: { badgeName: badge.name },
    })
    return badge
  })
}

export async function deleteBadgeSafely(badgeId: string, actorId?: string | null) {
  try {
    return await prisma.$transaction(async (tx) => {
      await lockBadgeForMutation(tx, badgeId)
      const ownerCount = await tx.userBadge.count({ where: { badgeId } })
      if (ownerCount > 0) throw new BadgeServiceError('HAS_OWNERS', `该勋章已有 ${ownerCount} 位用户获得，请先停用；为保护历史记录不能直接删除`)

      const badge = await tx.badge.delete({ where: { id: badgeId }, select: { id: true, name: true } })
      if (actorId) await writeBadgeAdminAction(tx, {
        actorId,
        action: 'BADGE_DELETE',
        badgeId,
        detail: { badgeName: badge.name },
      })
      return badge
    })
  } catch (error) {
    if (error instanceof BadgeServiceError) throw error
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      throw new BadgeServiceError('NOT_FOUND', '勋章不存在')
    }
    throw error
  }
}

export const badgeAdminSelect = {
  ...BADGE_SELECT,
  acquisitionDescriptionCustomized: true,
  category: true,
  salonAssignable: true,
  musicTourId: true,
  isAutoGrant: true,
  seriesId: true,
  tierGroupCode: true,
  tierLevel: true,
  availableFrom: true,
  availableUntil: true,
  Series: { select: { id: true, code: true, name: true, description: true, sortOrder: true, isEnabled: true } },
  createdAt: true,
  updatedAt: true,
  BadgeRule: {
    select: {
      id: true,
      ruleType: true,
      operator: true,
      threshold: true,
      secondaryThreshold: true,
      configJson: true,
      isEnabled: true,
      retentionPolicy: true,
      sustainedQualification: true,
      inactiveAfterDays: true,
      revokeAfterDays: true,
      createdAt: true,
      updatedAt: true,
    },
  },
  _count: { select: { UserBadge: true } },
} as const

export const badgeAdminDisplaySelect = {
  ...badgeAdminSelect,
  PharmacyPrize: {
    where: { type: 'BADGE', enabled: true, Campaign: { status: { not: 'ENDED' } } },
    select: { id: true },
    take: 1,
  },
} as const

type DbAdminBadge = Prisma.BadgeGetPayload<{ select: typeof badgeAdminDisplaySelect }>

function resolveAdminBadgeAcquisition(badge: DbAdminBadge) {
  const generatedDescription = badge.BadgeRule
    ? generateBadgeAcquisitionDescription(badge.BadgeRule.ruleType as SupportedBadgeRuleType, badge.BadgeRule.threshold, badge.BadgeRule.configJson)
    : null
  const usesCanonicalAspirinDescription = badge.BadgeRule?.ruleType === 'CLINIC_CONSULTATION_STREAK' && !badge.acquisitionDescriptionCustomized
  return {
    ...badge,
    resolvedAcquisitionDescription: resolveBadgeAcquisitionDescription({
      storedDescription: usesCanonicalAspirinDescription ? null : badge.acquisitionDescription,
      generatedDescription,
      hasAngelGiftPrize: badge.PharmacyPrize.length > 0,
    }),
  }
}

export async function findBadgeForAdmin(badgeId: string) {
  const badge = await prisma.badge.findUnique({ where: { id: badgeId }, select: badgeAdminDisplaySelect })
  return badge ? resolveAdminBadgeAcquisition(badge) : null
}

export async function listBadgesForAdmin({ query, enabled, visibility, grantType, rarity, seriesId, tierGroupCode, availability, order, page, pageSize }: { query?: string; enabled?: boolean; visibility?: string; grantType?: string; rarity?: string; seriesId?: string; tierGroupCode?: string; availability?: string; order?: 'sortOrder' | 'ownerCount' | 'rate' | 'createdAt'; page?: number; pageSize?: number } = {}) {
  const where: Prisma.BadgeWhereInput = {}
  const normalizedQuery = query?.trim()
  if (normalizedQuery) where.OR = [{ name: { contains: normalizedQuery } }, { code: { contains: normalizedQuery } }, { slug: { contains: normalizedQuery } }]
  if (typeof enabled === 'boolean') where.isEnabled = enabled
  if (visibility === 'PUBLIC' || visibility === 'HIDDEN' || visibility === 'SECRET') where.visibility = visibility
  if (grantType === 'AUTO' || grantType === 'MANUAL' || grantType === 'EVENT') where.grantType = grantType
  if (rarity === 'COMMON' || rarity === 'RARE' || rarity === 'EPIC' || rarity === 'LEGENDARY' || rarity === 'LIMITED') where.rarity = rarity
  if (seriesId) where.seriesId = seriesId
  if (tierGroupCode) where.tierGroupCode = tierGroupCode
  if (availability === 'PERMANENT') { where.availableFrom = null; where.availableUntil = null }
  if (availability === 'UPCOMING') where.availableFrom = { gt: new Date() }
  if (availability === 'ENDED') where.availableUntil = { lte: new Date() }
  if (availability === 'AVAILABLE') where.AND = [{ OR: [
    { availableFrom: null, availableUntil: null },
    { availableFrom: null, availableUntil: { gt: new Date() } },
    { availableFrom: { lte: new Date() }, availableUntil: null },
    { availableFrom: { lte: new Date() }, availableUntil: { gt: new Date() } },
  ] }]

  const orderBy = order === 'createdAt' ? [{ createdAt: 'desc' as const }] : [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }]
  const boundedPage = Number.isSafeInteger(page) && page && page > 0 ? Math.min(10_000, page) : null
  const boundedPageSize = Number.isSafeInteger(pageSize) && pageSize && pageSize > 0 ? Math.min(30, pageSize) : null
  const badges = await prisma.badge.findMany({
    where,
    orderBy,
    ...(boundedPage && boundedPageSize ? { skip: (boundedPage - 1) * boundedPageSize, take: boundedPageSize + 1 } : {}),
    select: badgeAdminDisplaySelect,
  })
  const resolvedBadges = badges.map(resolveAdminBadgeAcquisition)
  if (order !== 'ownerCount' && order !== 'rate') return resolvedBadges
  const stats = await getBadgeOwnershipStats(resolvedBadges.map((badge) => badge.id))
  return resolvedBadges.sort((left, right) => {
    const leftValue = order === 'rate' ? stats.get(left.id)?.rate || 0 : stats.get(left.id)?.ownerCount || 0
    const rightValue = order === 'rate' ? stats.get(right.id)?.rate || 0 : stats.get(right.id)?.ownerCount || 0
    return rightValue - leftValue || left.sortOrder - right.sortOrder || left.createdAt.getTime() - right.createdAt.getTime()
  })
}

const badgeOwnerSelect = {
  id: true,
  awardedAt: true,
  obtainedAt: true,
  expiresAt: true,
  expiredAt: true,
  revokedAt: true,
  revokeReason: true,
  status: true,
  grantReason: true,
  sourceType: true,
  sourceId: true,
  User: { select: { id: true, uid: true, nickname: true, Profile: { select: { displayName: true } } } },
} satisfies Prisma.UserBadgeSelect

const badgeOwnerOrder = [{ obtainedAt: 'desc' }, { id: 'desc' }] satisfies Prisma.UserBadgeOrderByWithRelationInput[]

export async function listBadgeOwners(badgeId: string) {
  return prisma.userBadge.findMany({ where: { badgeId }, orderBy: badgeOwnerOrder, select: badgeOwnerSelect })
}

export async function pageBadgeOwners(badgeId: string, filter: { start?: Date; end?: Date; keyword: string; uid?: number; page: number }) {
  const where: Prisma.UserBadgeWhereInput = { badgeId }
  if (filter.start || filter.end) where.obtainedAt = { gte: filter.start, lt: filter.end }
  if (filter.keyword) where.User = { is: { OR: [
    { nickname: { contains: filter.keyword } },
    { Profile: { is: { displayName: { contains: filter.keyword } } } },
    ...(filter.uid === undefined ? [] : [{ uid: filter.uid }]),
  ] } }
  const pageSize = 20
  return prisma.$transaction(async (tx) => {
    const total = await tx.userBadge.count({ where })
    const page = Math.min(filter.page, Math.max(1, Math.ceil(total / pageSize)))
    const owners = await tx.userBadge.findMany({ where, orderBy: badgeOwnerOrder, select: badgeOwnerSelect, take: pageSize, skip: (page - 1) * pageSize })
    return { owners, page, pageSize, total }
  })
}

export async function findUsersForBadgeGrant(query: string) {
  const ranked = await rankAdminUsers(query.trim().slice(0, 80), { scope: 'BADGE', limit: 20, uidSource: query })
  if (!ranked.length) return []
  const users = await prisma.user.findMany({
    where: { id: { in: ranked.map(({ id }) => id) }, status: 'ACTIVE', isDeleted: false },
    select: { id: true, uid: true, nickname: true, Profile: { select: { displayName: true } } },
  })
  return orderedAdminUserResults(ranked, users)
}
