import {rewardNoticeLink} from '@/lib/reward-notice-link'
import { Prisma, type PrismaClient } from '@prisma/client'
import { createAdminActionAudit } from '@/lib/admin-audit'
import { createNotificationWithDb } from '@/lib/notification-write'
import { prisma } from '@/lib/prisma'
import { parseRewardSnapshot } from '@/lib/redemption-reward'

export const REDEMPTION_NOTIFICATION_TITLE = '还有什么可以送给你'
export const REDEMPTION_NOTIFICATION_LINK = '/material-redemptions/me?tab=codes#history'
export const REDEMPTION_NOTIFICATION_KEY_PREFIX = 'redemption-success:'

export function redemptionNotificationKey(recordId: string) {
  return `${REDEMPTION_NOTIFICATION_KEY_PREFIX}${recordId}`
}

export type RedemptionNotificationContentInput = {
  campaignName: string
  newBadgeNames?: readonly string[]
  alreadyOwnedBadgeNames?: readonly string[]
  pointsAmount?: number
  avatarFrame?: { name: string; alreadyOwned: boolean }
}

/** 只描述实际发放的奖品；已拥有勋章单独说明，不写成“新获得”。 */
export function buildRedemptionNotificationContent(input: RedemptionNotificationContentInput) {
  const badges = (input.newBadgeNames || []).map((name) => name.trim()).filter(Boolean)
  const alreadyOwned = (input.alreadyOwnedBadgeNames || []).map((name) => name.trim()).filter(Boolean)
  const points = Number.isSafeInteger(input.pointsAmount) ? Math.max(0, input.pointsAmount || 0) : 0

  const lines = [`恭喜你成功兑换「${input.campaignName}」！`]
  if (badges.length || points > 0) {
    lines.push('本次获得：')
    for (const name of badges) lines.push(`勋章「${name}」`)
    if (points > 0) lines.push(`${points} 挂号费`)
  }
  if (input.avatarFrame) lines.push((input.avatarFrame.alreadyOwned ? '你已拥有头像框「' : '已发放头像框「') + input.avatarFrame.name + '」')
  if (alreadyOwned.length) {
    lines.push(`你已拥有${alreadyOwned.map((name) => `勋章「${name}」`).join('、')}，本次未重复发放。`)
  }
  lines.push('奖品已自动发放至你的账户，请查收这份专属于你的礼物。')
  return { title: REDEMPTION_NOTIFICATION_TITLE, content: lines.join('\n') }
}

export async function notifyRedemptionSuccess(
  tx: Prisma.TransactionClient,
  input: {
    recordId: string
    pointLogId?: string|null
    userId: string
    campaignName: string
    newBadgeNames: readonly string[]
    alreadyOwnedBadgeNames: readonly string[]
    pointsAmount: number
    avatarFrame?: { name: string; alreadyOwned: boolean }
  },
) {
  const { title, content } = buildRedemptionNotificationContent({
    campaignName: input.campaignName,
    newBadgeNames: input.newBadgeNames,
    alreadyOwnedBadgeNames: input.alreadyOwnedBadgeNames,
    pointsAmount: input.pointsAmount,
    avatarFrame: input.avatarFrame,
  })
  const key = redemptionNotificationKey(input.recordId)
  const existing = await tx.notification.findUnique({
    where: { recipientId_key: { recipientId: input.userId, key } },
    select: { id: true },
  })
  if (existing) return existing
  return createNotificationWithDb(tx, {
    data: {
      type: 'SYSTEM',
      title,
      content,
      link: input.pointsAmount>0 ? rewardNoticeLink(input.pointLogId) : REDEMPTION_NOTIFICATION_LINK,
      recipientId: input.userId,
      key,
      isRead: false,
    },
  }, { operation: 'redemption.success-notification', userId: input.userId })
}

export type RedemptionBackfillOptions = {
  apply: boolean
  operatorId: string
  limit?: number
}

export type RedemptionBackfillResult = {
  applied: boolean
  scanned: number
  pending: number
  sent: number
  skippedExisting: number
  skippedNoEvidence: number
  skippedNoReward: number
  reasons: Array<{ recordId: string; reason: string }>
}

/**
 * 历史成功兑换通知补发。只读扫描默认 dry-run；apply 时仅写 Notification，
 * 不触碰兑换码、兑换记录、勋章、挂号费或兑换时间。
 */
