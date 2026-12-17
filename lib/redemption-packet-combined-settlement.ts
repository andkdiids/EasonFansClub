import type { Prisma } from '@prisma/client'
import { avatarFrameGrantKey } from '@/lib/avatar-frame-service'
import { currentUserBadgeWhere } from '@/lib/badge-validity'
import { grantRedemptionReward, validateRedemptionReward } from '@/lib/redemption-center'
import type { RedemptionRewardSnapshot } from '@/lib/redemption-reward'
import { postShunItemMovement } from '@/lib/shun-item-inventory'
import { isFreeShunItemCode, SHUN_ITEM_CATALOG } from '@/lib/shun-item-rules'
import { shunDay } from '@/lib/shun-master-rules'

export type CombinedSettlementAsset = { kind: 'BADGE' | 'AVATAR_FRAME'; snapshot: RedemptionRewardSnapshot }
  | { kind: 'SHUN_ITEM'; code: string; quantity: number }
type AssetResult =
  | { kind: 'BADGE' | 'AVATAR_FRAME'; id: string; name: string; imageUrl: string | null; status: 'GRANTED' | 'ALREADY_OWNED' | 'ALREADY_REDEEMED' }
  | { kind: 'SHUN_ITEM'; code: string; name: string; quantity: number; status: 'GRANTED' }
type Evidence =
  | { kind: 'BADGE_SOURCE' | 'AVATAR_FRAME'; assetIndex: number; assetId: string; id: string; sourceId: string }
  | { kind: 'EXISTING_BADGE' | 'EXISTING_FRAME'; assetIndex: number; assetId: string; id: string }
  | { kind: 'SHUN_ITEMS'; assetIndex: number; code: string; ids: string[] }

function stale(): never { throw new Error('COMBINED_PACKET_SETTLEMENT_MISMATCH') }

function assetKey(asset: CombinedSettlementAsset) {
  if (asset.kind === 'SHUN_ITEM') return '2:' + asset.code
  return asset.kind === 'BADGE' ? '0:' + asset.snapshot.badgeId : '1:' + asset.snapshot.avatarFrame?.id
}

