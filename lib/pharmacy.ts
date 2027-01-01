import { ANGEL_GIFT_PROBABILITY_TOTAL, parseAngelGiftProbability } from '@/lib/angel-gift-probability'
import { captureNewPharmacyRankingPeriod } from '@/lib/pharmacy-ranking-projection'
import { beginRankingTargetMutation, finishRankingTargetMutation, rankingPeriodHasStarted, type RankingTargetMutation } from '@/lib/pharmacy-ranking-target-guard'
import { randomInt, randomUUID } from 'node:crypto'
import { Prisma, type PharmacyCampaignStatus, type PharmacyDrawResultType, type PharmacyPrizeType } from '@prisma/client'
import { createAdminActionAudit, adminAuditOperations } from '@/lib/admin-audit'
import { getBadgeAvailability } from '@/lib/badge-phase2'
import { grantBadgeWithTransaction } from '@/lib/badge-service'
import { activeUserBadgeWhere } from '@/lib/badge-validity'
import { processBadgeGrantEffects } from '@/lib/badge-phase3'
import { resolveBadgeAcquisitionDescription } from '@/lib/badge-acquisition'
import { generateBadgeAcquisitionDescription, type SupportedBadgeRuleType } from '@/lib/badge-rules'
import { getBeijingDateKey, formatBeijingMonthDayTime } from '@/lib/beijing-time'
import { getShanghaiDayRange } from '@/lib/checkin'
import { calculateAvailablePharmacyDraws } from '@/lib/pharmacy-draw-options'
import { publicImageUrl } from '@/lib/images'
import { isPublicMediaProxyUrl, PUBLIC_COS_HOST, toStoredMediaUrl } from '@/lib/media-url'
import { prisma } from '@/lib/prisma'
import { existingSiteCdPreview } from '@/lib/badge-cd-existing-preview'
import { awardRegistrationFee, consumeRegistrationFee } from '@/lib/registration-fee'
import { parseBeijingDateTime } from '@/lib/registration-availability'
import { resolveVisibleAngelGiftCollection, type AngelGiftVisibleBadge } from '@/lib/angel-gift-collection'
import { advancePharmacyPityCount, parsePharmacyDrawCount, selectPharmacyPityCandidates, shouldUsePharmacyPity, type PharmacyDrawCount } from '@/lib/pharmacy-pity'
import { planPharmacyRecycleAll } from '@/lib/pharmacy-recycle'
import { isCdTier, isVisibleCdPrize, parseCdVisual, readCdVisual, type CdPrize, type CdShelfTheme, type CdTier } from '@/lib/angel-gift-cd'
import { formatBadgeCollectionNumber } from '@/lib/badge-serial-policy'

export const ANGEL_GIFT_MODULE_NAME = '天使的礼物'
export const ANGEL_GIFT_SUBTITLE = '有些药，不写在处方上。'
export const ANGEL_GIFT_BADGE_SOURCE = 'ANGEL_GIFT'
export const PHARMACY_HISTORY_PAGE_SIZE = 10
export const PHARMACY_MAX_WEIGHT = 1_000_000_000

export type PharmacyErrorCode =
  | 'INVALID_PROBABILITY'
  | 'INVALID_PROBABILITY_TOTAL'
  | 'PRIZE_POOL_CHANGED'
  | 'RANKING_TARGET_CONFIRMATION_REQUIRED'
  | 'CAMPAIGN_NOT_FOUND'
  | 'CAMPAIGN_NOT_ACTIVE'
  | 'CAMPAIGN_DRAFT'
  | 'CAMPAIGN_NOT_STARTED'
  | 'CAMPAIGN_PAUSED'
  | 'CAMPAIGN_ENDED'
  | 'CAMPAIGN_SELECTION_REQUIRED'
  | 'DAILY_LIMIT_REACHED'
  | 'TOTAL_LIMIT_REACHED'
  | 'INSUFFICIENT_POINTS'
  | 'NO_ENABLED_PRIZES'
  | 'INVALID_PRIZE_POOL'
  | 'INVALID_PRIZE'
  | 'UNSUPPORTED_PRIZE_TYPE'
  | 'INVALID_CAMPAIGN_CONFIG'
  | 'DUPLICATE_PRIZE'
  | 'RECYCLE_DISABLED'
  | 'RECYCLE_NOT_AVAILABLE'
  | 'DUPLICATE_INSUFFICIENT'
  | 'DRAW_RESULT_VOIDED'
  | 'IDEMPOTENCY_KEY_INVALID'
  | 'INVALID_DRAW_COUNT'

export class PharmacyError extends Error {
  readonly code: PharmacyErrorCode
  readonly status: number
  readonly details: Record<string, unknown>

  constructor(code: PharmacyErrorCode, message: string, status = 400, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'PharmacyError'
    this.code = code
    this.status = status
    this.details = details
  }
}

/** A P2028 after a transaction began is ambiguous and must not be reclassified. */
export function isPharmacyTransactionStartBusy(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028' &&
    /unable to start a transaction|start a transaction in the given time/i.test(error.message)
}

export type PharmacyCampaignDisplayStatus = PharmacyCampaignStatus

const CAMPAIGN_STATUS_VALUES: readonly PharmacyCampaignStatus[] = ['DRAFT', 'SCHEDULED', 'ACTIVE', 'PAUSED', 'ENDED']
const PRIZE_TYPE_VALUES: readonly PharmacyPrizeType[] = ['BADGE', 'POINTS', 'EMPTY', 'ITEM', 'COUPON', 'CUSTOM']

const rarityRank: Record<string, number> = {
  LIMITED: 5,
  LEGENDARY: 4,
  EPIC: 3,
  RARE: 2,
  COMMON: 1,
}

function isValidDate(value: Date | null | undefined): value is Date {
  return Boolean(value && !Number.isNaN(value.getTime()))
}

function positiveInteger(value: unknown, field: string, options: { nullable?: boolean; max?: number } = {}) {
  if (value === null || value === undefined || value === '') {
    if (options.nullable) return null
    throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', `${field}必须是正整数`)
  }
  const parsed = typeof value === 'number' ? value : Number(value)
  const max = options.max || Number.MAX_SAFE_INTEGER
  if (!Number.isSafeInteger(parsed) || parsed <= 0 || parsed > max) {
    throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', `${field}必须是正整数`)
  }
  return parsed
}

function booleanValue(value: unknown, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback
  if (value === true || value === 1 || value === 'true' || value === '1') return true
  if (value === false || value === 0 || value === 'false' || value === '0') return false
  return fallback
}

function nonNegativeInteger(value: unknown, field: string) {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > PHARMACY_MAX_WEIGHT) {
    throw new PharmacyError('INVALID_PRIZE', `${field}必须是 0 至 ${PHARMACY_MAX_WEIGHT} 的整数`)
  }
  return parsed
}

function parseDateInput(value: unknown, field: string, nullable = true) {
  if (value === null || value === undefined || value === '') {
    if (nullable) return null
    throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', `${field}不能为空`)
  }
  if (value instanceof Date) return isValidDate(value) ? value : null
  if (typeof value !== 'string') throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', `${field}格式不正确`)
  const normalized = value.trim()
  const beijing = parseBeijingDateTime(normalized)
  if (beijing) return beijing
  const parsed = new Date(normalized)
  if (!isValidDate(parsed)) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', `${field}格式不正确`)
  return parsed
}

function isTrustedThemeVisualUrl(value: string) {
  if (isPublicMediaProxyUrl(value)) return true
  try {
    const parsed = new URL(value)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    const hostname = parsed.hostname.toLowerCase()
    return hostname === PUBLIC_COS_HOST || /^[^.]+\.cos\.[^.]+\.myqcloud\.com$/i.test(hostname)
  } catch {
    return false
  }
}

function normalizeThemeVisualUrl(value: unknown, current?: string | null) {
  if (value === undefined) return current ?? null
  if (value === null || value === '') return null
  if (typeof value !== 'string') throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '主题视觉图必须使用站内上传后的图片地址')
  const trimmed = value.trim()
  if (!trimmed || /^(?:blob|file|data|javascript):/i.test(trimmed) || !isTrustedThemeVisualUrl(trimmed)) {
    throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '主题视觉图必须使用站内上传后的图片地址')
  }
  if (trimmed.length > 2000) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '主题视觉图地址过长')
  return toStoredMediaUrl(trimmed)
}

export function effectivePharmacyCampaignStatus(
  campaign: Pick<Prisma.PharmacyCampaignGetPayload<{ select: { status: true; startsAt: true; endsAt: true } }>, 'status' | 'startsAt' | 'endsAt'>,
  now = new Date(),
): PharmacyCampaignDisplayStatus {
  if (campaign.status === 'DRAFT' || campaign.status === 'ENDED') return campaign.status
  if (campaign.endsAt && now >= campaign.endsAt) return 'ENDED'
  if (campaign.startsAt && now < campaign.startsAt) return 'SCHEDULED'
  if (campaign.status === 'PAUSED') return 'PAUSED'
  return 'ACTIVE'
}

export type PharmacyCampaignResolverInput = {
  id?: string
  status: PharmacyCampaignStatus
  startsAt: Date | null
  endsAt: Date | null
  createdAt?: Date
}

export type PharmacyCampaignSelection<T extends PharmacyCampaignResolverInput> = {
  campaigns: T[]
  activeCampaigns: T[]
  upcomingCampaigns: T[]
  pausedCampaigns: T[]
  endedCampaigns: T[]
  activeCampaign: T | null
  upcomingCampaign: T | null
}

/**
 * PharmacyCampaign.status is the persisted publication gate: DRAFT is not
 * public, while the effective current/upcoming state is derived from time.
 * Keeping this resolver pure lets page reads and write transactions share the
 * exact same campaign selection rules.
 */
export function resolvePharmacyCampaigns<T extends PharmacyCampaignResolverInput>(campaigns: readonly T[], now = new Date()): PharmacyCampaignSelection<T> {
  const published = campaigns.filter((campaign) => campaign.status !== 'DRAFT')
  const activeCandidates = published.filter((campaign) => effectivePharmacyCampaignStatus(campaign, now) === 'ACTIVE')
  const upcomingCandidates = published.filter((campaign) => effectivePharmacyCampaignStatus(campaign, now) === 'SCHEDULED')
  const pausedCandidates = published.filter((campaign) => effectivePharmacyCampaignStatus(campaign, now) === 'PAUSED')
  const endedCandidates = published.filter((campaign) => effectivePharmacyCampaignStatus(campaign, now) === 'ENDED')
  const startTime = (campaign: T) => campaign.startsAt?.getTime() ?? Number.NEGATIVE_INFINITY
  const createdTime = (campaign: T) => campaign.createdAt?.getTime() ?? Number.NEGATIVE_INFINITY
  const id = (campaign: T) => campaign.id || ''

  const activeCampaigns = [...activeCandidates].sort((left, right) => startTime(right) - startTime(left) || createdTime(right) - createdTime(left) || id(right).localeCompare(id(left)))
  const upcomingCampaigns = [...upcomingCandidates].sort((left, right) => startTime(left) - startTime(right) || createdTime(left) - createdTime(right) || id(left).localeCompare(id(right)))
  const pausedCampaigns = [...pausedCandidates].sort((left, right) => createdTime(right) - createdTime(left) || id(right).localeCompare(id(left)))
  const endedCampaigns = [...endedCandidates].sort((left, right) => createdTime(right) - createdTime(left) || id(right).localeCompare(id(left)))
  return {
    campaigns: [...activeCampaigns, ...upcomingCampaigns, ...pausedCampaigns, ...endedCampaigns],
    activeCampaigns,
    upcomingCampaigns,
    pausedCampaigns,
    endedCampaigns,
    activeCampaign: activeCampaigns[0] || null,
    upcomingCampaign: upcomingCampaigns[0] || null,
  }
}

export function selectPharmacyCampaign<T extends PharmacyCampaignResolverInput>(
  selection: PharmacyCampaignSelection<T>,
  requestedCampaignId?: string | null,
): T | null {
  if (requestedCampaignId) return selection.campaigns.find((campaign) => campaign.id === requestedCampaignId) || null
  return selection.activeCampaigns[0] || selection.upcomingCampaigns[0] || selection.pausedCampaigns[0] || selection.endedCampaigns[0] || null
}

