import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { isAnnualMemoirPlatform } from '@/lib/annual-memoir-platforms'

const maxRows = 100
function platformFromSnapshot(value: unknown) {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const data = raw.entry && typeof raw.entry === 'object' ? raw.entry as Record<string, unknown> : raw
  return typeof data.platformKey === 'string' && isAnnualMemoirPlatform(data.platformKey) ? data.platformKey : null
}
export function annualShareFeeLedgerKey(activityId: string, userId: string, platform: string) {
  return 'annual-memoir-share:' + createHash('sha256').update(JSON.stringify([activityId, userId, platform.toLowerCase()])).digest('hex')
}
export async function readAnnualShareRewardAudit(db: PrismaClient, activityId: string, badgeId: string | null, after?: string) {
  const grants = await db.topicActivityRewardGrant.findMany({
    where: { activityId, origin: { in: ['PLATFORM', 'BADGE', 'FIXED'] }, ...(after ? { id: { gt: after } } : {}) },
    take: maxRows + 1, orderBy: { id: 'asc' },
    select: { id: true, userId: true, kind: true, origin: true, status: true, points: true, badgeId: true, grantKey: true, rewardSnapshot: true, grantedAt: true },
  })
  const rows = grants.slice(0, maxRows)
  const keys = rows.map(row => {
    const platform = row.origin === 'PLATFORM' ? platformFromSnapshot(row.rewardSnapshot) : null
    return { ...row, receiptKey: platform ? annualShareFeeLedgerKey(activityId, row.userId, platform) : row.grantKey }
  })
  const feeKeys = keys.filter(row => row.kind === 'POINTS').map(row => row.receiptKey)
  const users = [...new Set(rows.map(row => row.userId))]
  const [receipts, badges] = await Promise.all([
    feeKeys.length ? db.pointLog.findMany({
      where: { activityId, action: 'TOPIC_ACTIVITY_REWARD', businessKey: { in: feeKeys } },
      select: { userId: true, businessKey: true, points: true, createdAt: true, sourceEventId: true },
    }) : [],
    badgeId && users.length ? db.userBadge.findMany({
      where: { badgeId, userId: { in: users }, status: 'ACTIVE', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      distinct: ['userId'], select: { userId: true, awardedAt: true },
    }) : [],
  ])
  const fees = new Map(receipts.map(item => [item.businessKey, item]))
  const awarded = new Map(badges.map(item => [item.userId, item]))
  const countedFeeReceipts = new Set<string>()
  let feePaidRows = 0, feePaidAmount = 0, badgePaidRows = 0, pendingFees = 0, pendingBadges = 0, mismatched = 0, duplicateReferences = 0
  for (const row of keys) {
    if (row.kind === 'POINTS') {
      const receipt = fees.get(row.receiptKey)
      if (receipt?.userId === row.userId && receipt.points > 0) {
        if (receipt.points !== row.points) mismatched++
        if (!countedFeeReceipts.has(row.receiptKey)) { countedFeeReceipts.add(row.receiptKey); feePaidRows++; feePaidAmount += receipt.points }
        else duplicateReferences++
      } else if (row.status === 'GRANTED') mismatched++
      else if (row.status !== 'CANCELLED') pendingFees++
    }
    if (row.kind === 'BADGE' && row.badgeId === badgeId) {
      if (awarded.has(row.userId)) badgePaidRows++
      else if (row.status === 'GRANTED') mismatched++
      else if (row.status !== 'CANCELLED') pendingBadges++
    }
  }
  return { rows: rows.length, feePaidRows, feePaidAmount, badgePaidRows, pendingFees, pendingBadges, mismatched, duplicateReferences,
    next: grants.length > maxRows ? rows.at(-1)?.id || null : null }
}
