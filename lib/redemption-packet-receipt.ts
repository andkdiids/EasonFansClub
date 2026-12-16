import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { avatarFrameGrantKey } from './avatar-frame-service'
import { prisma } from './prisma'

export function packetViewerScope(userId: string) {
  return createHash('sha256').update('packet-viewer:v1:' + userId).digest('hex')
}
export const packetRequestKeyPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i

type ProofClaim = Pick<Prisma.RedemptionPacketClaimGetPayload<object>, 'id' | 'userId' | 'status' | 'pointsAmount' | 'createdAt' | 'rewardSnapshot' | 'journal'>
export function packetObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
export function matchesPointProof(claim: Pick<ProofClaim, 'userId' | 'pointsAmount'>, log: { userId: string; action: string; points: number; before: number; after: number } | null) {
  return Boolean(log && log.userId === claim.userId && log.action === 'USER_REWARD' &&
    Number.isSafeInteger(claim.pointsAmount) && claim.pointsAmount > 0 &&
    log.points === claim.pointsAmount && log.after - log.before === log.points)
}
export async function verifyPacketClaim(claim: ProofClaim, db: Prisma.TransactionClient = prisma) {
  const { id, userId, status, pointsAmount, rewardSnapshot, createdAt } = claim
  if (status !== 'GRANTED' || !Number.isSafeInteger(pointsAmount) || pointsAmount < 0) return false
  const reward = packetObject(rewardSnapshot), journal = packetObject(claim.journal)
  const sourceId = 'packet-' + id
  if (reward.type === 'SHUN_ITEM') {
    const ids = journal.shunEntryIds
    if (pointsAmount !== 0 || !Number.isSafeInteger(reward.quantity) || typeof reward.code !== 'string' ||
        !Array.isArray(ids) || ids.length < 1 || ids.length > 100 || ids.length !== reward.quantity ||
        ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length) return false
    const rows = await db.shunItemEntry.findMany({ where: { id: {in: ids}, userId, type: 'ADMIN_GRANT' },
      select: { code: true, requestKey: true, availableDelta: true, pendingDelta: true } })
    return rows.length === ids.length && rows.every(row => row.code === reward.code && row.availableDelta === 1 &&
      row.pendingDelta === 0 && row.requestKey.startsWith('packet:' + id + ':'))
  }
  if (reward.pointsAmount !== pointsAmount) return false
  if (pointsAmount > 0) {
    const key = 'redemption:' + sourceId
    if (journal.pointsBusinessKey != null && journal.pointsBusinessKey !== key) return false
    if (!matchesPointProof(claim, await db.pointLog.findUnique({ where: { businessKey: key },
      select: { userId: true, action: true, points: true, before: true, after: true } }))) return false
  }
  if (reward.type === 'POINTS') return pointsAmount > 0
  if (reward.type === 'BADGE' || reward.type === 'BADGE_AND_POINTS') {
    if (typeof reward.badgeId !== 'string' || (reward.type === 'BADGE' ? pointsAmount !== 0 : pointsAmount <= 0)) return false
    if (reward.badgeAlreadyOwned === true) {
      return Boolean(await db.userBadge.findFirst({where:{userId,badgeId:reward.badgeId,grantedAt:{lte:createdAt}},select:{id:true}}))
    }
    // Match the badge service's existing acquisition identity, not only present possession.
    const sourceKey = createHash('sha256').update('badge-source:' + userId + ':' + reward.badgeId + ':REDEMPTION_CODE:' + sourceId).digest('hex')
    const source = await db.userBadgeSource.findUnique({where:{sourceKey},select:{userId:true,badgeId:true,sourceType:true,sourceId:true}})
    return Boolean(source && source.userId === userId && source.badgeId === reward.badgeId &&
      source.sourceType === 'REDEMPTION_CODE' && source.sourceId === sourceId)
  }
  if (reward.type === 'AVATAR_FRAME') {
    const frame = packetObject(reward.avatarFrame)
    if (pointsAmount !== 0 || typeof frame.id !== 'string') return false
    if (reward.frameAlreadyOwned === true) {
      return Boolean(await db.userAvatarFrame.findFirst({where:{userId,avatarFrameId:frame.id,grantedAt:{lte:createdAt}},select:{id:true}}))
    }
    const grantKey = avatarFrameGrantKey({userId,avatarFrameId:frame.id,scope:'official-avatar-frame:v1'})
    const row = await db.userAvatarFrame.findUnique({where:{grantKey},select:{userId:true,avatarFrameId:true,sourceId:true,sourceType:true}})
    return Boolean(row && row.userId === userId && row.avatarFrameId === frame.id &&
      row.sourceId === sourceId && row.sourceType === 'REDEMPTION_CODE')
  }
  return false
}

// One exact owner receipt only. UNKNOWN is not a rejection or a reservation;
// the original transaction may still commit after this read returns.
export async function authoritativePacketReceipt(userId: string, identity: { packetId: string; requestKey: string } | { id: string }) {
  const where = 'id' in identity ? {id:identity.id,userId} : {packetId:identity.packetId,userId,requestKey:identity.requestKey}
  const row = await prisma.redemptionPacketClaim.findFirst({ where })
  if (!row || !await verifyPacketClaim(row)) return { state: 'UNKNOWN' as const }
  return {
    state: 'CONFIRMED' as const, status: row.status, id: row.id, packetId: row.packetId,
    ...('requestKey' in identity ? { requestKey: identity.requestKey } : {}), pointsAmount: row.pointsAmount,
    reward: row.rewardSnapshot, createdAt: row.createdAt,
  }
}