export function normalizePharmacyCampaignInput(
  value: Record<string, unknown>,
  current?: Partial<{
    title: string
    subtitle: string | null
    description: string | null
    status: PharmacyCampaignStatus
    startsAt: Date | null
    endsAt: Date | null
    drawCost: number
    duplicateRecycleEnabled: boolean
    duplicateRecycleRequired: number | null
    duplicateRecycleReward: number | null
    recycleAfterEndEnabled: boolean
    probabilityPublic: boolean
    dailyDrawLimit: number | null
    totalDrawLimit: number | null
    visualUrl: string | null
    collectionRewardBadgeId: string | null
    pityEnabled: boolean
    pityThreshold: number | null
    pityIncludeHidden: boolean
  }>,
) {
  const get = (key: string) => Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined
  const title = String(get('title') ?? current?.title ?? '').trim().slice(0, 191)
  if (!title) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '请填写主题名称')
  const subtitleValue = get('subtitle') ?? current?.subtitle ?? null
  const descriptionValue = get('description') ?? current?.description ?? null
  const statusValue = get('status') ?? current?.status ?? 'DRAFT'
  if (!CAMPAIGN_STATUS_VALUES.includes(statusValue as PharmacyCampaignStatus)) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '主题状态不正确')
  const startsAt = get('startsAt') === undefined ? current?.startsAt ?? null : parseDateInput(get('startsAt'), '开始时间')
  const endsAt = get('endsAt') === undefined ? current?.endsAt ?? null : parseDateInput(get('endsAt'), '结束时间')
  if (startsAt && endsAt && endsAt <= startsAt) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '结束时间必须晚于开始时间')
  if (statusValue === 'SCHEDULED' && !startsAt) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '待开始的主题必须设置开始时间')
  if ((statusValue === 'SCHEDULED' || statusValue === 'ACTIVE') && !endsAt) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '进行中的主题必须设置结束时间')
  const drawCost = get('drawCost') === undefined ? current?.drawCost : positiveInteger(get('drawCost'), '执药费用')
  if (!drawCost) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '执药费用必须是正整数')
  const duplicateRecycleEnabled = get('duplicateRecycleEnabled') === undefined ? Boolean(current?.duplicateRecycleEnabled) : booleanValue(get('duplicateRecycleEnabled'))
  const duplicateRecycleRequired = get('duplicateRecycleRequired') === undefined
    ? current?.duplicateRecycleRequired ?? null
    : positiveInteger(get('duplicateRecycleRequired'), '余药回收所需数量', { nullable: true })
  const duplicateRecycleReward = get('duplicateRecycleReward') === undefined
    ? current?.duplicateRecycleReward ?? null
    : positiveInteger(get('duplicateRecycleReward'), '余药回收奖励', { nullable: true })
  if (duplicateRecycleEnabled && (!duplicateRecycleRequired || !duplicateRecycleReward)) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '启用余药回收后必须设置所需数量和奖励')
  const dailyDrawLimit = get('dailyDrawLimit') === undefined ? current?.dailyDrawLimit ?? null : positiveInteger(get('dailyDrawLimit'), '每日执药次数限制', { nullable: true })
  const totalDrawLimit = get('totalDrawLimit') === undefined ? current?.totalDrawLimit ?? null : positiveInteger(get('totalDrawLimit'), '主题总执药次数限制', { nullable: true })
  const visualUrl = normalizeThemeVisualUrl(get('visualUrl'), current?.visualUrl)
  const collectionRewardBadgeIdValue = get('collectionRewardBadgeId') === undefined ? current?.collectionRewardBadgeId ?? null : get('collectionRewardBadgeId')
  const collectionRewardBadgeId = collectionRewardBadgeIdValue === null || collectionRewardBadgeIdValue === undefined || collectionRewardBadgeIdValue === ''
    ? null
    : typeof collectionRewardBadgeIdValue === 'string' && collectionRewardBadgeIdValue.trim().length <= 191
      ? collectionRewardBadgeIdValue.trim()
      : (() => { throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '全收集奖励勋章标识无效') })()
  const pityEnabled = get('pityEnabled') === undefined ? Boolean(current?.pityEnabled) : booleanValue(get('pityEnabled'))
  const pityThreshold = get('pityThreshold') === undefined
    ? current?.pityThreshold ?? null
    : positiveInteger(get('pityThreshold'), '保底次数', { nullable: true, max: 1_000_000 })
  const pityIncludeHidden = get('pityIncludeHidden') === undefined ? Boolean(current?.pityIncludeHidden) : booleanValue(get('pityIncludeHidden'))
  if (pityEnabled && !pityThreshold) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '启用保底后必须设置保底次数')
  return {
    title,
    subtitle: typeof subtitleValue === 'string' && subtitleValue.trim() ? subtitleValue.trim().slice(0, 300) : null,
    description: typeof descriptionValue === 'string' && descriptionValue.trim() ? descriptionValue.trim().slice(0, 10000) : null,
    status: statusValue as PharmacyCampaignStatus,
    startsAt,
    endsAt,
    drawCost,
    duplicateRecycleEnabled,
    duplicateRecycleRequired,
    duplicateRecycleReward,
    recycleAfterEndEnabled: get('recycleAfterEndEnabled') === undefined ? current?.recycleAfterEndEnabled ?? true : booleanValue(get('recycleAfterEndEnabled')),
    probabilityPublic: get('probabilityPublic') === undefined ? current?.probabilityPublic ?? false : booleanValue(get('probabilityPublic')),
    dailyDrawLimit,
    totalDrawLimit,
    visualUrl,
    collectionRewardBadgeId,
    pityEnabled,
    pityThreshold,
    pityIncludeHidden,
  }
}

export function calculatePharmacyProbability(weight: number, totalWeight: number) {
  if (!Number.isSafeInteger(weight) || weight < 0 || !Number.isSafeInteger(totalWeight) || totalWeight <= 0) return 0
  return (weight / totalWeight) * 100
}

export function chooseWeightedPharmacyPrize<T extends { weight: number }>(prizes: readonly T[], roll: number): T {
  const totalWeight = prizes.reduce((total, prize) => total + prize.weight, 0)
  if (!prizes.length || totalWeight <= 0) throw new PharmacyError('INVALID_PRIZE_POOL', '奖池配置异常')
  if (!Number.isSafeInteger(roll) || roll < 0 || roll >= totalWeight) throw new RangeError('PHARMACY_ROLL_OUT_OF_RANGE')
  let cursor = 0
  for (const prize of prizes) {
    cursor += prize.weight
    if (roll < cursor) return prize
  }
  return prizes[prizes.length - 1]
}

function decimalToNumber(value: unknown) {
  if (typeof value === 'number') return value
  if (typeof value === 'string') return Number(value)
  if (value && typeof value === 'object' && 'toString' in value) return Number(String(value))
  return 0
}

const drawSelect = {
  id: true,
  userId: true,
  campaignId: true,
  prizeId: true,
  idempotencyKey: true,
  voidedAt: true,
  drawAt: true,
  campaignTitle: true,
  drawCost: true,
  prizeType: true,
  prizeName: true,
  badgeId: true,
  badgeName: true,
  badgeIconUrl: true,
  badgeMotion: true,
  badgeSerial: true,
  animationRarity: true,
  isHiddenBadge: true,
  Prize: { select: { type: true, isHidden: true, badgeId: true } },
  rarity: true,
  rewardAmount: true,
  configuredWeight: true,
  calculatedProbability: true,
  resultType: true,
  isNewBadge: true,
  isDuplicate: true,
  isPity: true,
  duplicateQuantity: true,
  balanceBefore: true,
  balanceAfter: true,
  createdAt: true,
} as const

type DrawRow = Prisma.PharmacyDrawGetPayload<{ select: typeof drawSelect }>

export type PharmacyDrawView = {
  playbackPrizeId?: string
  id: string
  campaignId: string
  campaignTitle: string
  drawCost: number
  prizeType: PharmacyPrizeType
  prizeName: string
  badge: { id: string; name: string; imageUrl: string | null; rarity: string | null; motion?: boolean; serial?: string | null } | null
  animationRarity?: CdTier
  isHiddenBadge?: boolean
  rewardAmount: number | null
  configuredWeight: number
  calculatedProbability: number
  resultType: PharmacyDrawResultType
  isNewBadge: boolean
  isDuplicate: boolean
  duplicateQuantity: number
  balanceBefore: number
  balanceAfter: number
  drawAt: string
}

function drawIsHiddenBadge(row: DrawRow): boolean | undefined {
  if (row.prizeType !== 'BADGE' || !row.badgeId) return undefined
  // New draws preserve the flag at commit. Historical draws can only use the
  // exact linked prize if it still represents the same badge and type.
  return row.isHiddenBadge ?? (
    row.Prize?.type === 'BADGE' && row.Prize.badgeId === row.badgeId
      ? row.Prize.isHidden
      : undefined
  )
}

function serializeDraw(row: DrawRow): PharmacyDrawView {
  return {
    id: row.id,
    campaignId: row.campaignId,
    playbackPrizeId: row.prizeId ?? undefined,
    campaignTitle: row.campaignTitle,
    drawCost: row.drawCost,
    prizeType: row.prizeType,
    prizeName: row.prizeName,
    badge: row.badgeId && row.badgeName ? { id: row.badgeId, name: row.badgeName, imageUrl: publicImageUrl(row.badgeIconUrl), rarity: row.rarity, motion: row.badgeMotion, serial: row.badgeSerial } : null,
    animationRarity: isCdTier(row.animationRarity) ? row.animationRarity : 'white',
    isHiddenBadge: drawIsHiddenBadge(row),
    rewardAmount: row.rewardAmount,
    configuredWeight: row.configuredWeight,
    calculatedProbability: decimalToNumber(row.calculatedProbability),
    resultType: row.resultType,
    isNewBadge: row.isNewBadge,
    isDuplicate: row.isDuplicate,
    duplicateQuantity: row.duplicateQuantity,
    balanceBefore: row.balanceBefore,
    balanceAfter: row.balanceAfter,
    drawAt: row.drawAt.toISOString(),
  }
}

type PrizeRow = Prisma.PharmacyPrizeGetPayload<{
  select: {
    id: true
    campaignId: true
    type: true
    name: true
    quantity: true
    rewardAmount: true
    weight: true
    enabled: true
    isHidden: true
    sortOrder: true
    badgeId: true
    Badge: { select: { id: true; name: true; iconUrl: true; rarity: true; visibility: true; isEnabled: true; isActive: true; availableFrom: true; availableUntil: true; sortOrder: true; motionAssetId: true; description: true; Series: { select: { name: true } }; serialEdition: { select: { enabled: true; digits: true; kind: true; total: true } } } }
  }
}>

const prizeSelect = {
  id: true,
  campaignId: true,
  type: true,
  name: true,
  quantity: true,
  rewardAmount: true,
  weight: true,
  enabled: true,
  isHidden: true,
  sortOrder: true,
  badgeId: true,
  Badge: { select: { id: true, name: true, iconUrl: true, rarity: true, visibility: true, isEnabled: true, isActive: true, availableFrom: true, availableUntil: true, sortOrder: true, motionAssetId: true, description: true, Series: { select: { name: true } }, serialEdition: { select: { enabled: true, digits: true, kind: true, total: true } } } },
} as const

function usableBadge(prize: PrizeRow) {
  const badge = prize.Badge
  if (prize.type !== 'BADGE' || !prize.badgeId || !badge || !badge.isEnabled || !badge.isActive) return false
  const availability = getBadgeAvailability(badge)
  return availability === 'PERMANENT' || availability === 'AVAILABLE'
}

function validatePrizeForDraw(prize: PrizeRow) {
  if (prize.type === 'BADGE' && !usableBadge(prize)) throw new PharmacyError('INVALID_PRIZE_POOL', '奖池中存在不可用的勋章奖品')
  if (prize.type === 'POINTS' && (!prize.rewardAmount || prize.rewardAmount <= 0)) throw new PharmacyError('INVALID_PRIZE_POOL', '挂号费奖品配置异常')
  if (prize.type !== 'BADGE' && prize.type !== 'POINTS') throw new PharmacyError('UNSUPPORTED_PRIZE_TYPE', '当前奖池包含暂未开放的奖品类型')
  if (prize.weight <= 0) throw new PharmacyError('INVALID_PRIZE_POOL', '启用奖品权重必须大于 0')
}

async function getEnabledPrizePool(db: Prisma.TransactionClient | typeof prisma, campaignId: string) {
  try {
    const prizes = await db.pharmacyPrize.findMany({
      where: { campaignId, enabled: true },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
      select: prizeSelect,
    })
    if (!prizes.length) throw new PharmacyError('NO_ENABLED_PRIZES', '当前主题没有启用奖品')
    const unsupported = prizes.find((prize) => !['BADGE', 'POINTS'].includes(prize.type))
    if (unsupported) throw new PharmacyError('UNSUPPORTED_PRIZE_TYPE', '当前奖池包含暂未开放的奖品类型')
    if (prizes.some((prize) => prize.weight <= 0)) throw new PharmacyError('INVALID_PRIZE_POOL', '奖池配置异常：启用奖品权重必须大于 0')
    const weighted = prizes
    if (!weighted.length) throw new PharmacyError('INVALID_PRIZE_POOL', '奖池配置异常：启用奖品总权重必须大于 0')
    weighted.forEach(validatePrizeForDraw)
    const totalWeight = weighted.reduce((total, prize) => total + prize.weight, 0)
    if (!Number.isSafeInteger(totalWeight) || totalWeight <= 0) throw new PharmacyError('INVALID_PRIZE_POOL', '奖池配置异常')
    return { prizes: weighted, totalWeight }
  } catch (error) {
    if (error instanceof PharmacyError) console.error('[angel-gift.prize-pool]', { campaignId, code: error.code, message: error.message })
    throw error
  }
}

export async function validatePharmacyPrizePool(campaignId: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  return getEnabledPrizePool(db, campaignId)
}

function prizeDisplayName(prize: PrizeRow) {
  if (prize.type === 'POINTS') return prize.name?.trim() || `+${prize.rewardAmount || 0} 挂号费`
  return prize.name?.trim() || prize.Badge?.name || '未命名奖品'
}

async function lockUser(db: Prisma.TransactionClient, userId: string) {
  const rows = await db.$queryRaw<Array<{ id: string; points: number }>>`
    SELECT \`id\`, \`points\` FROM \`User\` WHERE \`id\` = ${userId} FOR UPDATE
  `
  const user = rows[0]
  if (!user) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '用户不存在', 404)
  return user
}

async function lockCampaign(db: Prisma.TransactionClient, campaignId: string) {
  await db.$queryRaw<Array<{ id: string }>>`
    SELECT \`id\` FROM \`PharmacyCampaign\` WHERE \`id\` = ${campaignId} FOR UPDATE
  `
}

async function resolveLegacyRecycleCampaignId(db: Prisma.TransactionClient, now: Date) {
  const rows = await db.pharmacyCampaign.findMany({
    where: { status: { in: ['SCHEDULED', 'ACTIVE', 'PAUSED'] } },
    select: { id: true, status: true, startsAt: true, endsAt: true, createdAt: true },
  })
  const activeCampaigns = resolvePharmacyCampaigns(rows, now).activeCampaigns
  if (activeCampaigns.length > 1) throw new PharmacyError('CAMPAIGN_SELECTION_REQUIRED', '请选择要回收余药的主题', 409)
  return activeCampaigns[0]?.id || null
}

function assertCampaignAllowsDraw(campaign: { status: PharmacyCampaignStatus; startsAt: Date | null; endsAt: Date | null }, now: Date) {
  const status = effectivePharmacyCampaignStatus(campaign, now)
  if (status === 'DRAFT') throw new PharmacyError('CAMPAIGN_DRAFT', '该主题还在准备中')
  if (status === 'SCHEDULED') throw new PharmacyError('CAMPAIGN_NOT_STARTED', '主题尚未开始')
  if (status === 'PAUSED') throw new PharmacyError('CAMPAIGN_PAUSED', '药房暂时停诊')
  if (status === 'ENDED') throw new PharmacyError('CAMPAIGN_ENDED', '该主题已经结束')
}

function assertCampaignAllowsRecycle(campaign: { status: PharmacyCampaignStatus; startsAt: Date | null; endsAt: Date | null; duplicateRecycleEnabled: boolean; recycleAfterEndEnabled: boolean }, now: Date) {
  if (!campaign.duplicateRecycleEnabled) throw new PharmacyError('RECYCLE_DISABLED', '当前主题未开启余药回收')
  const status = effectivePharmacyCampaignStatus(campaign, now)
  if (status === 'DRAFT' || status === 'SCHEDULED') throw new PharmacyError('RECYCLE_NOT_AVAILABLE', '余药回收尚未开放')
  if (status === 'ENDED' && !campaign.recycleAfterEndEnabled) throw new PharmacyError('RECYCLE_NOT_AVAILABLE', '主题结束后不再回收余药')
}

