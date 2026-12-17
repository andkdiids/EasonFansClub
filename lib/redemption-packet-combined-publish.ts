import type { Prisma } from '@prisma/client'
import { resolveAvatarFrameSnapshot } from '@/lib/redemption-center'
import { parseRewardSnapshot, type RedemptionRewardSnapshot } from '@/lib/redemption-reward'
import { frameOfferIsClaimable } from '@/lib/official-frame-offer'
import { isFreeShunItemCode } from '@/lib/shun-item-rules'
import { parseCombinedPacketConfig, type CombinedPacketConfig } from './redemption-packet-combined-config'
import { buildCombinedPacketDistribution, combinedPacketType } from './redemption-packet-combined-plan'
import type { CombinedSettlementAsset } from './redemption-packet-combined-settlement'

type Group = { key: string; name: string; count:number; lucky: boolean; points: 'RANDOM' | number; assets: CombinedSettlementAsset[] }
type Published = { type: typeof combinedPacketType; planVersion: 1; groups: Group[]; random?: CombinedPacketConfig['random'] }

export const combinedClaimProtocol = 'COMBINED_RECEIPT_V1'

// This increment is intentionally usable only by isolated server-side integration tests.
export const combinedPublishQaEnabled = () => process.env.NODE_ENV === 'test' && process.env.REDEMPTION_PACKET_COMBINED_QA === '1'

export async function prepareCombinedPublication(
  tx: Prisma.TransactionClient, reward: Prisma.JsonValue, slots: number, budget: number, now: Date,
  validateShun: (tx: Prisma.TransactionClient, code: string) => Promise<number>,
) {
  if (!reward || typeof reward !== 'object' || Array.isArray(reward) || reward.type !== combinedPacketType || reward.planVersion !== undefined) {
    throw new Error('INVALID_COMBINED_DRAFT')
  }
  const config = parseCombinedPacketConfig(reward.config, slots)
  if (config.budget !== budget) throw new Error('INVALID_COMBINED_DRAFT')
  const badges = [...new Set(config.groups.flatMap(group => group.bonuses.flatMap(bonus => bonus.type === 'BADGE' ? [bonus.badgeId] : [])))]
  const found = badges.length ? await tx.badge.findMany({
    where:{id:{in:badges},isActive:true,isEnabled:true},select:{id:true,name:true,iconUrl:true},
  }) : []
  const badgeMap = new Map(found.map(badge => [badge.id,badge]))
  if (badgeMap.size !== badges.length) throw new RangeError('存在已停用或不存在的奖励勋章。')
  const frameMap = new Map<string, RedemptionRewardSnapshot>()
  const shunCodes = new Set<string>()
  const groups: Group[] = []
  for (const group of config.groups) {
    const assets: CombinedSettlementAsset[] = []
    for (const bonus of group.bonuses) {
      if (bonus.type === 'BADGE') {
        const badge = badgeMap.get(bonus.badgeId)
        if (!badge) throw new Error('INVALID_COMBINED_BADGE')
        assets.push({kind:'BADGE',snapshot:{type:'BADGE',badgeId:badge.id,badgeName:badge.name,badgeIconUrl:badge.iconUrl,pointsAmount:0}})
      } else if (bonus.type === 'AVATAR_FRAME') {
        let snapshot=frameMap.get(bonus.frameId)
        if (!snapshot) {
          const resolved=await resolveAvatarFrameSnapshot(bonus.frameId,tx)
          if (!resolved || !frameOfferIsClaimable(resolved.offer,now)) throw new RangeError('存在目前不可兑换的官方头像框。')
          const frame=resolved.frame
          snapshot={type:'AVATAR_FRAME',badgeId:null,badgeName:null,badgeIconUrl:null,pointsAmount:0,avatarFrame:{
            id:frame.id,name:frame.name,imageUrl:frame.imageUrl,validity:frame.defaultValidityType,days:frame.defaultValidityDays,
            endsAt:frame.defaultExpiresAt?.toISOString()??null,
          }}
          if (!parseRewardSnapshot(snapshot as unknown as Prisma.JsonValue) ||
              (snapshot.avatarFrame?.validity === 'FIXED_DATE' && (!frame.defaultExpiresAt || frame.defaultExpiresAt <= now))) {
            throw new RangeError('存在已过期或有效期不正确的头像框。')
          }
          frameMap.set(frame.id,snapshot)
        }
        assets.push({kind:'AVATAR_FRAME',snapshot})
      } else {
        if (!isFreeShunItemCode(bonus.code)) throw new RangeError('存在不支持直接发放的道具。')
        if (!shunCodes.has(bonus.code)) { await validateShun(tx,bonus.code); shunCodes.add(bonus.code) }
        assets.push({kind:'SHUN_ITEM',code:bonus.code,quantity:bonus.quantity})
      }
    }
    groups.push({key:group.key,name:group.name,count:group.count,lucky:group.lucky,points:group.points,assets})
  }
  const published: Published = {type:combinedPacketType,planVersion:1,groups,...(config.random?{random:config.random}:{})}
  return {published,amounts:buildCombinedPacketDistribution(config)}
}

export function publishedCombinedPacket(raw: Prisma.JsonValue): Published {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.type !== combinedPacketType || raw.planVersion !== 1 ||
      !Array.isArray(raw.groups) || !raw.groups.length) throw new Error('INVALID_COMBINED_PLAN')
  return raw as unknown as Published
}

export function groupForCombinedAmount(plan: Published, ordinal: number, amount: number, remainder: number, last: boolean) {
  const group = plan.groups[ordinal]
  const expected = group?.points
  if (!group || !Array.isArray(group.assets) || typeof group.key !== 'string' || typeof group.name !== 'string' ||
      typeof group.lucky !== 'boolean' || !Number.isSafeInteger(amount) || amount<0 || amount>remainder ||
      (last && amount!==remainder) ||
      (expected === 'RANDOM' ? (!plan.random || amount<plan.random.min || amount>plan.random.max) : amount!==expected)) {
    throw new Error('INVALID_COMBINED_SLOT_GROUP')
  }
  return group
}
