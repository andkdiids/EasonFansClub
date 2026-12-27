import { randomInt, randomUUID } from 'node:crypto'
import { Prisma, type RedemptionCampaignStatus, type RedemptionCodeStatus, type RedemptionRewardType } from '@prisma/client'
import { createAdminActionAudit } from '@/lib/admin-audit'
import { BadgeServiceError, grantBadgeWithTransaction } from '@/lib/badge-service'
import { grantAvatarFrameWithDb } from '@/lib/avatar-frame-service'
import { resolveAvatarFrameExpiry } from '@/lib/avatar-frame'
import { frameOfferIsClaimable, officialFrameOfferSchema } from '@/lib/official-frame-offer'
import { prisma } from '@/lib/prisma'
import { awardRegistrationFee } from '@/lib/registration-fee'
import { buildXlsx } from '@/lib/xlsx-lite'
import { describeReward, parseRewardSnapshot, type RedemptionRewardSnapshot } from '@/lib/redemption-reward'
import { notifyRedemptionSuccess } from '@/lib/redemption-notifications'

export const REDEMPTION_CODE_PREFIX = 'ECFC-'
/** 排除 O/0/I/1 等易混淆字符。 */
export const REDEMPTION_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const REDEMPTION_CODE_LENGTH = 8
export const REDEMPTION_MAX_GENERATE = 1000
export const REDEMPTION_RECORD_PAGE_SIZE = 20
export const REDEMPTION_CODE_PAGE_SIZE = 50

const CODE_PATTERN = new RegExp(`^${REDEMPTION_CODE_PREFIX}[${REDEMPTION_CODE_ALPHABET}]{${REDEMPTION_CODE_LENGTH}}$`)

export function normalizeRedemptionCode(raw: string) {
  return raw.trim().toUpperCase()
}

export function isValidRedemptionCode(value: string) {
  return CODE_PATTERN.test(value)
}

export function generateRedemptionCode() {
  let body = ''
  for (let index = 0; index < REDEMPTION_CODE_LENGTH; index += 1) {
    body += REDEMPTION_CODE_ALPHABET[randomInt(0, REDEMPTION_CODE_ALPHABET.length)]
  }
  return `${REDEMPTION_CODE_PREFIX}${body}`
}

/** 后台列表默认脱敏：保留前缀与 4 位，其余隐藏。 */
export function maskRedemptionCode(code: string) {
  if (code.length <= 9) return `${code.slice(0, 5)}****`
  return `${code.slice(0, 9)}****`
}

export type RedemptionErrorCode =
  | 'INVALID_CODE_FORMAT'
  | 'CODE_NOT_FOUND'
  | 'CODE_USED'
  | 'ALREADY_PARTICIPATED'
  | 'CAMPAIGN_NOT_STARTED'
  | 'CAMPAIGN_ENDED'
  | 'CAMPAIGN_PAUSED'
  | 'CAMPAIGN_ARCHIVED'
  | 'PRIZE_UNAVAILABLE'
  | 'CAMPAIGN_NOT_FOUND'
  | 'CAMPAIGN_HAS_ACTIVITY'
  | 'INVALID_INPUT'

export class RedemptionCenterError extends Error {
  code: RedemptionErrorCode
  status: number

  constructor(code: RedemptionErrorCode, message: string, status = 400) {
    super(message)
    this.name = 'RedemptionCenterError'
    this.code = code
    this.status = status
  }
}

export type { RedemptionRewardSnapshot } from '@/lib/redemption-reward'
export { describeReward, parseRewardSnapshot } from '@/lib/redemption-reward'

type CampaignInput = {
  name?: unknown
  description?: unknown
  status?: unknown
  startsAt?: unknown
  endsAt?: unknown
  rewardType?: unknown
  badgeId?: unknown
  avatarFrameId?: unknown
  pointsAmount?: unknown
}

const CAMPAIGN_STATUSES: RedemptionCampaignStatus[] = ['DRAFT', 'ACTIVE', 'PAUSED', 'ENDED', 'ARCHIVED']
const REWARD_TYPES: RedemptionRewardType[] = ['BADGE', 'POINTS', 'BADGE_AND_POINTS', 'AVATAR_FRAME']

function parseDate(value: unknown, label: string, fallback?: Date) {
  if (value === undefined) {
    if (fallback) return fallback
    throw new RedemptionCenterError('INVALID_INPUT', `请填写${label}`)
  }
  const date = value instanceof Date ? value : new Date(String(value))
  if (Number.isNaN(date.getTime())) throw new RedemptionCenterError('INVALID_INPUT', `${label}格式不正确`)
  return date
}

function parseText(value: unknown, label: string, max: number, required: boolean, fallback = '') {
  if (value === undefined) {
    if (required && !fallback) throw new RedemptionCenterError('INVALID_INPUT', `请填写${label}`)
    return fallback
  }
  if (typeof value !== 'string') throw new RedemptionCenterError('INVALID_INPUT', `${label}格式不正确`)
  const text = value.trim()
  if (required && !text) throw new RedemptionCenterError('INVALID_INPUT', `请填写${label}`)
  if (text.length > max) throw new RedemptionCenterError('INVALID_INPUT', `${label}最多 ${max} 个字符`)
  return text
}