async function getDuplicateTotal(userId: string, campaignId: string) {
  const aggregate = await prisma.pharmacyDuplicateInventory.aggregate({
    where: { userId, campaignId },
    _sum: { quantity: true },
  })
  return aggregate._sum.quantity || 0
}

export type PharmacyDrawResult = {
  ok: true
  duplicateRequest: boolean
  draw: PharmacyDrawView
  balance: number
  duplicateTotal: number
  duplicateRequired: number | null
}

export type PharmacyDrawBatchResult = {
  ok: true
  duplicateRequest: boolean
  draws: PharmacyDrawView[]
  balance: number
  duplicateTotal: number
  duplicateRequired: number | null
}

function batchIdempotencyKeys(baseKey: string, drawCount: PharmacyDrawCount) {
  return Array.from({ length: drawCount }, (_, index) => index === 0 ? baseKey : `${baseKey}:${index}`)
}

async function getActiveOwnedBadgeIds(tx: Prisma.TransactionClient, userId: string, badgeIds: readonly string[], now: Date) {
  if (!badgeIds.length) return new Set<string>()
  const rows = await tx.userBadge.findMany({ where: { userId, badgeId: { in: [...new Set(badgeIds)] }, ...activeUserBadgeWhere(now) }, select: { badgeId: true } })
  return new Set(rows.map((row) => row.badgeId))
}

export async function executePharmacyDraws(input: { userId: string; campaignId: string; idempotencyKey: string; drawCount: unknown; now?: Date }): Promise<PharmacyDrawBatchResult> {
  const campaignId = input.campaignId.trim()
  const idempotencyKey = input.idempotencyKey.trim()
  const drawCount = parsePharmacyDrawCount(input.drawCount)
  if (!drawCount) throw new PharmacyError('INVALID_DRAW_COUNT', '一次只能执药 1、5 或 10 次')
  if (!campaignId || !idempotencyKey || idempotencyKey.length > 191) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '执药请求标识不正确')
  const keys = batchIdempotencyKeys(idempotencyKey, drawCount)
  if (keys.some((key) => key.length > 191)) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '执药请求标识过长')
  const allKeys = batchIdempotencyKeys(idempotencyKey, 10)
  const now = input.now || new Date()
  const badgeGrantsForEffects: Array<{ badgeId: string; recordId: string }> = []

  const outcome = await prisma.$transaction(async (tx) => {
    const lockedUser = await lockUser(tx, input.userId)
    const existingRows = await tx.pharmacyDraw.findMany({ where: { userId: input.userId, idempotencyKey: { in: allKeys } }, select: drawSelect })
    if (existingRows.length) {
      if (existingRows.some(row => row.voidedAt)) {
        const expected = new Set(keys)
        if (existingRows.length === drawCount && existingRows.every(row => row.voidedAt && row.campaignId === campaignId && expected.has(row.idempotencyKey))) throw new PharmacyError('DRAW_RESULT_VOIDED', '该次执药已撤销并退款，请重新选择执药。', 409)
        throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '执药请求与原记录不一致，请核对。', 409)
      }
      if (existingRows.some((row) => row.campaignId !== campaignId)) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '该执药请求标识已经用于其他主题', 409)
      const expected = new Set(keys)
      if (existingRows.length !== drawCount || existingRows.some((row) => !expected.has(row.idempotencyKey))) {
        throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '该执药请求标识已经用于其他次数的执药', 409)
      }
      const orderedRows = keys.map((key) => existingRows.find((row) => row.idempotencyKey === key)).filter((row): row is DrawRow => Boolean(row))
      const campaign = await tx.pharmacyCampaign.findUnique({ where: { id: orderedRows[0]?.campaignId }, select: { duplicateRecycleRequired: true } })
      return { rows: orderedRows, duplicateRequest: true, balance: orderedRows[orderedRows.length - 1]?.balanceAfter ?? lockedUser.points, duplicateRequired: campaign?.duplicateRecycleRequired ?? null, campaignId: orderedRows[0]?.campaignId || campaignId }
    }

    await lockCampaign(tx, campaignId)
    const campaign = await tx.pharmacyCampaign.findUnique({ where: { id: campaignId } })
    if (!campaign) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在', 404)
    assertCampaignAllowsDraw(campaign, now)
    const pool = await getEnabledPrizePool(tx, campaign.id)
    const cdVisual = readCdVisual(campaign.cdVisual)
    const dateKey = getBeijingDateKey(now)
    const { start, end } = getShanghaiDayRange(now)
    // The ordered capture is dark until its additive schema and history pipeline are ready.
    // Existing user/campaign locks serialize count and result insertion, including across devices.
    const rankingCapture = process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED === '1'
    if (rankingCapture && await captureNewPharmacyRankingPeriod(tx, campaign) === 'SEALED') throw new PharmacyError('CAMPAIGN_ENDED', '该主题已经结束', 409)
    const [todayCount, totalCount] = await Promise.all([
      campaign.dailyDrawLimit === null ? Promise.resolve(0) : tx.pharmacyDraw.count({ where: { voidedAt: null, userId: input.userId, campaignId: campaign.id, drawAt: { gte: start, lt: end } } }),
      campaign.totalDrawLimit === null && !rankingCapture ? Promise.resolve(0) : tx.pharmacyDraw.count({ where: { voidedAt: null, userId: input.userId, campaignId: campaign.id } }),
    ])
    if (campaign.dailyDrawLimit !== null && todayCount + drawCount > campaign.dailyDrawLimit) throw new PharmacyError('DAILY_LIMIT_REACHED', '今日剩余执药次数不足，无法完成本次执药。', 409, { current: todayCount, requested: drawCount, limit: campaign.dailyDrawLimit, dateKey })
    if (campaign.totalDrawLimit !== null && totalCount + drawCount > campaign.totalDrawLimit) throw new PharmacyError('TOTAL_LIMIT_REACHED', '本期剩余执药次数不足，无法完成本次执药。', 409, { current: totalCount, requested: drawCount, limit: campaign.totalDrawLimit })
    const batchCost = campaign.drawCost * drawCount
    if (!Number.isSafeInteger(batchCost) || lockedUser.points < batchCost) throw new PharmacyError('INSUFFICIENT_POINTS', `挂号费不够，无法完成 ${drawCount} 次执药。`, 409, { balance: lockedUser.points, required: batchCost, requested: drawCount })

    const state = await tx.pharmacyUserCampaignState.findUnique({ where: { userId_campaignId: { userId: input.userId, campaignId: campaign.id } }, select: { pityCount: true } })
    let pityCount = Math.max(0, state?.pityCount || 0)
    let currentBalance = lockedUser.points
    const rows: DrawRow[] = []
    const badgeIds = pool.prizes.filter((prize) => prize.type === 'BADGE' && prize.badgeId).map((prize) => prize.badgeId as string)

    for (let index = 0; index < drawCount; index += 1) {
      const activeOwnedBadgeIds = await getActiveOwnedBadgeIds(tx, input.userId, badgeIds, now)
      const candidates = selectPharmacyPityCandidates(pool.prizes, activeOwnedBadgeIds, campaign.pityIncludeHidden, campaign.collectionRewardBadgeId)
      const usePity = shouldUsePharmacyPity({ enabled: campaign.pityEnabled, threshold: campaign.pityThreshold, pityCount, candidateCount: candidates.length })
      const selectedPool = usePity ? candidates : pool.prizes
      const selectionTotalWeight = selectedPool.reduce((total, prize) => total + prize.weight, 0)
      const roll = usePity ? randomInt(selectionTotalWeight) : randomInt(pool.totalWeight)
      const selected = usePity
        ? chooseWeightedPharmacyPrize(selectedPool, roll)
        : chooseWeightedPharmacyPrize(pool.prizes, roll)
      const selectedName = prizeDisplayName(selected)
      const probability = calculatePharmacyProbability(selected.weight, pool.totalWeight)
      const drawId = randomUUID()
      const isBadge = selected.type === 'BADGE'
      const predictedDuplicate = isBadge && selected.badgeId ? activeOwnedBadgeIds.has(selected.badgeId) : false
      const resultType: PharmacyDrawResultType = isBadge ? (predictedDuplicate ? 'BADGE_DUPLICATE' : 'BADGE_NEW') : 'POINTS_REWARD'
      const expectedReward = selected.type === 'POINTS' ? selected.rewardAmount || 0 : 0

      await tx.pharmacyDraw.create({
        data: {
          id: drawId,
          userId: input.userId,
          campaignId: campaign.id,
          prizeId: selected.id,
          idempotencyKey: keys[index],
          ...(rankingCapture ? { rankingOrdinal: totalCount + index + 1 } : {}),
          drawAt: now,
          campaignTitle: campaign.title,
          drawCost: campaign.drawCost,
          prizeType: selected.type,
          prizeName: selectedName,
          badgeId: selected.Badge?.id || null,
          badgeName: selected.Badge?.name || null,
          badgeIconUrl: selected.Badge?.iconUrl || null,
          rarity: selected.Badge?.rarity || null,
          badgeMotion: Boolean(selected.Badge?.motionAssetId),
          animationRarity: cdVisual.sleeves[selected.id]?.rarity ?? 'white',
          isHiddenBadge: isBadge ? selected.isHidden : null,
          rewardAmount: selected.type === 'POINTS' ? expectedReward : null,
          configuredWeight: selected.weight,
          calculatedProbability: probability.toFixed(6),
          resultType,
          isPity: usePity,
          isNewBadge: isBadge && !predictedDuplicate,
          isDuplicate: isBadge && predictedDuplicate,
          duplicateQuantity: isBadge && predictedDuplicate ? 1 : 0,
          balanceBefore: currentBalance,
          balanceAfter: currentBalance - campaign.drawCost + expectedReward,
          createdAt: now,
        },
      })

      const consumed = await consumeRegistrationFee(tx, { userId: input.userId, amount: campaign.drawCost, action: 'PHARMACY_DRAW_COST', reason: `「${campaign.title}」执药`, businessKey: `pharmacy:draw:${drawId}:cost`, pharmacyDrawId: drawId, now })
      let finalBalance = consumed.totalPoints
      let isNewBadge = false
      let badgeSerial: string | null = null
      let isDuplicate = false
      let resultTypeFinal: PharmacyDrawResultType = resultType
      if (selected.type === 'BADGE' && selected.badgeId) {
        const granted = await grantBadgeWithTransaction(tx, { userId: input.userId, badgeId: selected.badgeId, sourceType: ANGEL_GIFT_BADGE_SOURCE, sourceId: drawId, grantKey: `pharmacy-draw:${drawId}`, grantReason: `于「${ANGEL_GIFT_MODULE_NAME}」主题「${campaign.title}」执药获得`, obtainedAt: now, deferPhase3Effects: true })
        // An unavailable serial is a denied grant, never a duplicate collectible.
        if (granted.skipped || (!granted.created && !granted.alreadyOwned)) {
          throw new PharmacyError('INVALID_PRIZE_POOL', '本次勋章暂不能发放，未扣除挂号费。', 409)
        }
        isNewBadge = granted.created
        const edition = selected.Badge?.serialEdition
        if (granted.created && granted.recordId && edition?.enabled) {
          const slot = await tx.badgeSerialSlot.findUnique({ where: { currentUserBadgeId: granted.recordId }, select: { serial: true } })
          if (slot) badgeSerial = formatBadgeCollectionNumber(slot.serial, edition.digits, edition.kind === 'LIMITED' ? edition.total : null)
        }
        isDuplicate = !granted.created
        resultTypeFinal = isNewBadge ? 'BADGE_NEW' : 'BADGE_DUPLICATE'
        if (isDuplicate) await tx.pharmacyDuplicateInventory.upsert({ where: { userId_campaignId_sourceBadgeId: { userId: input.userId, campaignId: campaign.id, sourceBadgeId: selected.badgeId } }, update: { quantity: { increment: 1 } }, create: { userId: input.userId, campaignId: campaign.id, sourceBadgeId: selected.badgeId, quantity: 1, createdAt: now, updatedAt: now } })
        if (granted.created) badgeGrantsForEffects.push({ badgeId: granted.badgeId, recordId: granted.recordId })
        if (granted.derivedGrants?.length) badgeGrantsForEffects.push(...granted.derivedGrants)
      } else if (selected.type === 'POINTS') {
        const rewarded = await awardRegistrationFee(tx, { userId: input.userId, requestedAmount: expectedReward, action: 'PHARMACY_PRIZE_REWARD', reason: `「${campaign.title}」药房找零`, businessKey: `pharmacy:draw:${drawId}:reward`, pharmacyDrawId: drawId, now })
        finalBalance = rewarded.totalPoints
      }

      const updated = await tx.pharmacyDraw.update({ where: { id: drawId }, data: { resultType: resultTypeFinal, isNewBadge, isDuplicate, badgeSerial, duplicateQuantity: isDuplicate ? 1 : 0, balanceAfter: finalBalance }, select: drawSelect })
      rows.push(updated)
      currentBalance = finalBalance
      pityCount = advancePharmacyPityCount(pityCount, usePity)
    }

    if (campaign.pityEnabled || state) {
      await tx.pharmacyUserCampaignState.upsert({ where: { userId_campaignId: { userId: input.userId, campaignId: campaign.id } }, update: { pityCount }, create: { userId: input.userId, campaignId: campaign.id, pityCount } })
    }
    // Insert only after every original result/ledger/grant has succeeded. Rollbacks and retries
    // cannot publish an event. The async projector must claim this event idempotently.
    if (rankingCapture) await tx.pharmacyRankingDrawBatch.create({ data: {
      userId: input.userId, campaignId: campaign.id, firstOrdinal: totalCount + 1,
      drawCount, drawIds: rows.map(row => row.id),
    } })
    return { rows, duplicateRequest: false, balance: currentBalance, duplicateRequired: campaign.duplicateRecycleRequired, campaignId: campaign.id }
  }, { maxWait: 12000, timeout: 30000 })

  if (!outcome.duplicateRequest && badgeGrantsForEffects.length) {
    try {
      await processBadgeGrantEffects({ userId: input.userId, grants: badgeGrantsForEffects })
    } catch (error) {
      console.error('[pharmacy.badge-effects]', { userId: input.userId, drawIds: outcome.rows.map((row) => row.id), error })
    }
  }
  const duplicateTotal = await getDuplicateTotal(input.userId, outcome.campaignId)
  return { ok: true, duplicateRequest: outcome.duplicateRequest, draws: outcome.rows.map(serializeDraw), balance: outcome.balance, duplicateTotal, duplicateRequired: outcome.duplicateRequired }
}

