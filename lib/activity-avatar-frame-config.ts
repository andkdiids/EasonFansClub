import type { Prisma, PrismaClient } from '@prisma/client'
import { ActivityConfigurationError } from '@/lib/activity-registration'
import { isAvatarFrameValidityType, type AvatarFrameValidityType } from '@/lib/avatar-frame'
import { parseActivityDateInput } from '@/lib/activity'
import { lockSeriesFrame } from '@/lib/avatar-frame-series'

export type ActivityAvatarFrameRewardInput = {
  enabled?: boolean
  avatarFrameId?: string | null
  validityType?: string | null
  validityDays?: number | string | null
  expiresAt?: string | Date | null
  allowRepeat?: boolean
  grantAt?: string | Date | null
}

export type ActivityAvatarFrameRewardView = {
  avatarFrameId: string
  frameName: string
  frameImageUrl: string
  enabled: boolean
  validityType: AvatarFrameValidityType
  validityDays: number | null
  expiresAt: string | null
  allowRepeat: boolean
  grantAt: string | null
}

const MAX_VALIDITY_DAYS = 3650

function parseValidityDays(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  const days = Number(value)
  if (!Number.isSafeInteger(days) || days <= 0 || days > MAX_VALIDITY_DAYS) {
    throw new ActivityConfigurationError(`有效天数必须是 1-${MAX_VALIDITY_DAYS} 的整数`)
  }
  return days
}

/**
 * 活动头像框奖励配置。与勋章奖励的 ActivityReward 表并列独立，
 * 因此不会改变既有勋章奖励的任何语义或唯一约束。
 */
export async function syncActivityAvatarFrameReward(
  tx: Prisma.TransactionClient,
  activityId: string,
  raw: unknown,
) {
  if (raw === undefined) return
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as ActivityAvatarFrameRewardInput : null
  const avatarFrameId = typeof record?.avatarFrameId === 'string' ? record.avatarFrameId.trim() : ''
  const enabled = record?.enabled !== false
  if (!avatarFrameId || !enabled) {
    await tx.activityAvatarFrameReward.deleteMany({ where: { activityId } })
    return
  }

  const validityType: AvatarFrameValidityType = isAvatarFrameValidityType(record?.validityType) ? record.validityType : 'PERMANENT'
  const validityDays = validityType === 'DAYS' ? parseValidityDays(record?.validityDays) : null
  if (validityType === 'DAYS' && !validityDays) throw new ActivityConfigurationError('请填写头像框有效天数')

  let expiresAt: Date | null = null
  if (validityType === 'FIXED_DATE') {
    const parsed = record?.expiresAt ? parseActivityDateInput(record.expiresAt) : null
    if (!parsed) throw new ActivityConfigurationError('请填写头像框统一截止时间（北京时间）')
    expiresAt = parsed
  }

  let grantAt: Date | null = null
  if (record?.grantAt) {
    const parsed = parseActivityDateInput(record.grantAt)
    if (!parsed) throw new ActivityConfigurationError('头像框统一发放时间无效，请使用北京时间的日期和分钟')
    grantAt = parsed
  }

  const membership = await lockSeriesFrame(tx, avatarFrameId)
  if (membership?.seriesId) throw new ActivityConfigurationError('系列头像框仅允许用户本人手动选择领取')
  const frame = await tx.avatarFrame.findUnique({ where: { id: avatarFrameId }, select: { id: true, status: true } })
  if (!frame || frame.status !== 'ACTIVE') throw new ActivityConfigurationError('请选择有效且启用中的头像框')

  await tx.activityAvatarFrameReward.upsert({
    where: { activityId },
    update: { avatarFrameId, enabled: true, validityType, validityDays, expiresAt, allowRepeat: record?.allowRepeat === true, grantAt },
    create: { activityId, avatarFrameId, enabled: true, validityType, validityDays, expiresAt, allowRepeat: record?.allowRepeat === true, grantAt },
  })
}

export function serializeActivityAvatarFrameReward(row: {
  avatarFrameId: string
  enabled: boolean
  validityType: string
  validityDays: number | null
  expiresAt: Date | null
  allowRepeat: boolean
  grantAt: Date | null
  AvatarFrame: { name: string; imageUrl: string }
}): ActivityAvatarFrameRewardView {
  return {
    avatarFrameId: row.avatarFrameId,
    frameName: row.AvatarFrame.name,
    frameImageUrl: row.AvatarFrame.imageUrl,
    enabled: row.enabled,
    validityType: isAvatarFrameValidityType(row.validityType) ? row.validityType : 'PERMANENT',
    validityDays: row.validityDays,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    allowRepeat: row.allowRepeat,
    grantAt: row.grantAt?.toISOString() ?? null,
  }
}

/** 后台活动列表/详情一次性批量读取头像框奖励配置，避免逐活动查询。 */
export async function loadActivityAvatarFrameRewards(db: PrismaClient | Prisma.TransactionClient, activityIds: string[]) {
  if (!activityIds.length) return {} as Record<string, ActivityAvatarFrameRewardView>
  const rows = await db.activityAvatarFrameReward.findMany({
    where: { activityId: { in: activityIds } },
    select: {
      activityId: true,
      avatarFrameId: true,
      enabled: true,
      validityType: true,
      validityDays: true,
      expiresAt: true,
      allowRepeat: true,
      grantAt: true,
      AvatarFrame: { select: { name: true, imageUrl: true } },
    },
  })
  const map: Record<string, ActivityAvatarFrameRewardView> = {}
  for (const row of rows) map[row.activityId] = serializeActivityAvatarFrameReward(row)
  return map
}