export async function resolveBadgeSnapshot(badgeId: string) {
  const badge = await prisma.badge.findFirst({
    where: { id: badgeId, isActive: true, isEnabled: true },
    select: { id: true, name: true, iconUrl: true },
  })
  if (!badge) throw new RedemptionCenterError('INVALID_INPUT', '所选勋章不存在或已停用')
  return { id: badge.id, name: badge.name, iconUrl: badge.iconUrl }
}

export async function resolveAvatarFrameSnapshot(id: string, db: Prisma.TransactionClient = prisma) {
  const frame = await db.avatarFrame.findUnique({
    where: { id },
    select: { id: true, name: true, imageUrl: true, status: true, seriesId: true, officialOffer: true,
      defaultValidityType: true, defaultValidityDays: true, defaultExpiresAt: true, MarketProduct: { select: { id: true } } },
  })
  const offer = officialFrameOfferSchema.safeParse(frame?.officialOffer)
  if (!frame || frame.status !== 'ACTIVE' || frame.seriesId || frame.MarketProduct || !offer.success ||
      !offer.data.enabled || offer.data.mode !== 'REDEMPTION_CODE') return null
  return { frame, offer: offer.data }
}

type ResolvedCampaignInput = {
  name: string
  description: string | null
  status: RedemptionCampaignStatus
  startsAt: Date
  endsAt: Date
  rewardType: RedemptionRewardType
  avatarFrameId: string | null
  badgeId: string | null
  badgeName: string | null
  badgeIconUrl: string | null
  pointsAmount: number
}

async function resolveCampaignInput(input: CampaignInput, base?: {
  name: string
  description: string | null
  status: RedemptionCampaignStatus
  startsAt: Date
  endsAt: Date
  rewardType: RedemptionRewardType
  avatarFrameId: string | null
  badgeId: string | null
  badgeName: string | null
  badgeIconUrl: string | null
  pointsAmount: number
}): Promise<ResolvedCampaignInput> {
  const name = parseText(input.name, '活动名称', 120, true, base?.name ?? '')
  const description = input.description === undefined
    ? base?.description ?? null
    : parseText(input.description, '活动描述', 1000, false) || null
  const statusValue = input.status === undefined ? base?.status ?? 'DRAFT' : String(input.status)
  if (!CAMPAIGN_STATUSES.includes(statusValue as RedemptionCampaignStatus)) {
    throw new RedemptionCenterError('INVALID_INPUT', '活动状态无效')
  }
  if (base?.status === 'ARCHIVED') {
    if (statusValue !== 'ARCHIVED') throw new RedemptionCenterError('CAMPAIGN_ARCHIVED', '已归档活动不能恢复或改状态')
  } else if (statusValue === 'ARCHIVED') {
    throw new RedemptionCenterError('INVALID_INPUT', '归档状态只能通过删除活动操作产生')
  }
  const status = statusValue as RedemptionCampaignStatus
  const startsAt = parseDate(input.startsAt, '开始时间', base?.startsAt)
  const endsAt = parseDate(input.endsAt, '截止时间', base?.endsAt)
  if (endsAt.getTime() <= startsAt.getTime()) throw new RedemptionCenterError('INVALID_INPUT', '截止时间必须晚于开始时间')

  const rewardTypeValue = input.rewardType === undefined ? base?.rewardType : String(input.rewardType)
  if (!rewardTypeValue || !REWARD_TYPES.includes(rewardTypeValue as RedemptionRewardType)) {
    throw new RedemptionCenterError('INVALID_INPUT', '奖品类型无效')
  }
  const rewardType = rewardTypeValue as RedemptionRewardType

  const rawPoints = input.pointsAmount === undefined ? base?.pointsAmount ?? 0 : Number(input.pointsAmount)
  if (!Number.isSafeInteger(rawPoints) || rawPoints < 0 || rawPoints > 1_000_000) {
    throw new RedemptionCenterError('INVALID_INPUT', '挂号费金额无效')
  }
  const hasPoints = rewardType === 'POINTS' || rewardType === 'BADGE_AND_POINTS'
  const pointsAmount = hasPoints ? rawPoints : 0
  if (hasPoints && pointsAmount <= 0) {
    throw new RedemptionCenterError('INVALID_INPUT', '挂号费金额必须大于 0')
  }

  let badgeId: string | null = null
  let badgeName: string | null = null
  let badgeIconUrl: string | null = null
  if (rewardType === 'BADGE' || rewardType === 'BADGE_AND_POINTS') {
    const rawBadgeId = input.badgeId === undefined ? base?.badgeId : input.badgeId
    if (typeof rawBadgeId !== 'string' || !rawBadgeId.trim()) {
      throw new RedemptionCenterError('INVALID_INPUT', '请选择要发放的勋章')
    }
    const badge = await resolveBadgeSnapshot(rawBadgeId.trim())
    badgeId = badge.id
    badgeName = badge.name
    badgeIconUrl = badge.iconUrl
  }

  let avatarFrameId: string | null = null
  if (rewardType === 'AVATAR_FRAME') {
    const raw = input.avatarFrameId === undefined ? base?.avatarFrameId : input.avatarFrameId
    const id = typeof raw === 'string' ? raw.trim() : ''
    if (!id || id.length > 191 || !(await resolveAvatarFrameSnapshot(id))) {
      throw new RedemptionCenterError('INVALID_INPUT', '请选择已启用兑换码发放的官方头像框')
    }
    avatarFrameId = id
  }
  return { name, description, status, startsAt, endsAt, rewardType, avatarFrameId, badgeId, badgeName, badgeIconUrl, pointsAmount }
}