// This lookup never reaches selection, reservation, award or charge code.
export async function readCommittedPharmacyDraw(input: { userId: string; campaignId: string; idempotencyKey: string; drawCount: unknown }): Promise<PharmacyDrawBatchResult | null> {
  const { userId, campaignId } = input
  const idempotencyKey = input.idempotencyKey.trim()
  const count = parsePharmacyDrawCount(input.drawCount)
  if (!count || !campaignId || !idempotencyKey || idempotencyKey.length > 189) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '执药请求标识不正确')
  const keys = batchIdempotencyKeys(idempotencyKey, count)
  const rows = await prisma.pharmacyDraw.findMany({ where: { userId, idempotencyKey: { in: batchIdempotencyKeys(idempotencyKey, 10) } }, select: drawSelect })
  if (!rows.length) return null
  if (rows.some(row => row.voidedAt)) {
    const expected = new Set(keys)
    if (rows.length === count && rows.every(row => row.voidedAt && row.campaignId === campaignId && expected.has(row.idempotencyKey))) throw new PharmacyError('DRAW_RESULT_VOIDED', '该次执药已撤销并退款，请重新选择执药。', 409)
    throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '执药请求与原记录不一致，请核对。', 409)
  }
  const byKey = new Map(rows.map((row) => [row.idempotencyKey, row]))
  if (rows.length !== count || keys.some((key) => byKey.get(key)?.campaignId !== campaignId)) {
    throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '本次执药编号已用于其他场次或次数', 409)
  }
  const [campaign, duplicateTotal] = await Promise.all([
    prisma.pharmacyCampaign.findUnique({ where: { id: campaignId }, select: { duplicateRecycleRequired: true } }),
    getDuplicateTotal(userId, campaignId),
  ])
  const draws = keys.map((key) => serializeDraw(byKey.get(key)!))
  return { ok: true, duplicateRequest: true, draws, balance: draws[draws.length - 1].balanceAfter, duplicateTotal, duplicateRequired: campaign?.duplicateRecycleRequired ?? null }
}

export async function executePharmacyDraw(input: { userId: string; campaignId: string; idempotencyKey: string; now?: Date }): Promise<PharmacyDrawResult> {
  const result = await executePharmacyDraws({ ...input, drawCount: 1 })
  return { ...result, draw: result.draws[0] }
}

export type PharmacyRecycleResult = {
  ok: true
  duplicateRequest: boolean
  recycle: { id: string; campaignId: string; campaignTitle: string; quantity: number; rewardAmount: number; balanceBefore: number; balanceAfter: number; createdAt: string }
  balance: number
  duplicateTotal: number
  duplicateRequired: number
}

export async function recyclePharmacyDuplicates(input: { userId: string; campaignId: string; idempotencyKey: string; now?: Date }): Promise<PharmacyRecycleResult> {
  const campaignId = input.campaignId.trim()
  const idempotencyKey = input.idempotencyKey.trim()
  if (!campaignId || !idempotencyKey || idempotencyKey.length > 191) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '回收请求标识不正确')
  const now = input.now || new Date()
  const outcome = await prisma.$transaction(async (tx) => {
    const lockedUser = await lockUser(tx, input.userId)
    const existing = await tx.pharmacyRecycleLog.findUnique({ where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey } } })
    if (existing) {
      if (existing.voidedAt) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '该次异常余药回收已作废。', 409)
      if (existing.campaignId !== campaignId) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '该回收请求标识已经用于其他主题', 409)
      return { existing, duplicateRequest: true, balance: existing.balanceAfter }
    }
    await lockCampaign(tx, campaignId)
    const campaign = await tx.pharmacyCampaign.findUnique({ where: { id: campaignId } })
    if (!campaign) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在', 404)
    assertCampaignAllowsRecycle(campaign, now)
    const requiredCount = campaign.duplicateRecycleRequired
    const rewardAmount = campaign.duplicateRecycleReward
    if (!requiredCount || !rewardAmount) throw new PharmacyError('RECYCLE_DISABLED', '当前主题未配置余药回收规则')

    const inventory = await tx.pharmacyDuplicateInventory.findMany({ where: { userId: input.userId, campaignId: campaign.id, quantity: { gt: 0 } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true, sourceBadgeId: true, quantity: true } })
    const plan = planPharmacyRecycleAll(inventory, requiredCount, rewardAmount, 1)
    if (plan.recyclableCount < requiredCount) throw new PharmacyError('DUPLICATE_INSUFFICIENT', `还差 ${requiredCount - plan.totalQuantity} 份余药`, 409, { current: plan.totalQuantity, required: requiredCount })
    const recycleId = randomUUID()
    for (const allocation of plan.allocations) {
      const changed = await tx.pharmacyDuplicateInventory.updateMany({ where: { id: allocation.inventoryId, userId: input.userId, campaignId: campaign.id, quantity: { gte: allocation.quantity } }, data: { quantity: { decrement: allocation.quantity } } })
      if (changed.count !== 1) throw new PharmacyError('DUPLICATE_INSUFFICIENT', '余药库存已发生变化，请刷新后重试', 409)
    }

    await tx.pharmacyRecycleLog.create({
      data: { id: recycleId, userId: input.userId, campaignId: campaign.id, idempotencyKey, campaignTitle: campaign.title, requiredCount: plan.recyclableCount, rewardAmount: plan.rewardAmount, beforeQuantity: plan.totalQuantity, afterQuantity: plan.remainingQuantity, balanceBefore: lockedUser.points, balanceAfter: lockedUser.points + plan.rewardAmount, createdAt: now },
    })
    const awarded = await awardRegistrationFee(tx, {
      userId: input.userId,
      requestedAmount: plan.rewardAmount,
      action: 'PHARMACY_DUPLICATE_RECYCLE',
      reason: `「${campaign.title}」药房已回收 ${requiredCount} 份余药`,
      businessKey: `pharmacy:recycle:${recycleId}:reward`,
      pharmacyRecycleLogId: recycleId,
      now,
    })
    const updated = await tx.pharmacyRecycleLog.update({ where: { id: recycleId }, data: { balanceAfter: awarded.totalPoints } })
    return { existing: updated, duplicateRequest: false, balance: awarded.totalPoints }
  }, { maxWait: 12000, timeout: 15000 })
  const duplicateTotal = await getDuplicateTotal(input.userId, outcome.existing.campaignId)
  return {
    ok: true,
    duplicateRequest: outcome.duplicateRequest,
    recycle: { id: outcome.existing.id, campaignId: outcome.existing.campaignId, campaignTitle: outcome.existing.campaignTitle, quantity: outcome.existing.requiredCount, rewardAmount: outcome.existing.rewardAmount, balanceBefore: outcome.existing.balanceBefore, balanceAfter: outcome.existing.balanceAfter, createdAt: outcome.existing.createdAt.toISOString() },
    balance: outcome.balance,
    duplicateTotal,
    duplicateRequired: outcome.existing.requiredCount,
  }
}

export type PharmacyRecycleAllResult = {
  ok: true
  duplicateRequest: boolean
  campaignId: string
  recycledCount: number
  recycledTypeCount: number | null
  rewardAmount: number
  balance: number
  duplicateTotal: number
}

/** Recycle all bundles for the selected round; legacy clients may omit it only when one round is active. */
export async function recycleAllPharmacyDuplicates(input: { userId: string; campaignId?: string; idempotencyKey: string; now?: Date }): Promise<PharmacyRecycleAllResult> {
  const requestedCampaignId = input.campaignId?.trim() || ''
  const rawIdempotencyKey = input.idempotencyKey.trim()
  const idempotencyKey = `all:${rawIdempotencyKey}`
  if (!rawIdempotencyKey || idempotencyKey.length > 191) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '回收请求标识不正确')
  const now = input.now || new Date()

  const outcome = await prisma.$transaction(async (tx) => {
    // Draw, single-recycle and batch-recycle paths all lock this row first.
    // That serializes inventory changes for one user across tabs and retries.
    const lockedUser = await lockUser(tx, input.userId)
    const existing = await tx.pharmacyRecycleLog.findUnique({ where: { userId_idempotencyKey: { userId: input.userId, idempotencyKey } } })
    if (existing) {
      if (existing.voidedAt) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '该次异常余药回收已作废。', 409)
      if (requestedCampaignId && existing.campaignId !== requestedCampaignId) throw new PharmacyError('IDEMPOTENCY_KEY_INVALID', '该回收请求标识已经用于其他主题', 409)
      return {
        campaignId: existing.campaignId,
        duplicateRequest: true,
        recycledCount: existing.requiredCount,
        recycledTypeCount: null,
        rewardAmount: existing.rewardAmount,
        balance: existing.balanceAfter,
      }
    }

    const campaignId = requestedCampaignId || await resolveLegacyRecycleCampaignId(tx, now)
    if (!campaignId) throw new PharmacyError('CAMPAIGN_NOT_ACTIVE', '当前没有可回收的进行中主题', 409)
    await lockCampaign(tx, campaignId)
    const campaign = await tx.pharmacyCampaign.findUnique({ where: { id: campaignId } })
    if (!campaign) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在', 404)
    assertCampaignAllowsRecycle(campaign, now)

    const requiredCount = campaign.duplicateRecycleRequired
    const rewardPerBatch = campaign.duplicateRecycleReward
    if (!requiredCount || !rewardPerBatch) throw new PharmacyError('RECYCLE_DISABLED', '当前主题未配置余药回收规则')

    const inventory = await tx.pharmacyDuplicateInventory.findMany({
      where: { userId: input.userId, campaignId: campaign.id, quantity: { gt: 0 } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, sourceBadgeId: true, quantity: true },
    })
    const plan = planPharmacyRecycleAll(inventory, requiredCount, rewardPerBatch)
    if (plan.recyclableCount === 0) {
      return { campaignId: campaign.id, duplicateRequest: false, recycledCount: 0, recycledTypeCount: 0, rewardAmount: 0, balance: lockedUser.points }
    }

    for (const allocation of plan.allocations) {
      const changed = await tx.pharmacyDuplicateInventory.updateMany({
        where: { id: allocation.inventoryId, userId: input.userId, campaignId: campaign.id, quantity: { gte: allocation.quantity } },
        data: { quantity: { decrement: allocation.quantity } },
      })
      if (changed.count !== 1) throw new PharmacyError('DUPLICATE_INSUFFICIENT', '余药库存已发生变化，请刷新后重试', 409)
    }

    const recycleId = randomUUID()
    await tx.pharmacyRecycleLog.create({
      data: {
        id: recycleId,
        userId: input.userId,
        campaignId: campaign.id,
        idempotencyKey,
        campaignTitle: campaign.title,
        requiredCount: plan.recyclableCount,
        rewardAmount: plan.rewardAmount,
        beforeQuantity: plan.totalQuantity,
        afterQuantity: plan.remainingQuantity,
        balanceBefore: lockedUser.points,
        balanceAfter: lockedUser.points + plan.rewardAmount,
        createdAt: now,
      },
    })
    const awarded = await awardRegistrationFee(tx, {
      userId: input.userId,
      requestedAmount: plan.rewardAmount,
      action: 'PHARMACY_DUPLICATE_RECYCLE',
      reason: `「${campaign.title}」药房一键回收 ${plan.recyclableCount} 份余药`,
      businessKey: `pharmacy:recycle:${recycleId}:reward`,
      pharmacyRecycleLogId: recycleId,
      now,
    })
    const updated = await tx.pharmacyRecycleLog.update({ where: { id: recycleId }, data: { balanceAfter: awarded.totalPoints } })
    return {
      campaignId: campaign.id,
      duplicateRequest: false,
      recycledCount: updated.requiredCount,
      recycledTypeCount: plan.recyclableTypeCount,
      rewardAmount: updated.rewardAmount,
      balance: awarded.totalPoints,
    }
  }, { maxWait: 12000, timeout: 30000 })

  const duplicateTotal = await getDuplicateTotal(input.userId, outcome.campaignId)
  return { ok: true, ...outcome, duplicateTotal }
}

type PublicCampaignRow = Prisma.PharmacyCampaignGetPayload<{
  select: {
    id: true; title: true; subtitle: true; description: true; status: true; startsAt: true; endsAt: true; createdAt: true; drawCost: true; duplicateRecycleEnabled: true; duplicateRecycleRequired: true; duplicateRecycleReward: true; recycleAfterEndEnabled: true; probabilityPublic: true; dailyDrawLimit: true; totalDrawLimit: true; visualUrl: true; cdVisual: true;
    PharmacyPrize: { select: typeof prizeSelect }
  }
}>

export type PharmacyUpcomingCampaign = {
  id: string
  title: string
  subtitle: string | null
  description: string | null
  startsAt: string | null
  endsAt: string | null
  visualUrl: string | null
}

type PublicCampaignSelection = PharmacyCampaignSelection<PublicCampaignRow>

export type PharmacyCampaignOption = {
  id: string
  title: string
  subtitle: string | null
  description: string | null
  status: PharmacyCampaignDisplayStatus
  startsAt: string | null
  endsAt: string | null
  drawCost: number
  visualUrl: string | null
  remainingDraws: number | null
  availability: 'AVAILABLE' | 'LOGIN_REQUIRED' | 'DAILY_LIMIT_REACHED' | 'TOTAL_LIMIT_REACHED' | 'INSUFFICIENT_POINTS'
}

export type PharmacyDuplicateRoundView = {
  campaignId: string; title: string; total: number; required: number | null
  recycleEnabled: boolean; unavailableReason: string | null
  recyclableCount: number; recyclableReward: number; recyclableTypeCount: number
  byBadge: Array<{ badgeId: string; badgeName: string; imageUrl: string | null; quantity: number }>
}