// Caller must lock the packet and user, select only the allocated slot, and
// persist receipt and decrement stock on this same transaction before commit.
// Throw on unexpected proof; never swallow a failure after a grant has started.
export async function settleCombinedPacketRewards(
  tx: Prisma.TransactionClient,
  input: {
    claimId: string; userId: string; name: string; amount: number; assets: readonly CombinedSettlementAsset[]; now: Date
    shunVersion: (tx: Prisma.TransactionClient, code: string) => Promise<number>
  },
) {
  const { claimId, userId, name, amount, now } = input
  if (!Number.isSafeInteger(amount) || amount < 0 || amount > 2_147_483_647) stale()
  const baseKey = 'packet-' + claimId
  const work = input.assets.map((asset,i) => ({ asset, i, key: assetKey(asset) }))
  if (new Set(work.map(row => row.key)).size !== work.length) stale()
  work.sort((a,b) => a.key < b.key ? -1 : a.key === b.key ? 0 : 1)
  const outcomes: AssetResult[] = []
  const evidence: Evidence[] = []

  for (const { asset, i } of work) {
    const sourceId = baseKey + ':bonus:' + i
    if (asset.kind === 'SHUN_ITEM') {
      if (!isFreeShunItemCode(asset.code) || !Number.isSafeInteger(asset.quantity) || asset.quantity < 1 || asset.quantity > 20) stale()
      const configVersion = await input.shunVersion(tx, asset.code)
      const ids: string[] = []
      for (let unit=0; unit<asset.quantity; unit++) {
        const requestKey = sourceId + ':' + unit
        const { entry, duplicate } = await postShunItemMovement(tx, {
          userId, code: asset.code, type:'ADMIN_GRANT', day:shunDay(now), configVersion, requestKey,
        })
        if (duplicate || entry.userId !== userId || entry.requestKey !== requestKey || entry.code !== asset.code || entry.type !== 'ADMIN_GRANT' || entry.availableDelta !== 1 || entry.pendingDelta !== 0) stale()
        ids.push(entry.id)
      }
      evidence.push({ kind: 'SHUN_ITEMS', assetIndex:i, code:asset.code, ids })
      outcomes[i] = { kind: 'SHUN_ITEM', code: asset.code, name: SHUN_ITEM_CATALOG[asset.code].name, quantity:asset.quantity, status:'GRANTED' }
      continue
    }
    const snapshot = asset.snapshot
    const activePeriod = { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] }
    if (asset.kind === 'BADGE') {
      if (snapshot.type !== 'BADGE' || !snapshot.badgeId || !snapshot.badgeName || snapshot.avatarFrame || snapshot.pointsAmount !== 0) stale()
      const badgeId = snapshot.badgeId
      const item = { kind:'BADGE' as const, id:badgeId, name:snapshot.badgeName, imageUrl:snapshot.badgeIconUrl }
      const held = await tx.userBadge.findFirst({
        where:{ userId, badgeId, ...currentUserBadgeWhere(now) }, select:{ id:true },
      })
      if (held) {
        evidence.push({kind:'EXISTING_BADGE',assetIndex:i,assetId:badgeId,id:held.id})
        outcomes[i] = { ...item, status:'ALREADY_OWNED' }
        continue
      }
      await validateRedemptionReward(tx, userId, snapshot, now)
      const result = await grantRedemptionReward(tx, userId, snapshot, sourceId, name, now)
      if (!result.badgeGranted || result.badgeAlreadyOwned || result.pointsAwarded !== 0) stale()
      const proof = await tx.userBadgeSource.findFirst({
        where:{ userId, badgeId, sourceType:'REDEMPTION_CODE', sourceId, isActive:true }, select:{id:true},
      })
      if (!proof) stale()
      evidence.push({kind:'BADGE_SOURCE',assetIndex:i,assetId:badgeId,id:proof.id,sourceId})
      outcomes[i] = { ...item, status:'GRANTED' }
      continue
    }
    const frame = snapshot.avatarFrame
    if (snapshot.type !== 'AVATAR_FRAME' || !frame || snapshot.badgeId || snapshot.pointsAmount !== 0) stale()
    const item = { kind:'AVATAR_FRAME' as const, id:frame.id, name:frame.name, imageUrl:frame.imageUrl }
    const grantKey = avatarFrameGrantKey({userId, avatarFrameId:frame.id,scope:'official-avatar-frame:v1'})
    const held = await tx.userAvatarFrame.findFirst({
      where:{ userId, avatarFrameId:frame.id, status:'ACTIVE', ...activePeriod }, select:{ id:true, sourceId:true },
    })
    if (held) {
      if (held.sourceId === sourceId) stale()
      evidence.push({kind:'EXISTING_FRAME',assetIndex:i,assetId:frame.id,id:held.id})
      outcomes[i] = { ...item, status:'ALREADY_OWNED' }
      continue
    }
    const earlier = await tx.userAvatarFrame.findUnique({ where:{grantKey}, select:{id:true,sourceId:true,userId:true,avatarFrameId:true} })
    if (earlier) {
      if (earlier.sourceId === sourceId || earlier.userId !== userId || earlier.avatarFrameId !== frame.id) stale()
      evidence.push({kind:'EXISTING_FRAME',assetIndex:i,assetId:frame.id,id:earlier.id})
      outcomes[i] = { ...item, status:'ALREADY_REDEEMED' }
      continue
    }
    await validateRedemptionReward(tx, userId, snapshot, now)
    const result = await grantRedemptionReward(tx, userId, snapshot, sourceId, name, now)
    if (result.frameAlreadyOwned || result.pointsAwarded !== 0) stale()
    const proof = await tx.userAvatarFrame.findUnique({
      where:{ grantKey }, select:{ id:true, userId:true, avatarFrameId:true, sourceType:true, sourceId:true },
    })
    if (!proof || proof.userId !== userId || proof.avatarFrameId !== frame.id || proof.sourceType !== 'REDEMPTION_CODE' || proof.sourceId !== sourceId) stale()
    evidence.push({kind:'AVATAR_FRAME',assetIndex:i,assetId:frame.id,id:proof.id,sourceId})
    outcomes[i] = { ...item, status:'GRANTED' }
  }

  let pointLogId: string | null = null
  if (amount) {
    const points: RedemptionRewardSnapshot = {type:'POINTS',badgeId:null,badgeName:null,badgeIconUrl:null,pointsAmount:amount}
    const payout = await grantRedemptionReward(tx, userId, points, baseKey, name, now, {includeLedgerEvidence:true})
    if (payout.pointsAwarded !== amount || !payout.pointLogId || payout.pointsBusinessKey !== 'redemption:' + baseKey) stale()
    // Verify the actual INSERT result inside the transaction without rereading the same row.
    const point = payout.ledgerEvidence
    if (!point || point.id !== payout.pointLogId || point.userId !== userId || point.businessKey !== payout.pointsBusinessKey ||
        point.action !== 'USER_REWARD' || point.points !== amount || point.after - point.before !== amount) stale()
    pointLogId = payout.pointLogId
  }
  return { pointsAmount: amount, outcomes, journal:{pointLogId,evidence} }
}