export async function createRedemptionCampaign(operatorId: string, input: CampaignInput) {
  const resolved = await resolveCampaignInput(input)
  return prisma.$transaction(async (tx) => {
    const campaign = await tx.redemptionCampaign.create({
      data: { ...resolved, createdById: operatorId },
    })
    await createAdminActionAudit(tx, {
      operatorId,
      action: 'CREATE_ACTIVITY',
      operationType: 'REDEMPTION_CAMPAIGN_CREATE',
      targetType: 'REDEMPTION_CAMPAIGN',
      targetId: campaign.id,
      targetTitle: campaign.name,
      metadata: {
        rewardType: resolved.rewardType,
        badgeId: resolved.badgeId,
        avatarFrameId: resolved.avatarFrameId,
        pointsAmount: resolved.pointsAmount,
        status: resolved.status,
        startsAt: resolved.startsAt.toISOString(),
        endsAt: resolved.endsAt.toISOString(),
      },
    })
    return campaign
  })
}

export async function updateRedemptionCampaign(operatorId: string, campaignId: string, input: CampaignInput) {
  const existing = await prisma.redemptionCampaign.findUnique({ where: { id: campaignId } })
  if (!existing) throw new RedemptionCenterError('CAMPAIGN_NOT_FOUND', '活动不存在', 404)
  const resolved = await resolveCampaignInput(input, existing)
  return prisma.$transaction(async (tx) => {
    const campaign = await tx.redemptionCampaign.update({ where: { id: campaignId }, data: resolved })
    await createAdminActionAudit(tx, {
      operatorId,
      action: 'UPDATE_SETTING',
      operationType: 'REDEMPTION_CAMPAIGN_UPDATE',
      targetType: 'REDEMPTION_CAMPAIGN',
      targetId: campaign.id,
      targetTitle: campaign.name,
      metadata: {
        status: resolved.status,
        rewardType: resolved.rewardType,
        badgeId: resolved.badgeId,
        avatarFrameId: resolved.avatarFrameId,
        pointsAmount: resolved.pointsAmount,
        startsAt: resolved.startsAt.toISOString(),
        endsAt: resolved.endsAt.toISOString(),
      },
    })
    return campaign
  })
}

export type DeleteRedemptionCampaignResult = {
  campaignId: string
  outcome: 'deleted' | 'archived'
  codes: number
  records: number
  reason: 'NO_ACTIVITY' | 'HAS_CODES' | 'HAS_RECORDS'
}

/**
 * 删除或归档兑换码活动。
 *
 * 规则：
 * - 没有任何兑换码、没有任何兑换记录：物理删除。
 * - 已生成兑换码但无兑换记录：归档（禁止级联删除兑换码历史）。
 * - 已有兑换记录或已发放奖品：归档，保留活动、奖品快照、兑换码、兑换记录、
 *   奖励发放记录与后台审计，绝不撤销或修改用户账务。
 *
 * 归档后兑换码不可再兑换（见 campaignAvailability），也不可再生成新码。
 * 整个过程在单一事务内完成；关联数量在事务内重新统计，防止并发生成/兑换
 * 与删除交错；物理删除由外键 onDelete: Restrict 兜底。
 */
