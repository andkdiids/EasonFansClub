import type { Prisma, RedemptionRewardType } from '@prisma/client'

export type RedemptionRewardSnapshot = {
  type: RedemptionRewardType
  badgeId: string | null
  badgeName: string | null
  badgeIconUrl: string | null
  pointsAmount: number
  avatarFrame?: { id: string; name: string; imageUrl: string; validity: 'PERMANENT' | 'DAYS' | 'FIXED_DATE'; days: number | null; endsAt: string | null }
}

export function parseRewardSnapshot(value: Prisma.JsonValue | null | undefined): RedemptionRewardSnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const type = record.type
  if (type === 'AVATAR_FRAME') {
    const frame = record.avatarFrame
    if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return null
    const { id, name, imageUrl, validity, days, endsAt } = frame as Record<string, unknown>
    if (typeof id !== 'string' || !id || typeof name !== 'string' || !name || typeof imageUrl !== 'string' || !imageUrl) return null
    if (validity !== 'PERMANENT' && validity !== 'DAYS' && validity !== 'FIXED_DATE') return null
    if (validity === 'DAYS' && (typeof days !== 'number' || !Number.isSafeInteger(days) || days < 1)) return null
    if (validity === 'FIXED_DATE' && (typeof endsAt !== 'string' || !Number.isFinite(Date.parse(endsAt)))) return null
    return { type, badgeId: null, badgeName: null, badgeIconUrl: null, pointsAmount: 0, avatarFrame: {
      id, name, imageUrl, validity, days: validity === 'DAYS' ? days as number : null,
      endsAt: validity === 'FIXED_DATE' ? endsAt as string : null,
    } }
  }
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
  if (snapshot.type === 'AVATAR_FRAME') return snapshot.avatarFrame ? `头像框「${snapshot.avatarFrame.name}」` : '头像框'
  const parts: string[] = []
  if (snapshot.type !== 'POINTS' && snapshot.badgeName) parts.push(`勋章「${snapshot.badgeName}」`)
  if (snapshot.type !== 'BADGE' && snapshot.pointsAmount > 0) parts.push(`${snapshot.pointsAmount} 挂号费`)
  return parts.join(' + ') || '奖品'
}