export type PharmacyPageData = {
  moduleName: typeof ANGEL_GIFT_MODULE_NAME
  moduleSubtitle: typeof ANGEL_GIFT_SUBTITLE
  isAuthenticated: boolean
  user: { id: string; balance: number; todayCount: number; totalCount: number } | null
  campaign: {
    id: string; title: string; subtitle: string | null; description: string | null; status: PharmacyCampaignDisplayStatus; startsAt: string | null; endsAt: string | null; drawCost: number; duplicateRecycleEnabled: boolean; duplicateRecycleRequired: number | null; duplicateRecycleReward: number | null; recycleAfterEndEnabled: boolean; probabilityPublic: boolean; dailyDrawLimit: number | null; totalDrawLimit: number | null; visualUrl: string | null; prizePoolValid: boolean
    prizes: Array<{ id: string; type: PharmacyPrizeType; name: string; rewardAmount: number | null; probability: number | null; badge: { id: string; name: string; imageUrl: string | null; rarity: string; locked: boolean } | null }>
    cdShelf?: { theme: CdShelfTheme; prizes: CdPrize[] }
    cdCabinet?: CdPrize[]
    cabinet: Array<{ id: string; name: string; imageUrl: string | null; rarity: string | null; obtainedAt: string | null; locked: boolean }>
    collection: {
      visibleBadges: AngelGiftVisibleBadge[]
      visibleOwnedCount: number
      visibleTotalCount: number
      collectionComplete: boolean
      hiddenRevealedCount: number
      collectionRewardRevealed: boolean
    }
  } | null
  campaignOptions: PharmacyCampaignOption[]
  upcomingCampaign: PharmacyUpcomingCampaign | null
  duplicate: { total: number; required: number | null; recyclableCount: number; recyclableReward: number; recyclableTypeCount: number; byBadge: Array<{ badgeId: string; badgeName: string; imageUrl: string | null; quantity: number }> }
  /** Positive inventories from the viewer's other rounds only. The current duplicate contract stays round-scoped. */
  duplicateArchive?: PharmacyDuplicateRoundView[]
  history: PharmacyHistoryItem[]
  historyHasMore: boolean
}

export type PharmacyHistoryItem = {
  id: string
  kind: 'DRAW' | 'RECYCLE'
  createdAt: string
  drawCost?: number
  result?: string
  resultType?: PharmacyDrawResultType
  rewardAmount?: number | null
  badgeName?: string | null
  isHiddenBadge?: boolean
  isNewBadge?: boolean
  isDuplicate?: boolean
  quantity?: number
  balanceAfter?: number
}

function sortCabinetItems<T extends { sortOrder?: number; rarity: string | null; name: string }>(items: T[]) {
  return items.sort((left, right) => (left.sortOrder || 0) - (right.sortOrder || 0) || (rarityRank[right.rarity || 'COMMON'] || 0) - (rarityRank[left.rarity || 'COMMON'] || 0) || left.name.localeCompare(right.name, 'zh-CN'))
}

function publicPrizeName(prize: PrizeRow, locked: boolean) {
  if (prize.type === 'BADGE') return locked ? '???' : prize.Badge?.name || '???'
  return prizeDisplayName(prize)
}

function serializeUpcomingCampaign(campaign: PublicCampaignRow | null): PharmacyUpcomingCampaign | null {
  if (!campaign) return null
  return {
    id: campaign.id,
    title: campaign.title,
    subtitle: campaign.subtitle,
    description: campaign.description,
    startsAt: campaign.startsAt?.toISOString() || null,
    endsAt: campaign.endsAt?.toISOString() || null,
    visualUrl: publicImageUrl(campaign.visualUrl),
  }
}

export type PharmacyPublicPrizePoolCheck = {
  enabled: boolean
  type: string
  weight: number
  rewardAmount: number | null
  badgeUsable: boolean
}

export function isPharmacyPublicPrizePoolUsable(prizes: readonly PharmacyPublicPrizePoolCheck[]) {
  const enabled = prizes.filter((prize) => prize.enabled)
  if (!enabled.length) return false
  if (enabled.some((prize) => prize.weight <= 0 || (prize.type === 'BADGE' ? !prize.badgeUsable : prize.type === 'POINTS' ? !prize.rewardAmount || prize.rewardAmount <= 0 : true))) return false
  const totalWeight = enabled.reduce((total, prize) => total + prize.weight, 0)
  return Number.isSafeInteger(totalWeight) && totalWeight > 0
}

function isCampaignPrizePoolUsable(prizes: readonly PrizeRow[]) {
  return isPharmacyPublicPrizePoolUsable(prizes.map((prize) => ({
    enabled: prize.enabled,
    type: prize.type,
    weight: prize.weight,
    rewardAmount: prize.rewardAmount,
    badgeUsable: prize.type === 'BADGE' && usableBadge(prize),
  })))
}

function serializeCampaignOption(
  campaign: PublicCampaignRow,
  now: Date,
  user: { balance: number; todayCount: number; totalCount: number } | null,
): PharmacyCampaignOption {
  let availability: PharmacyCampaignOption['availability'] = 'LOGIN_REQUIRED'
  let remainingDraws: number | null = null
  if (user) {
    remainingDraws = calculateAvailablePharmacyDraws({
      balance: user.balance,
      cost: campaign.drawCost,
      todayCount: user.todayCount,
      dailyLimit: campaign.dailyDrawLimit,
      totalCount: user.totalCount,
      totalLimit: campaign.totalDrawLimit,
    })
    availability = campaign.dailyDrawLimit !== null && user.todayCount >= campaign.dailyDrawLimit
      ? 'DAILY_LIMIT_REACHED'
      : campaign.totalDrawLimit !== null && user.totalCount >= campaign.totalDrawLimit
        ? 'TOTAL_LIMIT_REACHED'
        : user.balance < campaign.drawCost
          ? 'INSUFFICIENT_POINTS'
          : 'AVAILABLE'
  }
  return {
    id: campaign.id,
    title: campaign.title,
    subtitle: campaign.subtitle,
    description: campaign.description,
    status: effectivePharmacyCampaignStatus(campaign, now),
    startsAt: campaign.startsAt?.toISOString() || null,
    endsAt: campaign.endsAt?.toISOString() || null,
    drawCost: campaign.drawCost,
    visualUrl: publicImageUrl(campaign.visualUrl),
    remainingDraws,
    availability,
  }
}

async function findPublicCampaigns(now: Date): Promise<PublicCampaignSelection> {
  const select = {
    id: true, title: true, subtitle: true, description: true, status: true, startsAt: true, endsAt: true, createdAt: true, drawCost: true, duplicateRecycleEnabled: true, duplicateRecycleRequired: true, duplicateRecycleReward: true, recycleAfterEndEnabled: true, probabilityPublic: true, dailyDrawLimit: true, totalDrawLimit: true, visualUrl: true, cdVisual: true,
    PharmacyPrize: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] as Prisma.PharmacyPrizeOrderByWithRelationInput[], select: prizeSelect },
  } as const
  const campaigns = await prisma.pharmacyCampaign.findMany({ where: { status: { not: 'DRAFT' } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select })
  return resolvePharmacyCampaigns(campaigns, now)
}

export async function getPharmacyHistoryPage(userId: string, campaignId: string, options: { page?: number; pageSize?: number } = {}) {
  const pageSize = Math.min(Math.max(Math.trunc(options.pageSize || PHARMACY_HISTORY_PAGE_SIZE) || PHARMACY_HISTORY_PAGE_SIZE, 1), 50)
  const page = Math.max(1, Math.trunc(options.page || 1) || 1)
  const visibleCount = page * pageSize
  const [draws, recycles] = await Promise.all([
    prisma.pharmacyDraw.findMany({ where: { voidedAt: null, userId, campaignId }, orderBy: [{ drawAt: 'desc' }, { id: 'desc' }], take: visibleCount + 1, select: drawSelect }),
    prisma.pharmacyRecycleLog.findMany({ where: { voidedAt: null, userId, campaignId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: visibleCount + 1 }),
  ])
  const items: PharmacyHistoryItem[] = [
    ...draws.slice(0, visibleCount + 1).map((draw) => ({ id: draw.id, kind: 'DRAW' as const, createdAt: draw.drawAt.toISOString(), drawCost: draw.drawCost, result: draw.isNewBadge ? `${draw.prizeName} · 新药` : draw.isDuplicate ? `${draw.prizeName} · 余药 +1` : draw.resultType === 'POINTS_REWARD' ? `药房找零 +${draw.rewardAmount || 0}` : draw.prizeName, resultType: draw.resultType, rewardAmount: draw.rewardAmount, badgeName: draw.badgeName, isHiddenBadge: drawIsHiddenBadge(draw), isNewBadge: draw.isNewBadge, isDuplicate: draw.isDuplicate, balanceAfter: draw.balanceAfter })),
    ...recycles.slice(0, visibleCount + 1).map((recycle) => ({ id: recycle.id, kind: 'RECYCLE' as const, createdAt: recycle.createdAt.toISOString(), result: `余药 ×${recycle.requiredCount}`, quantity: recycle.requiredCount, rewardAmount: recycle.rewardAmount, balanceAfter: recycle.balanceAfter })),
  ].sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime() || right.id.localeCompare(left.id))
  const skip = (page - 1) * pageSize
  return { items: items.slice(skip, skip + pageSize), page, pageSize, hasMore: items.length > skip + pageSize }
}

async function availableCdAudioBadges(userId: string | null | undefined, badgeIds: readonly string[]) {
  const cdAudioBadgeIds=new Set<string>()
  const cdMusicAvailableForViewer=Boolean(userId)&&process.env.ANGEL_GIFT_CD_MUSIC_ENABLED==='1'
  if(cdMusicAvailableForViewer&&badgeIds.length){
    // Only inspect badges already visible to this viewer; never serialize song metadata here.
    const clipRows=await prisma.badgeCdMusic.findMany({where:{badgeId:{in:[...badgeIds]},enabled:true,
      clip:{is:{expiresAt:{gt:new Date()}}}},select:{badgeId:true,songId:true,startMs:true,durationMs:true,updatedAt:true,
      song:{select:{id:true,albumId:true,previewDuration:true,previewUrl:true,sourceAudioDurationMs:true,sourceAudioRevision:true,MusicAlbum:{select:{status:true}}}},clip:{select:{songId:true,sourceRevision:true,
        startMs:true,durationMs:true,bindingUpdatedAt:true,excerptStartMs:true,excerptEndMs:true}}}}).catch(()=>[])
    for(const row of clipRows){
      const clip=row.clip
      const preview=existingSiteCdPreview(row.song)
      if(clip&&preview&&clip.startMs+clip.durationMs<=preview.durationMs&&clip.songId===row.songId&&clip.sourceRevision===row.song.sourceAudioRevision&&
        clip.bindingUpdatedAt.getTime()===row.updatedAt.getTime()&&clip.startMs===row.startMs&&clip.durationMs<=row.durationMs&&
        clip.durationMs<=60000&&clip.startMs>=clip.excerptStartMs&&clip.startMs+clip.durationMs<=clip.excerptEndMs&&
        row.song.MusicAlbum.status==='PUBLISHED')cdAudioBadgeIds.add(row.badgeId)
    }
  }
  return { cdAudioBadgeIds, cdMusicAvailableForViewer }
}