export async function deleteOrArchiveRedemptionCampaign(
  operatorId: string,
  campaignId: string,
): Promise<DeleteRedemptionCampaignResult> {
  return prisma.$transaction(async (tx) => {
    const campaign = await tx.redemptionCampaign.findUnique({ where: { id: campaignId } })
    if (!campaign) throw new RedemptionCenterError('CAMPAIGN_NOT_FOUND', '活动不存在', 404)
    if (campaign.status === 'ARCHIVED') {
      return { campaignId, outcome: 'archived', codes: 0, records: 0, reason: 'HAS_CODES' }
    }

    const [codeCount, recordCount] = await Promise.all([
      tx.redemptionCode.count({ where: { campaignId } }),
      tx.redemptionRecord.count({ where: { campaignId } }),
    ])

    if (codeCount === 0 && recordCount === 0) {
      try {
        await tx.redemptionCampaign.delete({ where: { id: campaignId } })
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') {
          throw new RedemptionCenterError('CAMPAIGN_HAS_ACTIVITY', '活动存在关联数据，无法物理删除，请重试归档', 409)
        }
        throw error
      }
      await createAdminActionAudit(tx, {
        operatorId,
        action: 'UPDATE_SETTING',
        operationType: 'REDEMPTION_CAMPAIGN_DELETE',
        targetType: 'REDEMPTION_CAMPAIGN',
        targetId: campaignId,
        targetTitle: campaign.name,
        metadata: { outcome: 'deleted', codeCount: 0, recordCount: 0, reason: 'NO_ACTIVITY' },
      })
      return { campaignId, outcome: 'deleted', codes: 0, records: 0, reason: 'NO_ACTIVITY' }
    }

    await tx.redemptionCampaign.update({
      where: { id: campaignId },
      data: { status: 'ARCHIVED' },
    })
    const reason: DeleteRedemptionCampaignResult['reason'] = recordCount > 0 ? 'HAS_RECORDS' : 'HAS_CODES'
    await createAdminActionAudit(tx, {
      operatorId,
      action: 'UPDATE_SETTING',
      operationType: 'REDEMPTION_CAMPAIGN_ARCHIVED',
      targetType: 'REDEMPTION_CAMPAIGN',
      targetId: campaignId,
      targetTitle: campaign.name,
      metadata: {
        outcome: 'archived',
        codeCount,
        recordCount,
        reason,
        previousStatus: campaign.status,
        note: '归档保留全部兑换码、兑换记录、奖品快照与奖励发放记录，未修改任何用户账务',
        archivedAt: new Date().toISOString(),
      },
    })
    return { campaignId, outcome: 'archived', codes: codeCount, records: recordCount, reason }
  })
}

export async function generateRedemptionCodes(
  operatorId: string,
  campaignId: string,
  quantity: number,
  remark?: string | null,
) {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > REDEMPTION_MAX_GENERATE) {
    throw new RedemptionCenterError('INVALID_INPUT', `生成数量需在 1 到 ${REDEMPTION_MAX_GENERATE} 之间`)
  }
  const campaign = await prisma.redemptionCampaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new RedemptionCenterError('CAMPAIGN_NOT_FOUND', '活动不存在', 404)
  if (campaign.status === 'ENDED') throw new RedemptionCenterError('INVALID_INPUT', '已结束的活动不能继续生成兑换码')
  if (campaign.status === 'ARCHIVED') throw new RedemptionCenterError('CAMPAIGN_ARCHIVED', '已归档活动不能继续生成兑换码')
  if (campaign.rewardType !== 'POINTS' && campaign.badgeId) await resolveBadgeSnapshot(campaign.badgeId)

  const snapshot: RedemptionRewardSnapshot = {
    type: campaign.rewardType,
    badgeId: campaign.badgeId,
    badgeName: campaign.badgeName,
    badgeIconUrl: campaign.badgeIconUrl,
    pointsAmount: campaign.pointsAmount,
  }
  if (campaign.rewardType === 'AVATAR_FRAME') {
    const result = campaign.avatarFrameId ? await resolveAvatarFrameSnapshot(campaign.avatarFrameId) : null
    if (!result) throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '官方头像框暂不可领取')
    const { frame } = result
    snapshot.avatarFrame = { id: frame.id, name: frame.name, imageUrl: frame.imageUrl,
      validity: frame.defaultValidityType, days: frame.defaultValidityDays, endsAt: frame.defaultExpiresAt?.toISOString() ?? null }
    if (!parseRewardSnapshot(snapshot as Prisma.InputJsonValue as Prisma.JsonValue)) {
      throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '头像框有效期配置无效')
    }
  }
  const cleanRemark = typeof remark === 'string' && remark.trim() ? remark.trim().slice(0, 500) : null

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const batchId = randomUUID()
    const codes = new Set<string>()
    while (codes.size < quantity) codes.add(generateRedemptionCode())
    try {
      return await prisma.$transaction(async (tx) => {
        await tx.redemptionCode.createMany({
          data: [...codes].map((code) => ({
            campaignId,
            code,
            batchId,
            remark: cleanRemark,
            rewardSnapshot: snapshot as Prisma.InputJsonValue,
          })),
        })
        await createAdminActionAudit(tx, {
          operatorId,
          action: 'UPDATE_SETTING',
          operationType: 'REDEMPTION_CODE_GENERATE',
          targetType: 'REDEMPTION_CODE_BATCH',
          targetId: batchId,
          targetTitle: campaign.name,
          metadata: { campaignId, quantity, batchId },
        })
        return { batchId, quantity, campaignId }
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') continue
      throw error
    }
  }
  throw new RedemptionCenterError('INVALID_INPUT', '兑换码生成冲突，请稍后重试', 503)
}