export async function backfillRedemptionNotifications(options: RedemptionBackfillOptions): Promise<RedemptionBackfillResult> {
  const limit = Math.min(5000, Math.max(1, Math.trunc(options.limit || 2000)))
  const records = await prisma.redemptionRecord.findMany({
    where: { status: 'GRANTED' },
    orderBy: { createdAt: 'asc' },
    take: limit,
    include: { campaign: { select: { name: true } } },
  })
  const keys = records.map((record) => redemptionNotificationKey(record.id))
  const existing = keys.length
    ? await prisma.notification.findMany({ where: { key: { in: keys } }, select: { key: true } })
    : []
  const existingKeys = new Set(existing.map((item) => item.key).filter((key): key is string => Boolean(key)))

  const result: RedemptionBackfillResult = {
    applied: options.apply,
    scanned: records.length,
    pending: 0,
    sent: 0,
    skippedExisting: 0,
    skippedNoEvidence: 0,
    skippedNoReward: 0,
    reasons: [],
  }

  for (const record of records) {
    const key = redemptionNotificationKey(record.id)
    if (existingKeys.has(key)) {
      result.skippedExisting += 1
      continue
    }
    const snapshot = parseRewardSnapshot(record.rewardSnapshot)
    if (!snapshot) {
      result.skippedNoEvidence += 1
      result.reasons.push({ recordId: record.id, reason: 'REWARD_SNAPSHOT_INVALID' })
      continue
    }

    let badgeEvidence = !record.badgeGranted
    if (record.badgeGranted && snapshot.badgeId) {
      const [sourceCount, badgeCount] = await Promise.all([
        prisma.userBadgeSource.count({
          where: { userId: record.userId, badgeId: snapshot.badgeId, sourceType: 'REDEMPTION_CODE', sourceId: record.id },
        }),
        prisma.userBadge.count({
          where: { userId: record.userId, badgeId: snapshot.badgeId, status: { in: ['ACTIVE', 'GRAYED'] } },
        }),
      ])
      badgeEvidence = sourceCount > 0 || badgeCount > 0
    }

    let pointLogId:string|null=null
    let pointsEvidence = record.pointsAmount <= 0
    if (record.pointsAmount > 0) {
      const ledger = await prisma.pointLog.findUnique({
        where: { businessKey: `redemption:${record.id}` },
        select: { points: true,id:true,userId:true },
      })
      pointsEvidence = Boolean(ledger && ledger.userId===record.userId && ledger.points === record.pointsAmount)
      if (pointsEvidence) pointLogId=ledger!.id
    }

    if (!badgeEvidence || !pointsEvidence) {
      result.skippedNoEvidence += 1
      result.reasons.push({ recordId: record.id, reason: !badgeEvidence ? 'BADGE_EVIDENCE_MISSING' : 'POINTS_EVIDENCE_MISSING' })
      continue
    }
    if (!record.badgeGranted && record.pointsAmount <= 0) {
      result.skippedNoReward += 1
      result.reasons.push({ recordId: record.id, reason: 'NO_ACTUAL_REWARD' })
      continue
    }

    result.pending += 1
    if (!options.apply) continue

    const newBadgeNames = record.badgeGranted && !record.badgeAlreadyOwned && snapshot.badgeName ? [snapshot.badgeName] : []
    const alreadyOwnedBadgeNames = record.badgeAlreadyOwned && snapshot.badgeName ? [snapshot.badgeName] : []
    const { title, content } = buildRedemptionNotificationContent({
      campaignName: record.campaign.name,
      newBadgeNames,
      alreadyOwnedBadgeNames,
      pointsAmount: record.pointsAmount,
    })
    try {
      await prisma.notification.create({
        data: {
          type: 'SYSTEM',
          title,
          content,
          link: pointLogId ? rewardNoticeLink(pointLogId) : REDEMPTION_NOTIFICATION_LINK,
          recipientId: record.userId,
          key,
          isRead: false,
        },
      })
      result.sent += 1
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        result.skippedExisting += 1
        continue
      }
      throw error
    }
  }

  if (options.apply) {
    await createAdminActionAudit(prisma as PrismaClient, {
      operatorId: options.operatorId,
      action: 'UPDATE_SETTING',
      operationType: 'REDEMPTION_NOTIFICATION_BACKFILL',
      targetType: 'REDEMPTION_NOTIFICATION_BACKFILL',
      targetId: `backfill-${Date.now()}`,
      targetTitle: '兑换成功通知补发',
      metadata: {
        scanned: result.scanned,
        pending: result.pending,
        sent: result.sent,
        skippedExisting: result.skippedExisting,
        skippedNoEvidence: result.skippedNoEvidence,
        skippedNoReward: result.skippedNoReward,
        sampleRecordIds: result.reasons.slice(0, 50).map((item) => item.recordId),
      },
    })
  }
  return result
}