export async function getPharmacyPageData(userId?: string | null, campaignId?: string | null): Promise<PharmacyPageData> {
  const now = new Date()
  const [selection, userRow] = await Promise.all([
    findPublicCampaigns(now),
    userId ? prisma.user.findUnique({ where: { id: userId }, select: { points: true } }) : Promise.resolve(null),
  ])
  const selectableCampaigns = selection.activeCampaigns.filter((candidate) => isCampaignPrizePoolUsable(candidate.PharmacyPrize))
  const campaign = campaignId ? selectPharmacyCampaign(selection, campaignId) : selectableCampaigns[0] || null
  if (campaignId && !campaign) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在或当前不可查看', 404)
  const selectableIds = selectableCampaigns.map((candidate) => candidate.id)
  const dayRange = getShanghaiDayRange(now)
  const [dailyCounts, totalCounts] = userId && selectableIds.length ? await Promise.all([
    prisma.pharmacyDraw.groupBy({ by: ['campaignId'], where: { voidedAt: null, userId, campaignId: { in: selectableIds }, drawAt: { gte: dayRange.start, lt: dayRange.end } }, _count: { _all: true } }),
    prisma.pharmacyDraw.groupBy({ by: ['campaignId'], where: { voidedAt: null, userId, campaignId: { in: selectableIds } }, _count: { _all: true } }),
  ]) : [[], []]
  const dailyCountByCampaign = new Map(dailyCounts.map((row) => [row.campaignId, row._count._all]))
  const totalCountByCampaign = new Map(totalCounts.map((row) => [row.campaignId, row._count._all]))
  const campaignOptions = selectableCampaigns.map((option) => serializeCampaignOption(option, now, userId ? {
    balance: userRow?.points ?? 0,
    todayCount: dailyCountByCampaign.get(option.id) || 0,
    totalCount: totalCountByCampaign.get(option.id) || 0,
  } : null))
  const upcomingCampaign = serializeUpcomingCampaign(selection.upcomingCampaign)
  if (!campaign) return { moduleName: ANGEL_GIFT_MODULE_NAME, moduleSubtitle: ANGEL_GIFT_SUBTITLE, isAuthenticated: Boolean(userId), user: userId ? { id: userId, balance: userRow?.points ?? 0, todayCount: 0, totalCount: 0 } : null, campaign: null, campaignOptions, upcomingCampaign, duplicate: { total: 0, required: null, recyclableCount: 0, recyclableReward: 0, recyclableTypeCount: 0, byBadge: [] }, history: [], historyHasMore: false }
  const effectiveStatus = effectivePharmacyCampaignStatus(campaign, now)
  if (effectiveStatus === 'SCHEDULED') {
    // Only the already announced next round is publicly previewable. Never
    // reuse the normal collection/history projection for an unopened round.
    if (campaign.id !== selection.upcomingCampaign?.id) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题尚未公开预告', 404)
    const cdVisual = readCdVisual(campaign.cdVisual)
    const visiblePrizes = campaign.PharmacyPrize.filter(prize =>
      isVisibleCdPrize({ ...prize, badge: prize.Badge }) &&
      (prize.type !== 'BADGE' || Boolean(prize.badgeId && prize.Badge?.isActive && prize.Badge.isEnabled && prize.Badge.visibility === 'PUBLIC')))
    const badgeIds = visiblePrizes.flatMap(prize => prize.badgeId ? [prize.badgeId] : [])
    const { cdAudioBadgeIds, cdMusicAvailableForViewer } = await availableCdAudioBadges(userId, badgeIds)
    const cdPrizes: CdPrize[] = visiblePrizes.map(prize => ({
      id: prize.id, type: prize.type, title: publicPrizeName(prize, false),
      image: publicImageUrl(prize.Badge?.iconUrl), badgeId: prize.badgeId,
      motion: Boolean(prize.Badge?.motionAssetId), rewardAmount: prize.type === 'POINTS' ? prize.rewardAmount : null,
      audioAvailable: cdMusicAvailableForViewer && prize.badgeId ? cdAudioBadgeIds.has(prize.badgeId) : undefined,
      series: prize.Badge?.Series?.name, sleeve: cdVisual.sleeves[prize.id],
    }))
    return {
      moduleName: ANGEL_GIFT_MODULE_NAME, moduleSubtitle: ANGEL_GIFT_SUBTITLE, isAuthenticated: Boolean(userId),
      user: userId ? { id: userId, balance: userRow?.points ?? 0, todayCount: 0, totalCount: 0 } : null,
      campaign: { id: campaign.id, title: campaign.title, subtitle: campaign.subtitle, description: campaign.description, status: effectiveStatus,
        startsAt: campaign.startsAt?.toISOString() || null, endsAt: campaign.endsAt?.toISOString() || null,
        drawCost: 0, duplicateRecycleEnabled: false, duplicateRecycleRequired: null, duplicateRecycleReward: null, recycleAfterEndEnabled: false,
        probabilityPublic: false, dailyDrawLimit: null, totalDrawLimit: null, visualUrl: publicImageUrl(campaign.visualUrl), prizePoolValid: false,
        prizes: [], cdShelf: { theme: cdVisual.theme, prizes: cdPrizes }, cdCabinet: [], cabinet: [],
        collection: { visibleBadges: [], visibleOwnedCount: 0, visibleTotalCount: 0, collectionComplete: false, hiddenRevealedCount: 0, collectionRewardRevealed: false } },
      campaignOptions, upcomingCampaign,
      duplicate: { total: 0, required: null, recyclableCount: 0, recyclableReward: 0, recyclableTypeCount: 0, byBadge: [] },
      history: [], historyHasMore: false,
    }
  }
  const collection = await resolveVisibleAngelGiftCollection({ userId, campaignId: campaign.id, now })
  if (!collection) return { moduleName: ANGEL_GIFT_MODULE_NAME, moduleSubtitle: ANGEL_GIFT_SUBTITLE, isAuthenticated: Boolean(userId), user: userId ? { id: userId, balance: userRow?.points ?? 0, todayCount: 0, totalCount: 0 } : null, campaign: null, campaignOptions, upcomingCampaign, duplicate: { total: 0, required: null, recyclableCount: 0, recyclableReward: 0, recyclableTypeCount: 0, byBadge: [] }, history: [], historyHasMore: false }
  const prizePoolValid = isCampaignPrizePoolUsable(campaign.PharmacyPrize)
  const [allInventoryRows, history, todayCount, totalCount] = await Promise.all([
    userId ? prisma.pharmacyDuplicateInventory.findMany({
      where: { userId, quantity: { gt: 0 } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true, campaignId: true, sourceBadgeId: true, quantity: true,
        SourceBadge: { select: { id: true, name: true, iconUrl: true } },
        Campaign: { select: { id: true, title: true, status: true, startsAt: true, endsAt: true, createdAt: true, duplicateRecycleEnabled: true, duplicateRecycleRequired: true, duplicateRecycleReward: true, recycleAfterEndEnabled: true } },
      },
    }) : Promise.resolve([]),
    userId ? getPharmacyHistoryPage(userId, campaign.id) : Promise.resolve({ items: [] as PharmacyHistoryItem[], hasMore: false, page: 1, pageSize: PHARMACY_HISTORY_PAGE_SIZE }),
    userId && campaign.dailyDrawLimit !== null ? prisma.pharmacyDraw.count({ where: { voidedAt: null, userId, campaignId: campaign.id, drawAt: { gte: getShanghaiDayRange(now).start, lt: getShanghaiDayRange(now).end } } }) : Promise.resolve(0),
    userId ? prisma.pharmacyDraw.count({ where: { voidedAt: null, userId, campaignId: campaign.id } }) : Promise.resolve(0),
  ])
  const { totalWeight } = campaign.PharmacyPrize.reduce((state, prize) => ({ totalWeight: state.totalWeight + (prize.enabled && prize.weight > 0 ? prize.weight : 0) }), { totalWeight: 0 })
  const visibleCollectionBadgeIds = new Set(collection.visibleBadges.map((badge) => badge.id))
  const prizes = campaign.PharmacyPrize.filter((prize) => prize.enabled && prize.weight > 0 && (prize.type !== 'BADGE' || (prize.badgeId && visibleCollectionBadgeIds.has(prize.badgeId)))).map((prize) => {
    const locked = false
    return {
      id: prize.id,
      type: prize.type,
      name: publicPrizeName(prize, locked),
      rewardAmount: prize.type === 'POINTS' ? prize.rewardAmount : null,
      probability: campaign.probabilityPublic && totalWeight > 0 ? calculatePharmacyProbability(prize.weight, totalWeight) : null,
      badge: prize.Badge && prize.badgeId ? { id: prize.badgeId, name: prize.Badge.name, imageUrl: publicImageUrl(prize.Badge.iconUrl), rarity: prize.Badge.rarity, locked } : null,
    }
  })
  const cdVisual = readCdVisual(campaign.cdVisual)
  const visibleBadgeById = new Map(collection.visibleBadges.map((badge) => [badge.id, badge]))
  const { cdAudioBadgeIds, cdMusicAvailableForViewer } = await availableCdAudioBadges(userId, [...visibleBadgeById.keys()])
  const cdPrizes: CdPrize[] = campaign.PharmacyPrize.filter((prize) =>
    isVisibleCdPrize({ ...prize, badge: prize.Badge }) &&
    (prize.type !== 'BADGE' || Boolean(prize.badgeId && visibleBadgeById.has(prize.badgeId))),
  ).map((prize) => ({
    id: prize.id, type: prize.type, title: publicPrizeName(prize, false), quantity: prize.quantity,
    rewardAmount: prize.rewardAmount, image: publicImageUrl(prize.Badge?.iconUrl), badgeId: prize.badgeId,
    motion: Boolean(prize.Badge?.motionAssetId),
    audioAvailable:cdMusicAvailableForViewer&&prize.badgeId?cdAudioBadgeIds.has(prize.badgeId):undefined,
    series: prize.Badge?.Series?.name, description: prize.Badge?.description,
    probability: campaign.probabilityPublic && totalWeight > 0 ? calculatePharmacyProbability(prize.weight, totalWeight) : null,
    owned: userId && prize.badgeId ? visibleBadgeById.get(prize.badgeId)?.isOwned : null,
    sleeve: cdVisual.sleeves[prize.id],
  }))
  const cabinet = sortCabinetItems(collection.visibleBadges.map((badge) => ({ id: badge.id, name: badge.name, imageUrl: badge.imageUrl, rarity: badge.rarity, obtainedAt: badge.obtainedAt, locked: false, sortOrder: badge.sortOrder })))
  const cabinetPrizeByBadgeId = new Map(prizes.filter((prize) => prize.badge).map((prize) => [prize.badge!.id, prize]))
  const cdCabinet: CdPrize[] = cabinet.map((badge) => {
    const prize = cabinetPrizeByBadgeId.get(badge.id)
    const visibleBadge = visibleBadgeById.get(badge.id)
    return {
      id: prize?.id ?? 'collection-' + badge.id,
      title: badge.name,
      type: 'BADGE',
      image: badge.imageUrl,
      badgeId: badge.id,
      motion: visibleBadge?.motion,
      audioAvailable:cdMusicAvailableForViewer?!!prize&&cdAudioBadgeIds.has(badge.id):undefined,
      isHiddenBadge: visibleBadge?.isHidden && !visibleBadge.isReward ? true : undefined,
      series: visibleBadge?.series,
      owned: userId ? Boolean(badge.obtainedAt) : null,
      probability: prize?.probability ?? null,
      sleeve: prize ? cdVisual.sleeves[prize.id] : undefined,
    }
  })
  cdCabinet.push(...cdPrizes.filter((prize) => prize.type !== 'BADGE'))

  // Keep rewards and asset groups round-scoped; display only positive inventory
  // belonging to this account, not historical or unpublished prize metadata.
  const inventoryRows = allInventoryRows.filter(row => row.campaignId === campaign.id)
  const historyInventory = new Map<string, (typeof allInventoryRows)[number][]>()
  for (const row of allInventoryRows) {
    if (row.campaignId === campaign.id) continue
    const existing = historyInventory.get(row.campaignId)
    if (existing) existing.push(row)
    else historyInventory.set(row.campaignId, [row])
  }
  const duplicateArchive: PharmacyDuplicateRoundView[] = [...historyInventory.values()]
    .sort((a, b) => b[0].Campaign.createdAt.getTime() - a[0].Campaign.createdAt.getTime() || a[0].campaignId.localeCompare(b[0].campaignId))
    .map(rows => {
      const round = rows[0].Campaign
      let unavailableReason: string | null = null
      try { assertCampaignAllowsRecycle(round, now) } catch (error) {
        if (!(error instanceof PharmacyError)) throw error
        unavailableReason = error.message
      }
      if (!round.duplicateRecycleRequired || !round.duplicateRecycleReward) unavailableReason ??= '该期未配置余药回收规则'
      const recycleEnabled = unavailableReason === null
      const plan = planPharmacyRecycleAll(rows, recycleEnabled ? round.duplicateRecycleRequired : null, recycleEnabled ? round.duplicateRecycleReward : null)
      return {
        campaignId: round.id, title: round.title, total: plan.totalQuantity,
        required: recycleEnabled ? round.duplicateRecycleRequired : null,
        recycleEnabled, unavailableReason,
        recyclableCount: plan.recyclableCount, recyclableReward: plan.rewardAmount,
        recyclableTypeCount: plan.recyclableTypeCount,
        byBadge: rows.map(row => ({ badgeId: row.sourceBadgeId, badgeName: row.SourceBadge.name, imageUrl: publicImageUrl(row.SourceBadge.iconUrl), quantity: row.quantity })),
      }
    })
  const duplicateTotal = inventoryRows.reduce((total, row) => total + row.quantity, 0)
  const recyclePlan = planPharmacyRecycleAll(
    inventoryRows,
    campaign.duplicateRecycleEnabled ? campaign.duplicateRecycleRequired : null,
    campaign.duplicateRecycleEnabled ? campaign.duplicateRecycleReward : null,
  )
  return {
    moduleName: ANGEL_GIFT_MODULE_NAME,
    moduleSubtitle: ANGEL_GIFT_SUBTITLE,
    isAuthenticated: Boolean(userId),
    user: userId ? { id: userId, balance: userRow?.points ?? 0, todayCount, totalCount } : null,
    campaign: { id: campaign.id, title: campaign.title, subtitle: campaign.subtitle, description: campaign.description, status: effectiveStatus, startsAt: campaign.startsAt?.toISOString() || null, endsAt: campaign.endsAt?.toISOString() || null, drawCost: campaign.drawCost, duplicateRecycleEnabled: campaign.duplicateRecycleEnabled, duplicateRecycleRequired: campaign.duplicateRecycleRequired, duplicateRecycleReward: campaign.duplicateRecycleReward, recycleAfterEndEnabled: campaign.recycleAfterEndEnabled, probabilityPublic: campaign.probabilityPublic, dailyDrawLimit: campaign.dailyDrawLimit, totalDrawLimit: campaign.totalDrawLimit, visualUrl: publicImageUrl(campaign.visualUrl), prizePoolValid, prizes, cdShelf: { theme: cdVisual.theme, prizes: cdPrizes }, cdCabinet, cabinet, collection: { visibleBadges: collection.visibleBadges, visibleOwnedCount: collection.visibleOwnedCount, visibleTotalCount: collection.visibleTotalCount, collectionComplete: collection.collectionComplete, hiddenRevealedCount: collection.hiddenRevealedCount, collectionRewardRevealed: collection.collectionRewardRevealed } },
    campaignOptions,
    upcomingCampaign,
    duplicate: { total: duplicateTotal, required: campaign.duplicateRecycleEnabled ? campaign.duplicateRecycleRequired : null, recyclableCount: recyclePlan.recyclableCount, recyclableReward: recyclePlan.rewardAmount, recyclableTypeCount: recyclePlan.recyclableTypeCount, byBadge: inventoryRows.map((row) => ({ badgeId: row.sourceBadgeId, badgeName: row.SourceBadge.name, imageUrl: publicImageUrl(row.SourceBadge.iconUrl), quantity: row.quantity })) },
    duplicateArchive,
    history: history.items,
    historyHasMore: history.hasMore,
  }
}

export async function getAdminPharmacyCampaigns() {
  const campaigns = await prisma.pharmacyCampaign.findMany({
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: 200,
    include: {
      _count: { select: { PharmacyPrize: true, PharmacyDraw: { where: { voidedAt: null } }, PharmacyRecycleLog: { where: { voidedAt: null } } } },
      CollectionRewardBadge: { select: { id: true, name: true } },
      PharmacyPrize: { where: { type: 'BADGE', enabled: true }, select: { isHidden: true } },
    },
  })
  return Promise.all(campaigns.map(async (campaign) => {
    const [participants, cost] = await Promise.all([
      prisma.pharmacyDraw.groupBy({ by: ['userId'], where: { voidedAt: null, campaignId: campaign.id } }),
      prisma.pharmacyDraw.aggregate({ where: { voidedAt: null, campaignId: campaign.id }, _sum: { drawCost: true } }),
    ])
    const { CollectionRewardBadge, PharmacyPrize, ...campaignData } = campaign
    const seriesBadgeCount = PharmacyPrize.length
    const seriesHiddenCount = PharmacyPrize.filter((prize) => prize.isHidden).length
    return {
      ...campaignData,
      displayStatus: effectivePharmacyCampaignStatus(campaign, new Date()),
      participantCount: participants.length,
      drawCostTotal: cost._sum.drawCost || 0,
      seriesBadgeCount,
      seriesNormalCount: seriesBadgeCount - seriesHiddenCount,
      seriesHiddenCount,
      collectionRewardBadgeName: CollectionRewardBadge?.name || null,
    }
  }))
}