function campaignStatsMap(campaignIds: string[], codeGroups: Array<{ campaignId: string; status: RedemptionCodeStatus; _count: { _all: number } }>, recordGroups: Array<{ campaignId: string; _count: { _all: number } }>) {
  const stats = new Map(campaignIds.map((id) => [id, { total: 0, unused: 0, redeemed: 0, records: 0 }]))
  for (const group of codeGroups) {
    const item = stats.get(group.campaignId)
    if (!item) continue
    item.total += group._count._all
    if (group.status === 'UNUSED') item.unused += group._count._all
    if (group.status === 'REDEEMED') item.redeemed += group._count._all
  }
  for (const group of recordGroups) {
    const item = stats.get(group.campaignId)
    if (item) item.records += group._count._all
  }
  return stats
}

export async function listRedemptionCampaigns(options: { includeArchived?: boolean } = {}) {
  const campaigns = await prisma.redemptionCampaign.findMany({
    where: options.includeArchived ? undefined : { status: { not: 'ARCHIVED' } },
    orderBy: { createdAt: 'desc' },
  })
  const ids = campaigns.map((campaign) => campaign.id)
  if (!ids.length) return []
  const [codeGroups, recordGroups] = await Promise.all([
    prisma.redemptionCode.groupBy({ by: ['campaignId', 'status'], where: { campaignId: { in: ids } }, _count: { _all: true } }),
    prisma.redemptionRecord.groupBy({ by: ['campaignId'], where: { campaignId: { in: ids } }, _count: { _all: true } }),
  ])
  const stats = campaignStatsMap(ids, codeGroups, recordGroups)
  return campaigns.map((campaign) => ({ ...campaign, stats: stats.get(campaign.id) }))
}

export async function getRedemptionCampaign(campaignId: string) {
  const campaign = await prisma.redemptionCampaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new RedemptionCenterError('CAMPAIGN_NOT_FOUND', '活动不存在', 404)
  const [codeGroups, recordGroups] = await Promise.all([
    prisma.redemptionCode.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } }),
    prisma.redemptionRecord.groupBy({ by: ['status'], where: { campaignId }, _count: { _all: true } }),
  ])
  const stats = { total: 0, unused: 0, redeemed: 0, disabled: 0, records: 0, failed: 0 }
  for (const group of codeGroups) {
    stats.total += group._count._all
    if (group.status === 'UNUSED') stats.unused += group._count._all
    if (group.status === 'REDEEMED') stats.redeemed += group._count._all
    if (group.status === 'DISABLED') stats.disabled += group._count._all
  }
  for (const group of recordGroups) {
    stats.records += group._count._all
    if (group.status === 'FAILED') stats.failed += group._count._all
  }
  return { ...campaign, stats }
}

export async function listRedemptionCodes(campaignId: string, options: { status?: string; page?: number; reveal?: boolean; batchId?: string } = {}) {
  const page = Math.max(1, Math.trunc(options.page || 1))
  const status = options.status === 'UNUSED' || options.status === 'REDEEMED' || options.status === 'DISABLED'
    ? options.status as RedemptionCodeStatus
    : undefined
  const where: Prisma.RedemptionCodeWhereInput = {
    campaignId,
    ...(status ? { status } : {}),
    ...(options.batchId ? { batchId: options.batchId } : {}),
  }
  const [total, codes] = await Promise.all([
    prisma.redemptionCode.count({ where }),
    prisma.redemptionCode.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * REDEMPTION_CODE_PAGE_SIZE,
      take: REDEMPTION_CODE_PAGE_SIZE,
      include: { record: { select: { userId: true, createdAt: true, status: true } } },
    }),
  ])
  return {
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / REDEMPTION_CODE_PAGE_SIZE)),
    codes: codes.map((code) => ({
      id: code.id,
      code: options.reveal ? code.code : maskRedemptionCode(code.code),
      status: code.status,
      batchId: code.batchId,
      remark: code.remark,
      reward: parseRewardSnapshot(code.rewardSnapshot),
      createdAt: code.createdAt,
      redeemedAt: code.redeemedAt,
      redeemedByUserId: code.record?.userId ?? code.redeemedByUserId,
    })),
  }
}

export async function listRedemptionRecords(campaignId: string, options: { page?: number } = {}) {
  const page = Math.max(1, Math.trunc(options.page || 1))
  const where = { campaignId }
  const [total, records] = await Promise.all([
    prisma.redemptionRecord.count({ where }),
    prisma.redemptionRecord.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * REDEMPTION_RECORD_PAGE_SIZE,
      take: REDEMPTION_RECORD_PAGE_SIZE,
      include: { code: { select: { code: true } } },
    }),
  ])
  const userIds = [...new Set(records.map((record) => record.userId))]
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, uid: true, nickname: true } })
    : []
  const userMap = new Map(users.map((user) => [user.id, user]))
  return {
    total,
    page,
    totalPages: Math.max(1, Math.ceil(total / REDEMPTION_RECORD_PAGE_SIZE)),
    records: records.map((record) => ({
      id: record.id,
      code: maskRedemptionCode(record.code.code),
      status: record.status,
      reward: parseRewardSnapshot(record.rewardSnapshot),
      badgeGranted: record.badgeGranted,
      badgeAlreadyOwned: record.badgeAlreadyOwned,
      pointsAmount: record.pointsAmount,
      errorMessage: record.errorMessage,
      createdAt: record.createdAt,
      completedAt: record.completedAt,
      user: userMap.get(record.userId) ? { uid: userMap.get(record.userId)!.uid, nickname: userMap.get(record.userId)!.nickname } : null,
    })),
  }
}

