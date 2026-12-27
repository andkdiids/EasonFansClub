import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { hasValidActivityParticipation } from '@/lib/activity-participation'
import { grantAvatarFrameWithDb, notifyAvatarFrameGranted } from '@/lib/avatar-frame-service'
import type { AvatarFrameValidityType } from '@/lib/avatar-frame'

export const ACTIVITY_AVATAR_FRAME_SOURCE = 'ACTIVITY'

export type GrantEligibleActivityAvatarFramesOptions = {
  activityId?: string
  registrationId?: string
  userId?: string
  now?: Date
  batchSize?: number
}

export type ActivityAvatarFrameGrantSummary = {
  scannedActivities: number
  scannedRegistrations: number
  granted: number
  duplicate: number
  failed: number
  failures: string[]
}

type RegistrationRow = {
  id: string
  activityId: string
  userId: string
  status: string
  verifiedAt: Date | null
  checkedInAt: Date | null
  checkInSource: string | null
}

function clampBatchSize(value: number | undefined) {
  return Math.min(Math.max(Number.isSafeInteger(value) ? value! : 200, 1), 500)
}

/**
 * 复用与勋章奖励完全一致的参与资格判定：
 * - 需要核销的活动只在核销后发放，绝不因为“已报名”提前发放；
 * - NONE 核销模式的活动在活动结束后才发放；
 * - 活动必须是 PUBLISHED。
 */
async function loadEligibleRegistrations(
  activity: { id: string; endsAt: Date | null; verificationMode: string; status: string },
  options: GrantEligibleActivityAvatarFramesOptions,
  now: Date,
  batchSize: number,
) {
  if (activity.verificationMode !== 'NONE' && activity.verificationMode !== 'MANUAL' && activity.verificationMode !== 'QR') return []
  if (activity.verificationMode === 'NONE' && (!activity.endsAt || now < activity.endsAt)) return []

  const rows: RegistrationRow[] = []
  let cursor: string | undefined
  while (true) {
    const where: Prisma.ActivityRegistrationWhereInput = {
      activityId: activity.id,
      status: 'ACTIVE',
      ...(activity.verificationMode === 'NONE' ? {} : { checkInSource: { in: ['MANUAL', 'QR'] as const }, verifiedAt: { not: null } }),
      ...(options.registrationId ? { id: options.registrationId } : {}),
      ...(options.userId ? { userId: options.userId } : {}),
      ...(cursor ? { id: { gt: cursor } } : {}),
      User: { status: 'ACTIVE', isDeleted: false },
    }
    const page = await prisma.activityRegistration.findMany({
      where,
      orderBy: { id: 'asc' },
      take: batchSize,
      select: { id: true, activityId: true, userId: true, status: true, verifiedAt: true, checkedInAt: true, checkInSource: true },
    })
    if (!page.length) break
    rows.push(...page.filter((row) => hasValidActivityParticipation(row, activity.endsAt, now, activity.verificationMode, activity.status)))
    cursor = page.at(-1)?.id
    if (page.length < batchSize || options.registrationId) break
  }
  return rows
}

/**
 * 活动头像框奖励发放。调用点与勋章奖励保持一致（核销后钩子 + 定时补偿），
 * 事务内重新校验资格，避免并发核销或重试造成重复发放。
 */
export async function grantEligibleActivityAvatarFrames(
  options: GrantEligibleActivityAvatarFramesOptions = {},
): Promise<ActivityAvatarFrameGrantSummary> {
  const now = options.now || new Date()
  const batchSize = clampBatchSize(options.batchSize)
  const rewards = await prisma.activityAvatarFrameReward.findMany({
    where: {
      enabled: true,
      ...(options.activityId ? { activityId: options.activityId } : {}),
      Activity: { status: 'PUBLISHED' },
      AvatarFrame: { status: 'ACTIVE', seriesId: null },
      OR: [{ grantAt: null }, { grantAt: { lte: now } }],
    },
    select: {
      activityId: true,
      avatarFrameId: true,
      validityType: true,
      validityDays: true,
      expiresAt: true,
      allowRepeat: true,
      Activity: { select: { id: true, title: true, status: true, endsAt: true, verificationMode: true } },
      AvatarFrame: { select: { id: true, name: true, imageUrl: true } },
    },
  })

  const summary: ActivityAvatarFrameGrantSummary = {
    scannedActivities: new Set(rewards.map((reward) => reward.activityId)).size,
    scannedRegistrations: 0,
    granted: 0,
    duplicate: 0,
    failed: 0,
    failures: [],
  }

  for (const reward of rewards) {
    const activity = reward.Activity
    const registrations = await loadEligibleRegistrations(activity, options, now, batchSize)
    summary.scannedRegistrations += registrations.length

    for (const registration of registrations) {
      try {
        const outcome = await prisma.$transaction(async (tx) => {
          await tx.$queryRaw<Array<{ id: string }>>`SELECT \`id\` FROM \`Activity\` WHERE \`id\` = ${activity.id} FOR UPDATE`
          const lock = await tx.$queryRaw<Array<{ id: string }>>`SELECT \`id\` FROM \`ActivityRegistration\` WHERE \`id\` = ${registration.id} FOR UPDATE`
          if (!lock.length) return null
          const current = await tx.activityRegistration.findUnique({
            where: { id: registration.id },
            select: { id: true, activityId: true, userId: true, status: true, verifiedAt: true, checkedInAt: true, checkInSource: true },
          })
          if (!current || current.activityId !== activity.id || current.userId !== registration.userId) return null
          if (!hasValidActivityParticipation(current, activity.endsAt, now, activity.verificationMode, activity.status)) return null

          // allowRepeat=false：同一活动对同一用户只发一次；true：每次核销事件各发一次（用于续期）。
          const scope = reward.allowRepeat
            ? `activity:${activity.id}:registration:${registration.id}`
            : `activity:${activity.id}`

          return grantAvatarFrameWithDb(tx, {
            userId: current.userId,
            avatarFrameId: reward.avatarFrameId,
            sourceType: ACTIVITY_AVATAR_FRAME_SOURCE,
            sourceId: activity.id,
            sourceLabel: `活动奖励 · ${activity.title}`.slice(0, 120),
            grantReason: `参加活动「${activity.title}」后获得`,
            validityType: reward.validityType as AvatarFrameValidityType,
            validityDays: reward.validityDays,
            expiresAt: reward.expiresAt,
            idempotencyScope: scope,
            grantedAt: now,
          }).then((result) => ({ ...result, userId: current.userId }))
        })

        if (!outcome) continue
        if (outcome.created) {
          summary.granted += 1
          await notifyAvatarFrameGranted({
            userId: outcome.userId,
            recordId: outcome.recordId,
            frameName: reward.AvatarFrame.name,
            imageUrl: reward.AvatarFrame.imageUrl,
            sourceLabel: `活动奖励 · ${activity.title}`,
            expiresAt: outcome.expiresAt,
          })
        } else {
          summary.duplicate += 1
        }
      } catch (error) {
        summary.failed += 1
        if (summary.failures.length < 50) {
          summary.failures.push(`${registration.userId}:${reward.avatarFrameId}:${error instanceof Error ? error.message : '发放失败'}`)
        }
        console.error('[activity.avatar-frame-reward.grant]', { activityId: activity.id, registrationId: registration.id, error })
      }
    }
  }

  return summary
}