export async function getAdminPharmacyCampaign(campaignId: string) {
  const campaign = await prisma.pharmacyCampaign.findUnique({ where: { id: campaignId }, include: { CollectionRewardBadge: { select: { id: true, name: true, code: true, iconUrl: true, rarity: true, visibility: true, isEnabled: true, isActive: true, acquisitionDescription: true, BadgeRule: { select: { ruleType: true, threshold: true, configJson: true } } } }, PharmacyPrize: { orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], include: { Badge: { select: { id: true, name: true, code: true, iconUrl: true, rarity: true, visibility: true, isEnabled: true, isActive: true, acquisitionDescription: true, motionAssetId: true } } } } } })
  if (!campaign) return null
  const [drawCount, participants, costs, rewards, recycleRewards, prizeStats, duplicateStats, recycled, inventoryStats] = await Promise.all([
    prisma.pharmacyDraw.count({ where: { voidedAt: null, campaignId } }),
    prisma.pharmacyDraw.groupBy({ by: ['userId'], where: { voidedAt: null, campaignId } }),
    prisma.pharmacyDraw.aggregate({ where: { voidedAt: null, campaignId }, _sum: { drawCost: true } }),
    prisma.pharmacyDraw.aggregate({ where: { voidedAt: null, campaignId, resultType: 'POINTS_REWARD' }, _sum: { rewardAmount: true } }),
    prisma.pharmacyRecycleLog.aggregate({ where: { voidedAt: null, campaignId }, _sum: { rewardAmount: true } }),
    prisma.pharmacyDraw.groupBy({ by: ['prizeId', 'isNewBadge', 'isDuplicate'], where: { voidedAt: null, campaignId }, _count: { _all: true }, _sum: { rewardAmount: true } }),
    prisma.pharmacyDraw.aggregate({ where: { voidedAt: null, campaignId, isDuplicate: true }, _sum: { duplicateQuantity: true } }),
    prisma.pharmacyRecycleLog.aggregate({ where: { voidedAt: null, campaignId }, _sum: { requiredCount: true } }),
    prisma.pharmacyDuplicateInventory.aggregate({ where: { campaignId }, _sum: { quantity: true } }),
  ])
  const statsByPrize = new Map<string, { drawCount: number; newBadgeCount: number; duplicateCount: number; rewardTotal: number }>()
  for (const row of prizeStats) {
    if (!row.prizeId) continue
    const current = statsByPrize.get(row.prizeId) || { drawCount: 0, newBadgeCount: 0, duplicateCount: 0, rewardTotal: 0 }
    current.drawCount += row._count._all
    if (row.isNewBadge) current.newBadgeCount += row._count._all
    if (row.isDuplicate) current.duplicateCount += row._count._all
    current.rewardTotal += row._sum.rewardAmount || 0
    statsByPrize.set(row.prizeId, current)
  }
  const totalDraws = drawCount || 1
  const configuredWeightTotal = campaign.PharmacyPrize.reduce((total, prize) => total + (prize.enabled && prize.weight > 0 ? prize.weight : 0), 0)
  const prizeViews = campaign.PharmacyPrize.map((prize) => { const stats = statsByPrize.get(prize.id) || { drawCount: 0, newBadgeCount: 0, duplicateCount: 0, rewardTotal: 0 }; return { ...prize, badge: prize.Badge ? { ...prize.Badge, iconUrl: publicImageUrl(prize.Badge.iconUrl) } : null, calculatedProbability: prize.enabled && configuredWeightTotal > 0 ? calculatePharmacyProbability(prize.weight, configuredWeightTotal) : 0, drawCount: stats.drawCount, actualRate: (stats.drawCount / totalDraws) * 100, newBadgeCount: stats.newBadgeCount, duplicateCount: stats.duplicateCount, rewardTotal: stats.rewardTotal } })
  const costTotal = costs._sum.drawCost || 0
  const pointsRewardTotal = rewards._sum.rewardAmount || 0
  const recycleRewardTotal = recycleRewards._sum.rewardAmount || 0
  const collectionRewardBadge = campaign.CollectionRewardBadge
    ? { ...campaign.CollectionRewardBadge, iconUrl: publicImageUrl(campaign.CollectionRewardBadge.iconUrl), acquisitionDescription: resolveBadgeAcquisitionDescription({ storedDescription: campaign.CollectionRewardBadge.acquisitionDescription, generatedDescription: campaign.CollectionRewardBadge.BadgeRule ? generateBadgeAcquisitionDescription(campaign.CollectionRewardBadge.BadgeRule.ruleType as SupportedBadgeRuleType, campaign.CollectionRewardBadge.BadgeRule.threshold, campaign.CollectionRewardBadge.BadgeRule.configJson) : null, hasAngelGiftPrize: false }) }
    : null
  return { ...campaign, collectionRewardBadge, displayStatus: effectivePharmacyCampaignStatus(campaign, new Date()), prizes: prizeViews, stats: { drawCount, participantCount: participants.length, costTotal, pointsRewardTotal, recycleRewardTotal, netCost: costTotal - pointsRewardTotal - recycleRewardTotal, duplicateProduced: duplicateStats._sum.duplicateQuantity || 0, duplicateRecycled: recycled._sum.requiredCount || 0, currentDuplicate: inventoryStats._sum.quantity || 0 } }
}

export async function getAdminPharmacyBadges(search?: string | null) {
  const keyword = search?.trim()
  const badges = await prisma.badge.findMany({
    where: { ...(keyword ? { OR: [{ name: { contains: keyword } }, { code: { contains: keyword } }] } : {}) },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
    take: 100,
    select: {
      id: true,
      name: true,
      code: true,
      iconUrl: true,
      rarity: true,
      visibility: true,
      isEnabled: true,
      isActive: true,
      acquisitionDescription: true,
      BadgeRule: { select: { ruleType: true, threshold: true, configJson: true, isEnabled: true } },
      PharmacyPrize: {
        where: { type: 'BADGE', enabled: true, Campaign: { status: { not: 'ENDED' } } },
        select: { id: true },
        take: 1,
      },
    },
  })
  return badges.map((badge) => ({
    id: badge.id,
    name: badge.name,
    code: badge.code,
    iconUrl: publicImageUrl(badge.iconUrl),
    rarity: badge.rarity,
    visibility: badge.visibility,
    isEnabled: badge.isEnabled,
    isActive: badge.isActive,
    acquisitionDescription: resolveBadgeAcquisitionDescription({
      storedDescription: badge.acquisitionDescription,
      generatedDescription: badge.BadgeRule
        ? generateBadgeAcquisitionDescription(badge.BadgeRule.ruleType as SupportedBadgeRuleType, badge.BadgeRule.threshold, badge.BadgeRule.configJson)
        : null,
      hasAngelGiftPrize: badge.PharmacyPrize.length > 0,
    }),
    acquisitionRule: badge.BadgeRule
      ? { ruleType: badge.BadgeRule.ruleType, threshold: badge.BadgeRule.threshold, isEnabled: badge.BadgeRule.isEnabled }
      : null,
  }))
}

function normalizePrizeInput(value: Record<string, unknown>) {
  const type = value.type
  if (!PRIZE_TYPE_VALUES.includes(type as PharmacyPrizeType) || (type !== 'BADGE' && type !== 'POINTS')) throw new PharmacyError('UNSUPPORTED_PRIZE_TYPE', '当前只支持勋章和挂号费奖品')
  const weight = nonNegativeInteger(value.weight, '权重')
  if (weight <= 0 && value.enabled !== false) throw new PharmacyError('INVALID_PRIZE', '启用奖品权重必须大于 0')
  const enabled = value.enabled === undefined ? true : booleanValue(value.enabled, true)
  const sortOrder = Number(value.sortOrder ?? 0)
  if (!Number.isSafeInteger(sortOrder) || sortOrder < 0) throw new PharmacyError('INVALID_PRIZE', '排序必须是非负整数')
  const quantity = positiveInteger(value.quantity ?? 1, '数量') ?? 1
  const rewardAmount = type === 'POINTS' ? positiveInteger(value.rewardAmount, '奖励数量') : null
  const badgeId = type === 'BADGE' && typeof value.badgeId === 'string' && value.badgeId.trim() ? value.badgeId.trim() : null
  if (type === 'BADGE' && !badgeId) throw new PharmacyError('INVALID_PRIZE', '请选择现有勋章')
  const isHidden = type === 'BADGE' ? booleanValue(value.isHidden) : false
  return { type: type as PharmacyPrizeType, name: typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 191) : null, quantity, rewardAmount, weight, enabled, isHidden, sortOrder, badgeId }
}

type NormalizedPharmacyPrize = ReturnType<typeof normalizePrizeInput>

function normalizePrizeInputs(value: Record<string, unknown>) {
  const requestedBadgeIds = Array.isArray(value.badgeIds)
    ? value.badgeIds.filter((badgeId): badgeId is string => typeof badgeId === 'string' && Boolean(badgeId.trim())).map((badgeId) => badgeId.trim())
    : []
  if (!requestedBadgeIds.length) return [normalizePrizeInput(value)]
  if (value.type !== 'BADGE') throw new PharmacyError('INVALID_PRIZE', '批量选择只支持勋章奖品')
  const uniqueBadgeIds = [...new Set(requestedBadgeIds)]
  if (uniqueBadgeIds.length !== requestedBadgeIds.length) throw new PharmacyError('DUPLICATE_PRIZE', '同一枚勋章不能在同一主题中重复加入')
  const startingSortOrder = Number(value.sortOrder ?? 0)
  return uniqueBadgeIds.map((badgeId, index) => normalizePrizeInput({ ...value, badgeId, sortOrder: startingSortOrder + index }))
}

async function assertPrizeBadgesAndUniqueness(
  tx: Prisma.TransactionClient,
  campaignId: string,
  prizes: readonly NormalizedPharmacyPrize[],
  excludedPrizeId?: string,
) {
  const badgeIds = [...new Set(prizes.filter((prize) => prize.type === 'BADGE' && prize.badgeId).map((prize) => prize.badgeId!))]
  if (!badgeIds.length) return
  const badges = await tx.badge.findMany({ where: { id: { in: badgeIds } }, select: { id: true } })
  if (badges.length !== badgeIds.length) throw new PharmacyError('INVALID_PRIZE', '所选勋章不存在')
  const campaign = await tx.pharmacyCampaign.findUnique({ where: { id: campaignId }, select: { collectionRewardBadgeId: true } })
  if (campaign?.collectionRewardBadgeId && badgeIds.includes(campaign.collectionRewardBadgeId)) throw new PharmacyError('INVALID_PRIZE', '全收集奖励勋章不能同时作为本主题成员')
  const existing = await tx.pharmacyPrize.findMany({
    where: {
      campaignId,
      type: 'BADGE',
      badgeId: { in: badgeIds },
      ...(excludedPrizeId ? { id: { not: excludedPrizeId } } : {}),
    },
    select: { badgeId: true },
  })
  if (existing.length) throw new PharmacyError('DUPLICATE_PRIZE', '所选勋章中有已加入本主题奖池的项目')
}

async function validateCollectionRewardBadge(tx: Prisma.TransactionClient, campaignId: string, rewardBadgeId: string | null) {
  if (!rewardBadgeId) return
  const reward = await tx.badge.findUnique({ where: { id: rewardBadgeId }, select: { id: true, isEnabled: true, isActive: true } })
  if (!reward) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '全收集奖励勋章不存在')
  if (!reward.isEnabled || !reward.isActive) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '全收集奖励勋章必须处于启用状态')
  const member = await tx.pharmacyPrize.findFirst({ where: { campaignId, type: 'BADGE', badgeId: rewardBadgeId }, select: { id: true } })
  if (member) throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', '全收集奖励勋章不能同时作为本主题成员')
}

async function verifyRankingTargetMutation(tx:Prisma.TransactionClient,context:RankingTargetMutation|null,operatorId:string,operation:string,confirmation:unknown){
  const impact=await finishRankingTargetMutation(tx,context,operatorId,operation)
  if(!impact)return
  const unavailable=impact.unavailable===null?'历史目标证据不完整，无法确认全部目标。':impact.unavailable?'原目标中有 '+impact.unavailable+' 枚将不再出现在启用奖池，部分用户可能无法继续集齐。':'原目标仍保留。'
  const message='本期已开始。此操作新增 '+impact.added+'、移除 '+impact.removed+'、调整 '+impact.changed+' 枚收藏目标。'+unavailable+' 已冻结的收藏标准和已锁定成绩不会改变。是否确认继续？'
  if(typeof confirmation!=='string'||confirmation!==impact.confirmation)throw new PharmacyError('RANKING_TARGET_CONFIRMATION_REQUIRED',message,409,{confirmation:impact.confirmation,added:impact.added,removed:impact.removed,changed:impact.changed,unavailable:impact.unavailable,evidence:impact.evidence})
  await createAdminActionAudit(tx,{operatorId,action:'UPDATE_SETTING',operationType:adminAuditOperations.ANGEL_GIFT_PRIZE_UPDATE,targetType:'PHARMACY_CAMPAIGN',targetId:context!.campaignId,metadata:{scope:'RANKING_TARGET_CHANGE',operation,confirmed:true,evidence:impact.evidence,unavailable:impact.unavailable,before:impact.before,next:impact.next,frozen:impact.frozen} as Prisma.InputJsonValue})
}

async function captureStartedRankingPeriod(tx:Prisma.TransactionClient,campaign:Parameters<typeof beginRankingTargetMutation>[1],activationBoundary?:Date){
  if(process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED==='1'&&rankingPeriodHasStarted(campaign,new Date()))await captureNewPharmacyRankingPeriod(tx,campaign,activationBoundary)
}

async function createPharmacyPrizesInTransaction(
  tx: Prisma.TransactionClient,
  operatorId: string,
  campaign: { id: string; title: string; status: PharmacyCampaignStatus },
  prizes: readonly NormalizedPharmacyPrize[],
) {
  await assertPrizeBadgesAndUniqueness(tx, campaign.id, prizes)
  const created = []
  for (const data of prizes) {
    const prize = await tx.pharmacyPrize.create({ data: { campaignId: campaign.id, ...data } })
    created.push(prize)
    await createAdminActionAudit(tx, { operatorId, action: 'UPDATE_SETTING', operationType: adminAuditOperations.ANGEL_GIFT_PRIZE_UPDATE, targetType: 'PHARMACY_PRIZE', targetId: prize.id, targetTitle: data.name, metadata: { campaignId: campaign.id, type: data.type, badgeId: data.badgeId, weight: data.weight, rewardAmount: data.rewardAmount } as Prisma.InputJsonValue })
  }
  if (campaign.status === 'ACTIVE' || campaign.status === 'SCHEDULED') await getEnabledPrizePool(tx, campaign.id)
  return created
}