function campaignAvailability(campaign: { status: RedemptionCampaignStatus; startsAt: Date; endsAt: Date }, now: Date) {
  if (campaign.status === 'ARCHIVED') throw new RedemptionCenterError('CAMPAIGN_ARCHIVED', '活动已归档，兑换码不可使用')
  if (campaign.status === 'PAUSED') throw new RedemptionCenterError('CAMPAIGN_PAUSED', '活动已暂停')
  if (campaign.status === 'ENDED') throw new RedemptionCenterError('CAMPAIGN_ENDED', '活动已结束')
  if (campaign.status === 'DRAFT' || now.getTime() < campaign.startsAt.getTime()) {
    throw new RedemptionCenterError('CAMPAIGN_NOT_STARTED', '活动尚未开始')
  }
  if (now.getTime() > campaign.endsAt.getTime()) throw new RedemptionCenterError('CAMPAIGN_ENDED', '活动已结束')
}

export async function validateRedemptionReward(tx: Prisma.TransactionClient, userId: string, snapshot: RedemptionRewardSnapshot, now: Date) {
  if (snapshot.type === 'BADGE' || snapshot.type === 'BADGE_AND_POINTS') {
    if (!snapshot.badgeId) throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '奖品暂不可领取')
    const badge = await tx.badge.findFirst({
      where: { id: snapshot.badgeId, isActive: true, isEnabled: true },
      select: { id: true },
    })
    if (!badge) throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '奖品暂不可领取')
  }

  const avatarFrame = snapshot.avatarFrame
  if (avatarFrame) {
    await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`
    const user = await tx.user.findUnique({ where: { id: userId }, select: { isDeleted: true, status: true } })
    await tx.$queryRaw`SELECT id FROM AvatarFrame WHERE id = ${avatarFrame.id} FOR UPDATE`
    const configured = await resolveAvatarFrameSnapshot(avatarFrame.id, tx)
    const expiresAt = resolveAvatarFrameExpiry({
      validityType: avatarFrame.validity, validityDays: avatarFrame.days,
      expiresAt: avatarFrame.endsAt ? new Date(avatarFrame.endsAt) : null, from: now,
    })
    if (!user || user.isDeleted || user.status !== 'ACTIVE' || !configured ||
        !frameOfferIsClaimable(configured.offer, now) ||
        (avatarFrame.validity !== 'PERMANENT' && (!expiresAt || expiresAt <= now))) {
      throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '官方头像框暂不可领取')
    }
  }

}

export async function grantRedemptionReward(tx: Prisma.TransactionClient, userId: string, snapshot: RedemptionRewardSnapshot, grantId: string, campaignName: string, now: Date, options?: {includeLedgerEvidence?:boolean}) {
  const avatarFrame = snapshot.avatarFrame
  let frameAlreadyOwned = false
  if (avatarFrame) {
    const held = await tx.userAvatarFrame.findFirst({
      where: { userId, avatarFrameId: avatarFrame.id, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      select: { id: true },
    })
    if (held) frameAlreadyOwned = true
    else {
      const grant = await grantAvatarFrameWithDb(tx, {
        userId, avatarFrameId: avatarFrame.id, sourceType: 'REDEMPTION_CODE', sourceId: grantId,
        idempotencyScope: 'official-avatar-frame:v1',
        validityType: avatarFrame.validity, validityDays: avatarFrame.days,
        expiresAt: avatarFrame.endsAt ? new Date(avatarFrame.endsAt) : null, grantedAt: now,
      })
      if (!grant.created) throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '该头像框不能再次领取')
      await tx.userAvatarFrame.update({ where: { id: grant.recordId }, data: { notifiedAt: now } })
    }
  }

  let badgeGranted = false
  let badgeAlreadyOwned = false
  const newBadgeNames: string[] = []
  const alreadyOwnedBadgeNames: string[] = []
  if (snapshot.type !== 'POINTS' && snapshot.badgeId) {
    try {
      const grant = await grantBadgeWithTransaction(tx, {
        userId,
        badgeId: snapshot.badgeId,
        sourceType: 'REDEMPTION_CODE',
        sourceId: grantId,
        grantReason: `兑换码奖品：${campaignName}`,
        grantKey: `redemption:${grantId}`,
        availabilityMode: 'ADMIN_MANUAL',
      })
      if (grant.skipped && !grant.alreadyOwned) {
        throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '奖品暂不可领取')
      }
      badgeGranted = true
      badgeAlreadyOwned = Boolean(grant.alreadyOwned)
      if (snapshot.badgeName) {
        if (badgeAlreadyOwned) alreadyOwnedBadgeNames.push(snapshot.badgeName)
        else newBadgeNames.push(snapshot.badgeName)
      }
      const derivedIds = (grant.derivedGrants || []).map((item) => item.badgeId)
      if (derivedIds.length) {
        const derivedBadges = await tx.badge.findMany({ where: { id: { in: derivedIds } }, select: { name: true } })
        for (const badge of derivedBadges) newBadgeNames.push(badge.name)
      }
    } catch (error) {
      if (error instanceof RedemptionCenterError) throw error
      if (error instanceof BadgeServiceError) throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '奖品暂不可领取')
      throw error
    }
  }

  let pointLogId:string|null=null
  let ledgerEvidence: Awaited<ReturnType<typeof awardRegistrationFee>>['ledgerEvidence']
  let pointsAwarded = 0
  let pointsBusinessKey: string | null = null
  if (snapshot.type !== 'BADGE' && snapshot.pointsAmount > 0) {
    pointsBusinessKey = `redemption:${grantId}`
    const award = await awardRegistrationFee(tx, {
      userId,
      requestedAmount: snapshot.pointsAmount,
      action: 'USER_REWARD',
      reason: /^packet-[a-f0-9-]{36}$/i.test(grantId) ? `口令红包：${campaignName}` : `兑换码奖品：${campaignName}`,
      businessKey: pointsBusinessKey,
      includeLedgerEvidence:options?.includeLedgerEvidence,
      now,
    })
    pointsAwarded = award.awardedAmount
    pointLogId=award.pointLogId
    ledgerEvidence=award.ledgerEvidence
  }

  return { frameAlreadyOwned, badgeGranted, badgeAlreadyOwned, newBadgeNames, alreadyOwnedBadgeNames, pointsAwarded, pointsBusinessKey, pointLogId, ...(options?.includeLedgerEvidence?{ledgerEvidence}:{}) }
}

export async function redeemCode(userId: string, rawCode: string) {
  const code = normalizeRedemptionCode(rawCode)
  if (!isValidRedemptionCode(code)) throw new RedemptionCenterError('INVALID_CODE_FORMAT', '兑换码格式不正确')

  for (let attempt = 1; ; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const record = await tx.redemptionCode.findUnique({
          where: { code },
          include: { campaign: true },
        })
        if (!record) throw new RedemptionCenterError('CODE_NOT_FOUND', '兑换码不存在', 404)

        const now = new Date()
        campaignAvailability(record.campaign, now)
        if (record.status === 'REDEEMED') throw new RedemptionCenterError('CODE_USED', '兑换码已使用')
        if (record.status === 'DISABLED') throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '奖品暂不可领取')

        const existing = await tx.redemptionRecord.findUnique({
          where: { campaignId_userId: { campaignId: record.campaignId, userId } },
          select: { id: true },
        })
        if (existing) throw new RedemptionCenterError('ALREADY_PARTICIPATED', '你已经参与过该活动')

        const snapshot = parseRewardSnapshot(record.rewardSnapshot)
        if (!snapshot) throw new RedemptionCenterError('PRIZE_UNAVAILABLE', '奖品暂不可领取')
        await validateRedemptionReward(tx, userId, snapshot, now)
        const avatarFrame = snapshot.avatarFrame

        const claimed = await tx.redemptionCode.updateMany({
          where: { id: record.id, status: 'UNUSED' },
          data: { status: 'REDEEMED', redeemedByUserId: userId, redeemedAt: now },
        })
        if (claimed.count !== 1) throw new RedemptionCenterError('CODE_USED', '兑换码已使用')

        const redemption = await tx.redemptionRecord.create({
          data: {
            codeId: record.id,
            campaignId: record.campaignId,
            userId,
            idempotencyKey: `redemption:${record.id}`,
            status: 'PENDING',
            rewardSnapshot: snapshot as Prisma.InputJsonValue,
            pointsAmount: 0,
            attempts: 1,
          },
        })

        const { frameAlreadyOwned, badgeGranted, badgeAlreadyOwned, newBadgeNames, alreadyOwnedBadgeNames, pointsAwarded, pointsBusinessKey, pointLogId } = await grantRedemptionReward(tx, userId, snapshot, redemption.id, record.campaign.name, now)

        const completed = await tx.redemptionRecord.update({
          where: { id: redemption.id },
          data: {
            status: 'GRANTED',
            badgeGranted,
            badgeAlreadyOwned,
            pointsAmount: pointsAwarded,
            pointsBusinessKey,
            completedAt: now,
          },
        })

        await notifyRedemptionSuccess(tx, {
          recordId: redemption.id,
          pointLogId,
          userId,
          campaignName: record.campaign.name,
          newBadgeNames,
          alreadyOwnedBadgeNames,
          pointsAmount: pointsAwarded,
          avatarFrame: avatarFrame ? { name: avatarFrame.name, alreadyOwned: frameAlreadyOwned } : undefined,
        })

        const messages: string[] = []
        if (avatarFrame) messages.push(frameAlreadyOwned ? '你已拥有头像框「' + avatarFrame.name + '」，未重复发放' : '已发放头像框「' + avatarFrame.name + '」')
        if (badgeGranted) {
          messages.push(badgeAlreadyOwned
            ? `你已拥有勋章「${snapshot.badgeName || ''}」，未重复发放`
            : `已发放勋章「${snapshot.badgeName || ''}」`)
        }
        if (pointsAwarded > 0) messages.push(`已发放挂号费 ${pointsAwarded}`)

        return {
          record: completed,
          code: maskRedemptionCode(record.code),
          campaign: { id: record.campaign.id, name: record.campaign.name },
          reward: snapshot,
          badgeGranted,
          badgeAlreadyOwned,
          pointsAwarded,
          messages,
        }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034' && attempt < 3) {
        continue
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const target = Array.isArray(error.meta?.target) ? error.meta.target.join(',') : String(error.meta?.target || '')
        if (target.includes('campaignId') || target.includes('userId')) {
          throw new RedemptionCenterError('ALREADY_PARTICIPATED', '你已经参与过该活动')
        }
        throw new RedemptionCenterError('CODE_USED', '兑换码已使用')
      }
      throw error
    }
  }
}

export async function listUserRedemptions(userId: string) {
  const records = await prisma.redemptionRecord.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: { campaign: { select: { name: true } }, code: { select: { code: true } } },
  })
  return records.map((record) => ({
    id: record.id,
    campaignName: record.campaign.name,
    code: maskRedemptionCode(record.code.code),
    status: record.status,
    reward: parseRewardSnapshot(record.rewardSnapshot),
    pointsAmount: record.pointsAmount,
    badgeGranted: record.badgeGranted,
    createdAt: record.createdAt,
    completedAt: record.completedAt,
  }))
}

export type RedemptionExportFilter = 'all' | 'unused' | 'redeemed'

export async function buildRedemptionExport(operatorId: string, campaignId: string, filter: RedemptionExportFilter) {
  const campaign = await prisma.redemptionCampaign.findUnique({ where: { id: campaignId } })
  if (!campaign) throw new RedemptionCenterError('CAMPAIGN_NOT_FOUND', '活动不存在', 404)

  const where: Prisma.RedemptionCodeWhereInput = { campaignId }
  if (filter === 'unused') where.status = 'UNUSED'
  if (filter === 'redeemed') where.status = 'REDEEMED'

  const codes = await prisma.redemptionCode.findMany({
    where,
    orderBy: { createdAt: 'asc' },
    include: { record: { select: { userId: true, createdAt: true } } },
  })
  const userIds = [...new Set(codes.map((code) => code.record?.userId).filter((value): value is string => Boolean(value)))]
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, uid: true } })
    : []
  const uidMap = new Map(users.map((user) => [user.id, user.uid]))

  const formatTime = (value: Date | null | undefined) => value
    ? new Intl.DateTimeFormat('zh-CN', {
      timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).format(value)
    : ''
  const statusLabel = (status: RedemptionCodeStatus) => status === 'REDEEMED' ? '已兑换' : status === 'DISABLED' ? '已停用' : '未兑换'

  const rows: Array<Array<string | number>> = [[
    '兑换码', '活动名称', '奖品描述', '状态', '创建时间', '兑换时间', '兑换用户 UID', '备注',
  ]]
  for (const code of codes) {
    rows.push([
      code.code,
      campaign.name,
      describeReward(parseRewardSnapshot(code.rewardSnapshot) || {
        type: campaign.rewardType, badgeId: campaign.badgeId, badgeName: campaign.badgeName,
        badgeIconUrl: campaign.badgeIconUrl, pointsAmount: campaign.pointsAmount,
      }),
      statusLabel(code.status),
      formatTime(code.createdAt),
      formatTime(code.record?.createdAt ?? code.redeemedAt),
      code.record?.userId ? uidMap.get(code.record.userId) ?? '' : '',
      code.remark ?? '',
    ])
  }

  const buffer = buildXlsx('兑换码', rows)
  await createAdminActionAudit(prisma, {
    operatorId,
    action: 'UPDATE_SETTING',
    operationType: 'REDEMPTION_CODE_EXPORT',
    targetType: 'REDEMPTION_CAMPAIGN',
    targetId: campaignId,
    targetTitle: campaign.name,
    metadata: { filter, count: codes.length },
  })
  const dateKey = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(new Date())
  return { buffer, count: codes.length, filename: `${campaign.name}-兑换码-${filter}-${dateKey}.xlsx` }
}

export async function listBadgeOptions() {
  const badges = await prisma.badge.findMany({
    where: { isActive: true, isEnabled: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, iconUrl: true, category: true, rarity: true },
    take: 500,
  })
  return badges
}
