import type { Prisma, RedemptionRewardType } from '@prisma/client'

export type RedemptionRewardSnapshot = {
  type: RedemptionRewardType
  badgeId: string | null
  badgeName: string | null
  badgeIconUrl: string | null
  pointsAmount: number
}

export function parseRewardSnapshot(value: Prisma.JsonValue | null | undefined): RedemptionRewardSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const type = record.type
  if (type !== 'BADGE' && type !== 'POINTS' && type !== 'BADGE_AND_POINTS') return null
  const pointsAmount = Number(record.pointsAmount)
  return {
    type,
    badgeId: typeof record.badgeId === 'string' ? record.badgeId : null,
    badgeName: typeof record.badgeName === 'string' ? record.badgeName : null,
    badgeIconUrl: typeof record.badgeIconUrl === 'string' ? record.badgeIconUrl : null,
    pointsAmount: Number.isFinite(pointsAmount) && pointsAmount > 0 ? Math.trunc(pointsAmount) : 0,
  }
}

export function describeReward(snapshot: RedemptionRewardSnapshot) {
  const parts: string[] = []
  if (snapshot.type !== 'POINTS' && snapshot.badgeName) parts.push(`勋章「${snapshot.badgeName}」`)
  if (snapshot.type !== 'BADGE' && snapshot.pointsAmount > 0) parts.push(`${snapshot.pointsAmount} 挂号费`)
  return parts.join(' + ') || '奖品'
}