export async function createPharmacyCampaign(input: { operatorId: string; data: Record<string, unknown> }) {
  const data = normalizePharmacyCampaignInput(input.data)
  const prizes = Array.isArray(input.data.prizes)
    ? input.data.prizes.flatMap((prize) => prize && typeof prize === 'object' && !Array.isArray(prize) ? normalizePrizeInputs(prize as Record<string, unknown>) : (() => { throw new PharmacyError('INVALID_PRIZE', '奖品参数格式不正确') })())
    : []
  return prisma.$transaction(async (tx) => {
    const campaign = await tx.pharmacyCampaign.create({ data: { ...data, createdById: input.operatorId, updatedById: input.operatorId } })
    await createPharmacyPrizesInTransaction(tx, input.operatorId, campaign, prizes)
    await validateCollectionRewardBadge(tx, campaign.id, data.collectionRewardBadgeId)
    await captureStartedRankingPeriod(tx,campaign,new Date())
    await createAdminActionAudit(tx, { operatorId: input.operatorId, action: 'UPDATE_SETTING', operationType: adminAuditOperations.ANGEL_GIFT_CAMPAIGN_CREATE, targetType: 'PHARMACY_CAMPAIGN', targetId: campaign.id, targetTitle: campaign.title, metadata: { status: campaign.status, drawCost: campaign.drawCost, prizeCount: prizes.length } as Prisma.InputJsonValue })
    return campaign
  })
}

export async function updatePharmacyCampaign(input: { operatorId: string; campaignId: string; data: Record<string, unknown> }) {
  return prisma.$transaction(async (tx) => {
    await lockCampaign(tx, input.campaignId)
    const current = await tx.pharmacyCampaign.findUnique({ where: { id: input.campaignId } })
    if (!current) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在', 404)
    const data = normalizePharmacyCampaignInput(input.data, current)
    await captureStartedRankingPeriod(tx,current)
    if (process.env.ANGEL_GIFT_RANKING_CAPTURE_ENABLED === '1') {
      const ranking = await tx.pharmacyRankingPeriod.findUnique({where:{campaignId:current.id},select:{sealedAt:true}})
      if (ranking?.sealedAt && effectivePharmacyCampaignStatus(data, new Date()) !== 'ENDED') throw new PharmacyError('CAMPAIGN_ENDED', '该主题的歷史榜單已封存，不能重新开放执药', 409)
    }
    await validateCollectionRewardBadge(tx, current.id, data.collectionRewardBadgeId)
    const updated = await tx.pharmacyCampaign.update({ where: { id: current.id }, data: { ...data, updatedById: input.operatorId } })
    if (updated.status === 'ACTIVE' || updated.status === 'SCHEDULED') await getEnabledPrizePool(tx, updated.id)
    await captureStartedRankingPeriod(tx,updated,rankingPeriodHasStarted(current,new Date())?undefined:new Date())
    const operationType = current.status !== updated.status ? adminAuditOperations.ANGEL_GIFT_CAMPAIGN_STATUS : adminAuditOperations.ANGEL_GIFT_CAMPAIGN_UPDATE
    await createAdminActionAudit(tx, { operatorId: input.operatorId, action: 'UPDATE_SETTING', operationType, targetType: 'PHARMACY_CAMPAIGN', targetId: updated.id, targetTitle: updated.title, metadata: { fromStatus: current.status, toStatus: updated.status, drawCost: updated.drawCost } as Prisma.InputJsonValue })
    return updated
  })
}

export async function setPharmacyCdVisual(input: { operatorId: string; campaignId: string; visual: unknown; revision: unknown }) {
  let config
  try {
    config = parseCdVisual(input.visual)
  } catch (error) {
    throw new PharmacyError('INVALID_CAMPAIGN_CONFIG', error instanceof Error ? error.message : 'CD 视觉配置格式不正确')
  }
  return prisma.$transaction(async (tx) => {
    await lockCampaign(tx, input.campaignId)
    const current = await tx.pharmacyCampaign.findUnique({
      where: { id: input.campaignId },
      select: { id: true, title: true, cdVisual: true, updatedAt: true, PharmacyPrize: { select: { id: true } } },
    })
    if (!current) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在', 404)
    if (input.revision !== current.updatedAt.toISOString()) throw new PharmacyError('PRIZE_POOL_CHANGED', '本期配置已经更新，请重新载入后再保存视觉配置。', 409)
    const ids = new Set(current.PharmacyPrize.map(({ id }) => id))
    if (Object.keys(config.sleeves).some((id) => !ids.has(id))) throw new PharmacyError('INVALID_PRIZE', '包含非本期奖品的封面配置。')
    const saved = await tx.pharmacyCampaign.update({
      where: { id: current.id },
      data: { cdVisual: config as Prisma.InputJsonValue, updatedById: input.operatorId },
      select: { updatedAt: true },
    })
    await createAdminActionAudit(tx, {
      operatorId: input.operatorId, action: 'UPDATE_SETTING', operationType: adminAuditOperations.ANGEL_GIFT_CAMPAIGN_UPDATE,
      targetType: 'PHARMACY_CAMPAIGN', targetId: current.id, targetTitle: current.title,
      metadata: { scope: 'CD_VISUAL', before: current.cdVisual, after: config } as Prisma.InputJsonValue,
    })
    return { config, revision: saved.updatedAt.toISOString() }
  })
}

export async function createPharmacyPrize(input: { operatorId: string; campaignId: string; data: Record<string, unknown>; rankingConfirmation?: unknown }) {
  const data = normalizePrizeInput(input.data)
  return prisma.$transaction(async (tx) => {
    await lockCampaign(tx, input.campaignId)
    const campaign = await tx.pharmacyCampaign.findUnique({ where: { id: input.campaignId } })
    if (!campaign) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在', 404)
    await assertPrizeBadgesAndUniqueness(tx, campaign.id, [data])
    const ranking=await beginRankingTargetMutation(tx,campaign)
    const prize = await tx.pharmacyPrize.create({ data: { campaignId: input.campaignId, ...data } })
    await verifyRankingTargetMutation(tx,ranking,input.operatorId,'CREATE_PRIZE',input.rankingConfirmation)
    if (campaign.status === 'ACTIVE' || campaign.status === 'SCHEDULED') await getEnabledPrizePool(tx, campaign.id)
    await createAdminActionAudit(tx, { operatorId: input.operatorId, action: 'UPDATE_SETTING', operationType: adminAuditOperations.ANGEL_GIFT_PRIZE_UPDATE, targetType: 'PHARMACY_PRIZE', targetId: prize.id, targetTitle: data.name, metadata: { campaignId: campaign.id, type: data.type, badgeId: data.badgeId, weight: data.weight, rewardAmount: data.rewardAmount } as Prisma.InputJsonValue })
    return prize
  })
}

export async function createPharmacyPrizes(input: { operatorId: string; campaignId: string; data: Record<string, unknown>; rankingConfirmation?: unknown }) {
  const prizes = normalizePrizeInputs(input.data)
  return prisma.$transaction(async (tx) => {
    await lockCampaign(tx, input.campaignId)
    const campaign = await tx.pharmacyCampaign.findUnique({ where: { id: input.campaignId } })
    if (!campaign) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在', 404)
    const ranking=await beginRankingTargetMutation(tx,campaign)
    const created=await createPharmacyPrizesInTransaction(tx, input.operatorId, campaign, prizes)
    await verifyRankingTargetMutation(tx,ranking,input.operatorId,'CREATE_PRIZES',input.rankingConfirmation)
    return created
  })
}

export async function savePharmacyPrizeProbabilities(input: { operatorId: string; campaignId: string; rows: unknown; rankingConfirmation?: unknown }) {
  if (!Array.isArray(input.rows) || !input.rows.length) throw new PharmacyError('INVALID_PROBABILITY', '请提交完整奖池')
  const requested = new Map<string, { units: number; weight: number; enabled: boolean }>()
  let total = 0
  for (const row of input.rows) {
    const units = parseAngelGiftProbability(row?.probability)
    if (typeof row?.id !== 'string' || requested.has(row.id) || units === null || !Number.isSafeInteger(row.weight) || typeof row.enabled !== 'boolean') {
      throw new PharmacyError('INVALID_PROBABILITY', '概率须为 0–100 的数字，最多四位小数')
    }
    requested.set(row.id, { units, weight: row.weight, enabled: row.enabled })
    total += units
  }
  if (total !== ANGEL_GIFT_PROBABILITY_TOTAL) throw new PharmacyError('INVALID_PROBABILITY_TOTAL', '奖池概率合计必须为 100%')

  return prisma.$transaction(async (tx) => {
    // Serialize with draws, prize edits, and other probability saves.
    await lockCampaign(tx, input.campaignId)
    const campaign = await tx.pharmacyCampaign.findUnique({ where: { id: input.campaignId } })
    if (!campaign) throw new PharmacyError('CAMPAIGN_NOT_FOUND', '主题不存在', 404)
    const ranking=await beginRankingTargetMutation(tx,campaign)
    const current = await tx.pharmacyPrize.findMany({ where: { campaignId: campaign.id }, select: { id: true, weight: true, enabled: true } })
    if (current.length !== requested.size || current.some((row) => {
      const next = requested.get(row.id)
      return !next || next.weight !== row.weight || next.enabled !== row.enabled
    })) throw new PharmacyError('PRIZE_POOL_CHANGED', '奖池已被修改，请重新打开主题后再编辑', 409)

    const changed = current.filter((row) => {
      const units = requested.get(row.id)!.units
      return row.weight !== units || row.enabled !== (units > 0)
    })
    for (const row of changed) {
      const weight = requested.get(row.id)!.units
      await tx.pharmacyPrize.update({ where: { id: row.id }, data: { weight, enabled: weight > 0 } })
    }
    await getEnabledPrizePool(tx, campaign.id)
    await verifyRankingTargetMutation(tx,ranking,input.operatorId,'PROBABILITY',input.rankingConfirmation)
    if (changed.length) await createAdminActionAudit(tx, {
      operatorId: input.operatorId, action: 'UPDATE_SETTING', operationType: adminAuditOperations.ANGEL_GIFT_PRIZE_UPDATE,
      targetType: 'PHARMACY_CAMPAIGN', targetId: campaign.id, targetTitle: campaign.title,
      metadata: { probabilityScale: ANGEL_GIFT_PROBABILITY_TOTAL, changes: changed.map((row) => ({ id: row.id, previousWeight: row.weight, previouslyEnabled: row.enabled, units: requested.get(row.id)!.units })) },
    })
    return current.map((row) => ({ id: row.id, weight: requested.get(row.id)!.units, enabled: requested.get(row.id)!.units > 0 }))
  })
}

export async function updatePharmacyPrize(input: { operatorId: string; prizeId: string; data: Record<string, unknown>; rankingConfirmation?: unknown }) {
  return prisma.$transaction(async (tx) => {
    const target = await tx.pharmacyPrize.findUnique({ where: { id: input.prizeId }, select: { id: true, campaignId: true } })
    if (!target) throw new PharmacyError('INVALID_PRIZE', '奖品不存在', 404)
    await lockCampaign(tx, target.campaignId)
    const current = await tx.pharmacyPrize.findUnique({ where: { id: input.prizeId }, include: { Campaign: true } })
    if (!current) throw new PharmacyError('INVALID_PRIZE', '奖品不存在', 404)
    const data = normalizePrizeInput(input.data.metadataOnly === true ? { ...input.data, weight: current.weight, enabled: current.enabled } : input.data)
    await assertPrizeBadgesAndUniqueness(tx, current.campaignId, [data], current.id)
    const ranking=await beginRankingTargetMutation(tx,current.Campaign)
    const updated = await tx.pharmacyPrize.update({ where: { id: current.id }, data })
    await verifyRankingTargetMutation(tx,ranking,input.operatorId,'UPDATE_PRIZE',input.rankingConfirmation)
    if (current.Campaign.status === 'ACTIVE' || current.Campaign.status === 'SCHEDULED') await getEnabledPrizePool(tx, current.campaignId)
    await createAdminActionAudit(tx, { operatorId: input.operatorId, action: 'UPDATE_SETTING', operationType: adminAuditOperations.ANGEL_GIFT_PRIZE_UPDATE, targetType: 'PHARMACY_PRIZE', targetId: updated.id, targetTitle: data.name, metadata: { campaignId: current.campaignId, type: data.type, weight: data.weight, rewardAmount: data.rewardAmount } as Prisma.InputJsonValue })
    return updated
  })
}

export async function disablePharmacyPrize(input: { operatorId: string; prizeId: string; rankingConfirmation?: unknown }) {
  return prisma.$transaction(async (tx) => {
    const target = await tx.pharmacyPrize.findUnique({ where: { id: input.prizeId }, select: { id: true, campaignId: true } })
    if (!target) throw new PharmacyError('INVALID_PRIZE', '奖品不存在', 404)
    await lockCampaign(tx, target.campaignId)
    const current = await tx.pharmacyPrize.findUnique({ where: { id: input.prizeId }, include: { Campaign: true } })
    if (!current) throw new PharmacyError('INVALID_PRIZE', '奖品不存在', 404)
    const ranking=await beginRankingTargetMutation(tx,current.Campaign)
    const updated = await tx.pharmacyPrize.update({ where: { id: current.id }, data: { enabled: false, weight: 0 } })
    await verifyRankingTargetMutation(tx,ranking,input.operatorId,'DISABLE_PRIZE',input.rankingConfirmation)
    await createAdminActionAudit(tx, { operatorId: input.operatorId, action: 'UPDATE_SETTING', operationType: adminAuditOperations.ANGEL_GIFT_PRIZE_UPDATE, targetType: 'PHARMACY_PRIZE', targetId: current.id, targetTitle: current.name, reason: '停用奖品以保留历史开奖快照', metadata: { campaignId: current.campaignId, softDeleted: true } as Prisma.InputJsonValue })
    if (current.Campaign.status === 'ACTIVE' || current.Campaign.status === 'SCHEDULED') {
      try {
        await getEnabledPrizePool(tx, current.campaignId)
      } catch (error) {
        if (error instanceof PharmacyError) throw new PharmacyError('INVALID_PRIZE_POOL', '不能停用奖池中的最后一个有效奖品')
        throw error
      }
    }
    return updated
  })
}

export async function getAdminPharmacyDraws(campaignId: string, options: { page?: number; pageSize?: number } = {}) {
  const pageSize = Math.min(Math.max(Math.trunc(options.pageSize || 20) || 20, 1), 100)
  const page = Math.max(1, Math.trunc(options.page || 1) || 1)
  const rows = await prisma.pharmacyDraw.findMany({
    where: { campaignId, voidedAt: null },
    orderBy: [{ drawAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * pageSize,
    take: pageSize + 1,
    select: { ...drawSelect, User: { select: { uid: true, nickname: true } } },
  })
  const hasMore = rows.length > pageSize
  return {
    draws: rows.slice(0, pageSize).map((row) => ({ ...serializeDraw(row), drawMode: row.isPity ? 'PITY' as const : 'NORMAL' as const, user: row.User })),
    page,
    pageSize,
    hasMore,
  }
}

export function formatPharmacyHistoryTime(value: string | Date) {
  return formatBeijingMonthDayTime(value)
}
