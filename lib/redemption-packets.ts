import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import { Prisma, type RedemptionPacket } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { getMediaPublicBaseUrl } from '@/lib/media-url'
import { createAdminActionAudit } from '@/lib/admin-audit'
import { notifyRedemptionSuccess } from '@/lib/redemption-notifications'
import { grantRedemptionReward, resolveAvatarFrameSnapshot, resolveBadgeSnapshot, validateRedemptionReward, RedemptionCenterError } from '@/lib/redemption-center'
import { isFreeShunItemCode } from '@/lib/shun-item-rules'
import { shunItemsFeatureEnabled } from '@/lib/shun-item-config'
import { shunDay } from '@/lib/shun-master-rules'
import { lockShunItemUsers, postShunItemMovement } from '@/lib/shun-item-inventory'
import { parseRewardSnapshot, type RedemptionRewardSnapshot } from '@/lib/redemption-reward'
import { redemptionPacketAdmission } from '@/lib/redemption-packet-admission'
import { feasiblePacketAmountRange, generatePacketAllocation, validatePacketAllocation, type PacketAllocationMode } from '@/lib/redemption-packet-allocation'
import { publicImageUrl } from '@/lib/images'
import { canEndPacketEarly, createShuffledPacketAmounts, packetBudgetValid, packetDraw, packetNoExpiryTimestamp, packetState } from '@/lib/redemption-packet-domain'

import { parseCombinedPacketConfig, type CombinedPacketConfig } from '@/lib/redemption-packet-combined-config'
import { combinedDraftsEnabled, combinedPacketType, isCombinedPacketReward, readCombinedPacketSlot } from '@/lib/redemption-packet-combined-plan'

import { combinedPacketControls } from '@/lib/redemption-packet-combined-flags'
import { combinedClaimProtocol, groupForCombinedAmount, prepareCombinedPublication, publishedCombinedPacket } from '@/lib/redemption-packet-combined-publish'
import { checkedCombinedReceipt } from '@/lib/redemption-packet-combined-receipt'
import { checkOrdinaryReceipt, checkedOrdinaryReceipt, ordinaryReceiptKey, ordinaryReceiptProtocol, supportsOrdinaryReceipt } from '@/lib/redemption-packet-ordinary-receipt'
import { settleCombinedPacketRewards } from '@/lib/redemption-packet-combined-settlement'

const err = (message: string, status = 400) => new RedemptionCenterError('INVALID_INPUT', message, status)
type RewardConfig =
  | { type: typeof combinedPacketType; config: CombinedPacketConfig }
  | { type:'POINTS'; points:number }
  | { type:'BADGE'; badgeId:string }
  | { type:'BADGE_AND_POINTS'; badgeId:string; points:number }
  | { type:'AVATAR_FRAME'; frameId:string }
  | { type:'SHUN_ITEM'; code:string; quantity:number }
  | { type:'RANDOM_POINTS'; budget:number; min:number; max:number; allocationMode:PacketAllocationMode | null }
  | { type:'MIXED_BADGE'; badgeId:string; budget:number; min:number; max:number; allocationMode:PacketAllocationMode | null }

function validInt(x:unknown, max:number): x is number { return typeof x==='number'&&Number.isInteger(x)&&x>0&&x<=max }
function digits(value:unknown,max:number){if(!validInt(value,max))throw err('请检查红包数量或奖励金额');return value}
function string(value:unknown,max:number,required=false){
  if(value==null&&!required)return ''
  if(typeof value!=='string'||value.length>max||(!value.trim()&&required))throw err('请检查红包配置')
  return value.trim()
}
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value))throw err('请检查红包配置');return value as Record<string,unknown>}
function parseRewardConfig(raw:unknown, totalSlots?:number):RewardConfig {
  const v=object(raw), type=v.type
  if (type === combinedPacketType && totalSlots !== undefined) {
    if (!combinedDraftsEnabled()) throw err('组合奖励暂未开放。',409)
    try { return { type, config: parseCombinedPacketConfig(v, totalSlots) } }
    catch (error) { if(error instanceof RangeError) throw err(error.message); throw error }
  }
  if(type==='POINTS')return {type,points:digits(v.points,2147483647)}
  if(type==='BADGE')return {type,badgeId:string(v.badgeId,191,true)}
  if(type==='BADGE_AND_POINTS')return {type,badgeId:string(v.badgeId,191,true),points:digits(v.points,2147483647)}
  if(type==='AVATAR_FRAME')return {type,frameId:string(v.frameId,191,true)}
  if(type==='SHUN_ITEM')return {type,code:string(v.code,40,true),quantity:digits(v.quantity,20)}
  if(type==='RANDOM_POINTS'||type==='MIXED_BADGE') {
    const budget=digits(v.budget,2147483647), min=digits(v.min,2147483647), max=digits(v.max,2147483647)
    const allocationMode = v.allocationMode ?? null
    if (allocationMode !== null && allocationMode !== 'UNIFORM' && allocationMode !== 'VARIED') throw err('请选择有效的随机分配模式')
    return type==='RANDOM_POINTS' ? {type,budget,min,max,allocationMode} : {type,budget,min,max,allocationMode,badgeId:string(v.badgeId,191,true)}
  }
  throw err('请选择有效奖励')
}
function parsePacket(raw:unknown){
  const v=object(raw)
  const readBool=(key:string,fallback:boolean)=>{
    const value=v[key]
    if(value===undefined)return fallback
    if(typeof value!=='boolean')throw err('请检查红包开关')
    return value
  }
  const date=(key:string)=>{
    const value=string(v[key],50,true)
    if(!/T.*(?:Z|[+-]\d\d:\d\d)$/i.test(value)||!Number.isFinite(Date.parse(value)))throw err('时间必须包含时区')
    return value
  }
  if (v.expiryMode !== undefined && v.expiryMode !== 'UNTIL_SOLD_OUT') throw err('请检查领取有效期')
  const untimed = v.expiryMode === 'UNTIL_SOLD_OUT'
  const theme=string(v.theme,32)||'VERMILION'
  if(!['VERMILION','WINE','CHAMPAGNE'].includes(theme))throw err('请选择有效主题')
  const coverUrl=string(v.coverUrl,500)
  if(coverUrl && !coverUrl.startsWith('https://'))throw err('封面必须为 HTTPS 图片')
  const ids=v.eligibleUids??[]
  if(!Array.isArray(ids)||ids.length>5000)throw err('请检查领取名单')
  const eligibleUids=ids.map(i=>digits(i,2147483647))
  return {
    name:string(v.name,120,true),password:string(v.password,100,true),description:string(v.description,3000),blessing:string(v.blessing,120),coverUrl,theme,
    startsAt:untimed ? null : date('startsAt'),endsAt:untimed ? null : date('endsAt'),totalSlots:digits(v.totalSlots,100000),perUser:digits(v.perUser??1,100),
    publicClaim:readBool('publicClaim',true),showClaims:readBool('showClaims',false),showRemaining:readBool('showRemaining',true),allowEarlyEnd:readBool('allowEarlyEnd',false),
    publish:readBool('publish',false),eligibleUids,reward:parseRewardConfig(v.reward, digits(v.totalSlots,100000)),
  }
}

function passwordDigest(password: string) {
  const secret = process.env.REDEMPTION_PACKET_SECRET || process.env.AUTH_SECRET || process.env.JWT_SECRET
  if (!secret || secret.length < 16) throw err('红包服务暂不可用',503)
  return createHmac('sha256', secret).update('redemption-packet:v1\0').update(password).digest('hex')
}

async function enabledShunVersion(tx: Prisma.TransactionClient, code: string) {
  if (!shunItemsFeatureEnabled() || !isFreeShunItemCode(code)) throw err('顺大师道具暂不可发放',409)
  const latest = await tx.shunItemConfigVersion.findFirst({orderBy:{version:'desc'},select:{version:true,enabled:true,definitions:{where:{code},select:{enabled:true}}}})
  if (!latest?.enabled || !latest.definitions[0]?.enabled) throw err('该道具暂不可发放',409)
  return latest.version
}

export async function packetUsesShun(id:string){
  const reward=(await prisma.redemptionPacket.findUnique({where:{id},select:{fixedReward:true}}))?.fixedReward
  if (reward && typeof reward==='object' && !Array.isArray(reward) && reward.type===combinedPacketType) {
    if (reward.planVersion === 1) return publishedCombinedPacket(reward).groups.some(group=>group.assets.some(asset=>asset.kind==='SHUN_ITEM'))
    const totalSlots=(await prisma.redemptionPacket.findUnique({where:{id},select:{totalSlots:true}}))?.totalSlots
    return totalSlots !== undefined && parseCombinedPacketConfig(reward.config,totalSlots).groups.some(group=>group.bonuses.some(bonus=>bonus.type==='SHUN_ITEM'))
  }
  return Boolean(reward && typeof reward==='object' && !Array.isArray(reward) && reward.type==='SHUN_ITEM')
}

const BADGE_DUPLICATE_POINTS = 74

function mixedPrize(raw: Prisma.JsonValue | null) {
  if(!raw || typeof raw!=='object' || Array.isArray(raw) || raw.type!=='MIXED_BADGE')return null
  const badge = parseRewardSnapshot(raw.badge ?? null)
  if(!badge || badge.type!=='BADGE' || !validInt(raw.badgeSlot,100000) || !validInt(raw.min,2147483647) || !validInt(raw.max,2147483647) || raw.max < raw.min)throw err('红包奖品暂不可用',409)
  return {badge,slot:raw.badgeSlot,min:raw.min,max:raw.max}
}

function publicClaimReward(raw: Prisma.JsonValue | null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  if (isCombinedPacketReward(raw)) return raw
  const frame = raw.avatarFrame
  return {
    type: raw.type, badgeName: raw.badgeName, badgeConverted: raw.badgeConverted,
    badgeAlreadyOwned: raw.badgeAlreadyOwned, frameAlreadyOwned: raw.frameAlreadyOwned,
    avatarFrame: frame && typeof frame === 'object' && !Array.isArray(frame) ? { name: frame.name } : undefined,
    code: raw.code, quantity: raw.quantity,
  }
}

function claimBadgeLabel(raw: Prisma.JsonValue | null) {
  if(!raw || typeof raw!=='object' || Array.isArray(raw) || raw.mixedBadgePrize!==true || typeof raw.badgeName!=='string')return {}
  return {badgeName:raw.badgeName,badgeConverted:raw.badgeConverted===true}
}

async function fixedReward(config: RewardConfig, slots: number) {
  if (config.type === combinedPacketType) {
    const validated = new Set<string>()
    for (const group of config.config.groups) for (const bonus of group.bonuses) {
      const asset = bonus.type === 'BADGE' ? bonus.badgeId : bonus.type === 'AVATAR_FRAME' ? bonus.frameId : bonus.code
      const key = bonus.type + ':' + asset
      if (validated.has(key)) continue
      if (bonus.type === 'BADGE') await resolveBadgeSnapshot(bonus.badgeId)
      else if (bonus.type === 'AVATAR_FRAME') {
        if (!await resolveAvatarFrameSnapshot(bonus.frameId)) throw err('请选择允许兑换的官方头像框。')
      } else await enabledShunVersion(prisma, bonus.code)
      validated.add(key)
    }
    return { type: combinedPacketType, config: config.config }
  }
  if (config.type === 'RANDOM_POINTS') return null
  if (config.type === 'MIXED_BADGE') {
    const badge = await resolveBadgeSnapshot(config.badgeId)
    const snapshot: RedemptionRewardSnapshot = {type:'BADGE',badgeId:badge.id,badgeName:badge.name,badgeIconUrl:badge.iconUrl,pointsAmount:0}
    return {type:config.type,badge:snapshot,badgeSlot:randomInt(1,slots+1),min:config.min,max:config.max}
  }
  if (config.type === 'SHUN_ITEM') {
    if (!isFreeShunItemCode(config.code)) throw err('该道具不支持直接发放')
    await enabledShunVersion(prisma, config.code)
    return config
  }
  const snapshot: RedemptionRewardSnapshot = { type: config.type, badgeId: null, badgeName: null, badgeIconUrl: null, pointsAmount: 'points' in config ? config.points : 0 }
  if ('badgeId' in config) {
    const badge = await resolveBadgeSnapshot(config.badgeId)
    snapshot.badgeId = badge.id
    snapshot.badgeName = badge.name
    snapshot.badgeIconUrl = badge.iconUrl
  }
  if (config.type === 'AVATAR_FRAME') {
    const resolved = await resolveAvatarFrameSnapshot(config.frameId)
    if (!resolved) throw err('请选择可用于兑换的官方头像框')
    const { frame } = resolved
    snapshot.avatarFrame = { id: frame.id, name: frame.name, imageUrl: frame.imageUrl, validity: frame.defaultValidityType, days: frame.defaultValidityDays, endsAt: frame.defaultExpiresAt?.toISOString() ?? null }
    if (!parseRewardSnapshot(snapshot as unknown as Prisma.JsonValue)) throw err('头像框有效期不正确')
  }
  return snapshot
}

function present(packet: RedemptionPacket, now = new Date()) {
  return {
    id: packet.id, name: packet.name, description: packet.description, coverUrl: packet.coverUrl, theme: packet.theme,
    blessing: packet.blessing, status: packetState(packet, now), startsAt: packet.startsAt,
    endsAt: packet.endsAt.getTime() === packetNoExpiryTimestamp ? null : packet.endsAt,
    remaining: packet.showRemaining ? packet.totalSlots - packet.claimedSlots : null,
    showClaims: packet.showClaims, perUser: packet.perUser, recipients: packet.claimedUsers,
    ...(isCombinedPacketReward(packet.fixedReward) ? { rewardMode: combinedPacketType, claimPaused: !combinedPacketControls().claims } : {}),
  }
}

function packetDistribution(total: number, slots: number, min: number, max: number, mode: PacketAllocationMode | null = null, legacyVaried = false) {
  const amounts = mode ? generatePacketAllocation(total,slots,min,max,mode,undefined,legacyVaried) : createShuffledPacketAmounts(total,slots,min,max)
  if (amounts.length !== slots || amounts.some(amount => !Number.isSafeInteger(amount) || amount < min || amount > max)) throw new Error('INVALID_PACKET_DISTRIBUTION')
  let remaining = total
  const entries = amounts.map(amount => {
    const entry = [remaining,amount]
    remaining -= amount
    return entry
  })
  if (remaining !== 0) throw new Error('INVALID_PACKET_DISTRIBUTION_TOTAL')
  return entries
}

export function previewPacketAllocation(raw: unknown) {
  const input = object(raw)
  const total = digits(input.budget,2147483647), totalSlots = digits(input.totalSlots,100000)
  const min = digits(input.min,2147483647), max = digits(input.max,2147483647)
  const mode = input.allocationMode
  if (mode !== 'UNIFORM' && mode !== 'VARIED') throw err('请选择有效的随机分配模式')
  const mixed = input.type === 'MIXED_BADGE'
  const slots = totalSlots - (mixed ? 1 : 0)
  const invalid = validatePacketAllocation(total,slots,min,max,mode)
  if (invalid) throw err(invalid)
  if (mixed && total + BADGE_DUPLICATE_POINTS > 2147483647) throw err('加上勋章折算预留后超出红包总额上限')
  const sampleSlots = Math.min(1_024,slots)
  const sampleTotal = sampleSlots === slots ? total : mode==='UNIFORM' ? (min+max)*sampleSlots/2 : Math.round(total*sampleSlots/slots)
  const sampleInvalid = validatePacketAllocation(sampleTotal,sampleSlots,min,max,mode)
  const sample = sampleInvalid ? [] : generatePacketAllocation(sampleTotal,sampleSlots,min,max,mode)
  const width = Math.ceil((max-min+1)/10)
  const buckets = Array.from({length:Math.ceil((max-min+1)/width)},(_, index)=>({lower:min+width*index, upper:Math.min(max,min+width*(index+1)-1),count:0}))
  for(const amount of sample) buckets[Math.floor((amount-min)/width)].count++
  const possible = feasiblePacketAmountRange(total,slots,min,max)
  const forcedEdge = Math.max(0,slots-(total-min*slots),slots-(max*slots-total))
  return {total,slots,min,max,mean:total/slots,mode,sampleSlots:sample.length,buckets,possible,forcedEdge}
}

// The first generation remains the stable lock anchor and holds the public
// digest on rollback. Reused generations use a private, non-hex digest.
async function lockPacketCode(tx: Prisma.TransactionClient, digest: string) {
  const [anchor] = await tx.$queryRaw<{id:string}[]>`SELECT id FROM RedemptionPacket WHERE digest=${digest} FOR UPDATE`
  if (!anchor) return null
  // The anchor already serializes mapping writes. Avoid taking a range lock
  // on an unused mapping key, which could block unrelated packet creation.
  const current = await tx.redemptionPacketCode.findUnique({ where: { digest }, select: { packetId: true } })
  if (!current) return { packet: await tx.redemptionPacket.findUniqueOrThrow({ where: { id: anchor.id } }), reused: false }
  // A direct END may lock the current generation without the anchor. A
  // locking read sees its committed state even after the mapping snapshot.
  const [packet] = await tx.$queryRaw<RedemptionPacket[]>`SELECT * FROM RedemptionPacket WHERE id=${current.packetId} FOR UPDATE`
  if (!packet) throw err('当前红包不存在',404)
  return { packet, reused: true }
}

async function packetForPublicCode(digest: string) {
  const current = await prisma.redemptionPacketCode.findUnique({ where: { digest }, select: { packet: true } })
  return current ? { packet: current.packet, reused: true }
    : { packet: await prisma.redemptionPacket.findUnique({ where: { digest } }), reused: false }
}

function assertCurrentPacket(expectedPacketId: string | undefined, packetId: string, reused: boolean) {
  if ((expectedPacketId !== undefined && expectedPacketId !== packetId) || (reused && !expectedPacketId)) {
    throw err('口令已换成新红包，请重新打开。原红包可在领取记录中查看。', 409)
  }
}

export async function createPacket(operatorId: string, raw: unknown) {
  const { reward, eligibleUids, password, publish, startsAt: start, endsAt: end, ...rest } = parsePacket(raw)
  const startsAt = start ? new Date(start) : new Date(), endsAt = end ? new Date(end) : new Date(packetNoExpiryTimestamp)
  if (endsAt <= startsAt || (publish && endsAt <= new Date()) || rest.perUser > rest.totalSlots) throw err('请检查时间和领取数量')
  // Drafts are opt-in. Do not publish until all deployed readers and the
  // authoritative combined settlement protocol are ready.
  if (reward.type === combinedPacketType && publish) throw err('组合奖励暂仅可保存草稿。',409)
  const isRandom = reward.type === 'RANDOM_POINTS' || reward.type === 'MIXED_BADGE'
  const mixedSlots = reward.type === 'MIXED_BADGE' ? 1 : 0
  const totalBudget = reward.type === combinedPacketType ? reward.config.budget : isRandom ? reward.budget + mixedSlots * BADGE_DUPLICATE_POINTS : ('points' in reward ? reward.points * rest.totalSlots : 0)
  if (!Number.isSafeInteger(totalBudget) || totalBudget > 2147483647 || (isRandom && !packetBudgetValid(reward.budget, rest.totalSlots-mixedSlots, reward.min, reward.max))) throw err('红包总预算超出配置范围')
  if (isRandom && reward.allocationMode) {
    const invalid = validatePacketAllocation(reward.budget,rest.totalSlots-mixedSlots,reward.min,reward.max,reward.allocationMode)
    if (invalid) throw err(invalid)
  }
  if (!rest.publicClaim && !eligibleUids.length) throw err('非公开红包须指定可领取的 UID')
  if (rest.coverUrl) {
    const expected = getMediaPublicBaseUrl() + '/redemption-packets/'
    if (!rest.coverUrl.startsWith(expected) || !/^[a-f0-9-]{36}\.webp$/i.test(rest.coverUrl.slice(expected.length))) throw err('请先上传红包封面')
  }
  const digest = passwordDigest(password)
  const fixed = await fixedReward(reward, rest.totalSlots)
  const amounts = reward.type === 'RANDOM_POINTS' || reward.type === 'MIXED_BADGE'
    ? packetDistribution(reward.budget, rest.totalSlots - mixedSlots, reward.min, reward.max,reward.allocationMode) : null
  const savedReward = amounts ? { ...(fixed ?? { type:'RANDOM_POINTS' }), distributionVersion: 1, ...(isRandom && reward.allocationMode ? { allocationMode: reward.allocationMode, ...(reward.allocationMode === 'VARIED' ? { variedSamplerVersion: 2 } : {}) } : {}) } : fixed
  // No gap lock on first-ever creation: a competing insert is still rejected
  // by the existing unique digest. All actual reuse is anchored and serialized.
  const existingCode = await prisma.redemptionPacket.findUnique({ where: { digest }, select: { id: true } })
  return prisma.$transaction(async tx => {
    const activeCode = existingCode ? await lockPacketCode(tx, digest) : null
    if (existingCode && !activeCode) throw err('口令状态已变化，请重试',409)
    if (activeCode) {
      if (!['ENDED','SOLD_OUT','CANCELLED'].includes(packetState(activeCode.packet, new Date()))) {
        throw err('口令正在被未结束的红包使用',409)
      }
    }
    const uids = [...new Set(eligibleUids)]
    const users = await tx.user.findMany({ where: { uid: { in: uids }, isDeleted: false, status: 'ACTIVE' }, select: { id: true } })
    if (users.length !== uids.length) throw err('部分指定 UID 无效')
    const packet = await tx.redemptionPacket.create({ data: {
      ...rest, digest: activeCode ? 'g' + randomBytes(32).toString('hex').slice(0,63) : digest, startsAt, endsAt, createdById: operatorId, status: reward.type === combinedPacketType ? 'COMBINED_DRAFT' : publish ? 'ACTIVE' : 'DRAFT',
      totalBudget, remainingBudget: totalBudget, minimumPoints: reward.type==='RANDOM_POINTS' ? reward.min : 0, maximumPoints: reward.type==='RANDOM_POINTS' ? reward.max : 0,
      fixedReward: savedReward ? savedReward as Prisma.InputJsonValue : Prisma.DbNull,
      ...(amounts ? { distribution: { create: { amounts } } } : {}),
    } })
    if (activeCode) {
      await tx.redemptionPacketCode.upsert({
        where: { digest },
        create: { digest, packetId: packet.id },
        update: { packetId: packet.id },
      })
    }
    if (users.length) await tx.redemptionPacketEligibleUser.createMany({ data: users.map(({ id }) => ({ packetId: packet.id, userId: id })) })
    await createAdminActionAudit(tx, {operatorId,action:'CREATE_ACTIVITY',operationType:'REDEMPTION_CAMPAIGN_CREATE',targetType:'REDEMPTION_PACKET',targetId:packet.id,targetTitle:packet.name,metadata:{rewardType:reward.type,totalBudget,totalSlots:packet.totalSlots}})
    return present(packet)
  }).catch(error => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw err('口令正在被使用，请刷新后重试',409)
    throw error
  })
}

async function requirePacketEligibility(tx: Prisma.TransactionClient, packet: RedemptionPacket, userId: string) {
  if (!packet.publicClaim && !await tx.redemptionPacketEligibleUser.findUnique({ where: { packetId_userId: { packetId: packet.id, userId } } })) {
    throw err('口令不正确或你没有领取资格',404)
  }
}

export async function lookupPacket(userId: string, password: string, ordinaryPilot = false) {
  if (!password.trim() || password.length > 200) throw err('请输入红包口令')
  const { packet } = await packetForPublicCode(passwordDigest(password.trim()))
  if (!packet || packet.status === 'DRAFT' || packet.status === 'COMBINED_DRAFT') throw err('口令不正确或红包尚未发布',404)
  await requirePacketEligibility(prisma, packet, userId)
  const combined=isCombinedPacketReward(packet.fixedReward)
  if (ordinaryPilot && supportsOrdinaryReceipt(packet)) {
    const own = await prisma.redemptionPacketClaim.findFirst({where:{packetId:packet.id,userId},orderBy:{claimNumber:'desc'}})
    const verified = own && await checkedOrdinaryReceipt(prisma,own)
    const mine = !own ? [] : verified ? [verified] : [{id:own.id, createdAt:own.createdAt, status:'CONFIRMING', pointsAmount:0, reward:null}]
    return {...present(packet),ordinaryReceipt:true,mine,recentClaims:[]}
  }
  const [claims, recentClaims] = await Promise.all([
    prisma.redemptionPacketClaim.findMany({ where: { packetId: packet.id, userId }, orderBy: { claimNumber: 'desc' }, select: { id:true, rewardSnapshot:true, pointsAmount:true, createdAt:true, status:true, ...(combined?{journal:true}:{}) } }),
    packet.showClaims ? prisma.redemptionPacketClaim.findMany({where:{packetId:packet.id},orderBy:{slot:'desc'},take:10,select:{slot:true,createdAt:true,pointsAmount:true}}) : [],
  ])
  let mine: Array<{id:string;createdAt:Date;pointsAmount:number;status:string;rewardSnapshot:Prisma.JsonValue}>
  if (!combined) {
    const latest = claims[0]
    const verified = !latest || latest.pointsAmount === 0 || await verifyCommittedPacketClaim(userId,{
      id:latest.id,packetId:packet.id,pointsAmount:latest.pointsAmount,reward:latest.rewardSnapshot,
    })
    mine = verified ? claims : claims.map((claim,i)=>i===0 ? {...claim,status:'CONFIRMING',pointsAmount:0,rewardSnapshot:null} : claim)
  }
  else {
    const latest=claims[0]
    const verified=latest && 'journal' in latest ? await checkedCombinedReceipt(prisma,{...latest,userId,journal:latest.journal as Prisma.JsonValue}) : null
    // Preserve the quota count when proof is unavailable. Never prompt a new
    // draw or reveal an unverified amount just because one proof cannot be read.
    mine=claims.map((claim,i)=>i===0&&verified ? {id:claim.id,createdAt:claim.createdAt,pointsAmount:verified.pointsAmount,
      status:verified.status,rewardSnapshot:verified.reward} : {id:claim.id,createdAt:claim.createdAt,pointsAmount:0,
      status:i===0?'CONFIRMING':'IN_HISTORY',rewardSnapshot:null})
  }
  return { ...present(packet), mine, recentClaims }
}

export async function readOrdinaryPacketReceipt(userId:string,packetId:string,requestKey:string) {
  if (!ordinaryReceiptKey.test(requestKey)) throw err('领取查询无效。')
  const row = await prisma.redemptionPacketClaim.findUnique({
    where:{packetId_userId_requestKey:{packetId,userId,requestKey}}, include:{packet:true},
  })
  if (!row || !supportsOrdinaryReceipt(row.packet)) return {receipt:null}
  const receipt = await checkedOrdinaryReceipt(prisma,row)
  const {status:packetStatus,remaining,recipients} = present(row.packet)
  return {receipt:receipt?{...receipt,packetStatus,remaining,recipients}:null}
}

export async function readCombinedPacketAttempt(userId:string,password:string,packetId:string,requestKey:string,protocol:unknown) {
  if (protocol!==combinedClaimProtocol || !password.trim() || password.length>200 ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestKey)) {
    throw err('领取查询无效。')
  }
  // Require login upstream and bind the exact owner and original request.
  // Once a reward is committed, a reused public password or changed eligibility
  // cannot move that owner's receipt to the newer packet.
  const row=await prisma.redemptionPacketClaim.findUnique({where:{packetId_userId_requestKey:{packetId,userId,requestKey}},include:{packet:true}})
  if (!row || !isCombinedPacketReward(row.packet.fixedReward))return {receipt:null}
  const receipt=await checkedCombinedReceipt(prisma,row)
  const packet=row.packet
  return {receipt:receipt?{...receipt,packetId:packet.id,packetStatus:present(packet).status,remaining:present(packet).remaining,recipients:packet.claimedUsers}:null}
}

type DetailCursor = { ceiling:number; self:number; winner:number; priority:number; slot:number }
type PacketClaimRow = {slot:number; userId:string; pointsAmount:number; createdAt:Date; rewardSnapshot:Prisma.JsonValue; groupLucky:boolean|null; rewardGroupKey:string|null; detailLucky?:number|bigint|boolean; priorityKey?:number|bigint}
const claimListPick = {slot:true,userId:true,pointsAmount:true,createdAt:true,rewardSnapshot:true,groupLucky:true,rewardGroupKey:true} as const
function detailCursorStamp(packet: RedemptionPacket, viewer: string, value: string) {
  return createHmac('sha256',packet.digest).update('packet-detail:v1:'+packet.id+':'+viewer+':'+value).digest('hex')
}
function readDetailCursor(packet: RedemptionPacket, viewer:string, cursor: string):DetailCursor {
  const match = /^([0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}\.[0-3]\.[0-9]{1,6})\.([a-f0-9]{64})$/.exec(cursor)
  if(!match || !timingSafeEqual(Buffer.from(match[2],'hex'),Buffer.from(detailCursorStamp(packet,viewer,match[1]),'hex')))throw err('领取列表已更新，请重新打开详情')
  const [ceiling,self,winner,priority,slot]=match[1].split('.').map(Number)
  if(ceiling>packet.claimedSlots || self>ceiling || winner>ceiling || slot<1 || slot>ceiling)throw err('领取列表已更新，请重新打开详情')
  return {ceiling,self,winner,priority,slot}
}
async function packetDetailWinner(packet:RedemptionPacket,status:string,ceiling:number) {
  const where = { packetId:packet.id,status:'GRANTED',slot:{lte:ceiling} }
  const badgePrize=mixedPrize(packet.fixedReward)
  if (badgePrize) return badgePrize.slot<=ceiling ? prisma.redemptionPacketClaim.findFirst({where:{...where,slot:badgePrize.slot},select:claimListPick}) : null
  const reward = packet.fixedReward
  const pointsDraw = reward === null || (typeof reward === 'object' && !Array.isArray(reward) && reward.type === 'RANDOM_POINTS')
  if (!pointsDraw || (status!=='SOLD_OUT'&&status!=='ENDED'))return null
  return prisma.redemptionPacketClaim.findFirst({where:{...where,pointsAmount:{gt:0}},orderBy:[{pointsAmount:'desc'},{slot:'asc'}],select:claimListPick})
}
function combinedDetailLuckyKeys(reward: Prisma.JsonValue): Set<string> | null {
  if (!isCombinedPacketReward(reward) || !reward || typeof reward !== 'object' || Array.isArray(reward) || reward.planVersion !== 1) return null
  return new Set(publishedCombinedPacket(reward).groups.filter(group=>group.lucky).map(group=>group.key))
}

function legacyDetailLucky(row: PacketClaimRow, keys: Set<string> | null): boolean {
  if (keys && row.rewardGroupKey !== null) return keys.has(row.rewardGroupKey)
  const snapshot = row.rewardSnapshot
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot) || snapshot.type !== combinedPacketType) return false
  return typeof snapshot.lucky === 'boolean' ? snapshot.lucky : row.groupLucky === true
}

async function rankedPacketPage(packet:RedemptionPacket,viewer:string,context:DetailCursor,combined:boolean,keys:Set<string>|null):Promise<PacketClaimRow[]> {
  // The immutable published group is the same authority used by the admin group counts.
  // A historical row without a group key can use only a recognized combined receipt.
  const luckyByKey = keys?.size ? Prisma.sql`BINARY c.rewardGroupKey IN (${Prisma.join([...keys])})` : Prisma.sql`FALSE`
  const detailLucky = combined ? Prisma.sql`
    CASE
      WHEN ${keys !== null} AND c.rewardGroupKey IS NOT NULL THEN ${luckyByKey}
      WHEN JSON_UNQUOTE(JSON_EXTRACT(c.rewardSnapshot,'$.type')) <> ${combinedPacketType}
        OR JSON_EXTRACT(c.rewardSnapshot,'$.type') IS NULL THEN FALSE
      WHEN JSON_TYPE(JSON_EXTRACT(c.rewardSnapshot,'$.lucky')) = 'BOOLEAN'
        THEN JSON_UNQUOTE(JSON_EXTRACT(c.rewardSnapshot,'$.lucky')) = 'true'
      ELSE COALESCE(c.groupLucky,FALSE)
    END` : Prisma.sql`COALESCE(c.groupLucky,FALSE)`
  // Match the site's mutual-follow + active + not-blocked rule without loading everyone into memory.
  return prisma.$queryRaw<PacketClaimRow[]>(Prisma.sql
    `SELECT ranked.slot,ranked.userId,ranked.pointsAmount,ranked.createdAt,ranked.rewardSnapshot,ranked.groupLucky,ranked.rewardGroupKey,ranked.detailLucky,ranked.priorityKey
      FROM (SELECT c.slot,c.userId,c.pointsAmount,c.createdAt,c.rewardSnapshot,c.groupLucky,c.rewardGroupKey, ${detailLucky} AS detailLucky,
        CASE WHEN c.slot = ${context.self} THEN 0 WHEN c.slot = ${context.winner} OR ${detailLucky} = TRUE THEN 1
          WHEN u.id IS NOT NULL
            AND EXISTS(SELECT 1 FROM FriendFollow f WHERE f.followerId=${viewer} AND f.followedId=c.userId)
            AND EXISTS(SELECT 1 FROM FriendFollow f WHERE f.followerId=c.userId AND f.followedId=${viewer})
            AND NOT EXISTS(SELECT 1 FROM Block b WHERE b.blockerId=${viewer} AND b.blockedId=c.userId)
            AND NOT EXISTS(SELECT 1 FROM Block b WHERE b.blockerId=c.userId AND b.blockedId=${viewer}) THEN 2
          ELSE 3 END AS priorityKey
        FROM RedemptionPacketClaim c LEFT JOIN \`User\` u ON u.id=c.userId AND u.status='ACTIVE' AND u.isDeleted=false
        WHERE c.packetId=${packet.id} AND c.status='GRANTED' AND c.slot<=${context.ceiling}) ranked
      WHERE ranked.priorityKey>${context.priority} OR (ranked.priorityKey=${context.priority} AND ranked.slot<${context.slot})
      ORDER BY ranked.priorityKey ASC, ranked.slot DESC LIMIT 21`)
}

// Password and eligibility are re-checked even for a sold-out packet.
export async function readPacketClaimDetails(userId: string, password: string, before: number | null, personalCursor?: string | null, expectedPacketId?: string) {
  if (!password.trim() || password.length > 200 || (before !== null && (!Number.isSafeInteger(before) || before <= 0 || before > 100_001))) throw err('领取详情参数无效')
  const { packet, reused } = await packetForPublicCode(passwordDigest(password.trim()))
  if (!packet || packet.status === 'DRAFT' || packet.status === 'COMBINED_DRAFT') throw err('口令不正确或红包未发布',404)
  assertCurrentPacket(expectedPacketId, packet.id, reused)
  await requirePacketEligibility(prisma, packet, userId)
  return packetClaimDetailsFor(packet, userId, before, personalCursor)
}

export async function readOwnedPacketClaimDetails(userId: string, receiptId: string, cursor: string | null, ordinaryPilot = false) {
  const owned = await prisma.redemptionPacketClaim.findFirst({
    where: { id: receiptId, userId, status: 'GRANTED' },
    include: { packet: true },
  })
  if (!owned) throw err('领取记录不存在', 404)
  if (ordinaryPilot && supportsOrdinaryReceipt(owned.packet) && !await checkedOrdinaryReceipt(prisma,owned)) {
    throw err('正在确认领取结果，请稍后再试。',409)
  }
  if (isCombinedPacketReward(owned.packet.fixedReward) && !await checkedCombinedReceipt(prisma,owned)) throw err('正在确认领取结果，请稍后再试。',409)
  if (!owned.packet.publicClaim) {
    const allowed = await prisma.redemptionPacketEligibleUser.findUnique({
      where: { packetId_userId: { packetId: owned.packet.id, userId } }, select: { userId: true },
    })
    if (!allowed) return { ...present(owned.packet), showClaims: false, records: [], nextBefore: null, nextCursor: null, luckySlot: null, luckyWinner: null }
  }
  return packetClaimDetailsFor(owned.packet, userId, null, cursor)
}

async function packetClaimDetailsFor(packet: RedemptionPacket, userId: string, before: number | null, personalCursor?: string | null) {
  const base = { ...present(packet), ...(packet.showRemaining ? {totalSlots:packet.totalSlots,claimedSlots:packet.claimedSlots} : {}), records: [], nextBefore: null, nextCursor: null, luckySlot: null, luckyWinner: null }
  if (!packet.showClaims) return base
  const where = { packetId: packet.id, status: 'GRANTED' }
  const combined = isCombinedPacketReward(packet.fixedReward)
  const keys = combinedDetailLuckyKeys(packet.fixedReward)
  const personalized=personalCursor!==undefined
  let rank=personalCursor ? readDetailCursor(packet,userId,personalCursor) : null
  const winner=personalCursor && rank ? (rank.winner ? await prisma.redemptionPacketClaim.findUnique({where:{packetId_slot:{packetId:packet.id,slot:rank.winner}},select:claimListPick}) : null)
    : before===null ? await packetDetailWinner(packet,base.status,packet.claimedSlots) : null
  let rows:PacketClaimRow[]
  if(personalized){
    if(!rank){
      const own=winner?.userId===userId ? winner : await prisma.redemptionPacketClaim.findFirst({where:{...where,userId,slot:{lte:packet.claimedSlots}},orderBy:{slot:'desc'},select:{slot:true}})
      rank={ceiling:packet.claimedSlots,self:own?.slot??0,winner:winner?.slot??0,priority:0,slot:packet.claimedSlots+1}
    }
    rows=await rankedPacketPage(packet,userId,rank,combined,keys)
  } else {
    rows=await prisma.redemptionPacketClaim.findMany({where:{...where,...(before===null?{}:{slot:{lt:before}})},orderBy:{slot:'desc'},take:21,select:claimListPick})
  }
  const page=rows.slice(0,20)
  const last=page.at(-1)
  let nextCursor:string|null=null
  if(rows.length>20 && rank && last){
    const key=[rank.ceiling,rank.self,rank.winner,Number(last.priorityKey),last.slot].join('.')
    nextCursor=key+'.'+detailCursorStamp(packet,userId,key)
  }
  const ids=[...new Set([...page.map(row=>row.userId),...(winner?[winner.userId]:[])])]
  const people=ids.length ? await prisma.user.findMany({
    where:{id:{in:ids},status:'ACTIVE',isDeleted:false},select:{id:true,nickname:true,avatarUrl:true,nicknameModerationStatus:true,nicknameViolationDisplay:true},
  }) : []
  const avatars=new Map(people.map(person=>[person.id,publicImageUrl(person.avatarUrl)]))
  const names=new Map(people.map(person=>[person.id,getPublicUserDisplayName(person)]))
  return {...base,records:page.map(({userId:claimant,rewardSnapshot,priorityKey,groupLucky,rewardGroupKey,detailLucky,...row})=>({
      ...row,...claimBadgeLabel(rewardSnapshot),
      reward:publicClaimReward(rewardSnapshot),avatarUrl:avatars.get(claimant)??null,
      ...(combined ? {isLucky: detailLucky === undefined ? legacyDetailLucky({...row,userId:claimant,rewardSnapshot,groupLucky,rewardGroupKey},keys) : Boolean(detailLucky)}
        : isCombinedPacketReward(rewardSnapshot) ? {isLucky:Boolean(groupLucky)} : {}),
      nickname:names.get(claimant)||'一位院友',
      ...(personalized?{isSelf:claimant===userId,isFriend:Number(priorityKey)===2}:{}),
    })),
    nextBefore:!personalized&&rows.length>20&&last ? last.slot : null,nextCursor,luckySlot:winner?.slot??null,
    luckyWinner:winner ? {nickname:names.get(winner.userId)||'一位院友',pointsAmount:winner.pointsAmount,...claimBadgeLabel(winner.rewardSnapshot)} : null}
}

function snapshotPoints(amount: number): RedemptionRewardSnapshot {
  return { type: 'POINTS', pointsAmount: amount, badgeId: null, badgeName: null, badgeIconUrl: null }
}

export async function verifyCommittedPacketClaim(userId: string, receipt: { id: string; packetId: string; pointsAmount: number; reward: Prisma.JsonValue }) {
  const reward = receipt.reward
  const type = reward && typeof reward === 'object' && !Array.isArray(reward) ? reward.type : null
  // Pure non-monetary legacy packets already settle atomically; preserve their protocol.
  if (receipt.pointsAmount === 0 && type !== 'COMBINED_V1') return true
  const claim = await prisma.redemptionPacketClaim.findFirst({
    where: { id: receipt.id, packetId: receipt.packetId, userId, status: 'GRANTED' },
  })
  if (!claim || claim.pointsAmount !== receipt.pointsAmount) return false
  if (type === 'COMBINED_V1') return Boolean(await checkedCombinedReceipt(prisma, claim))
  if (type === 'POINTS') return Boolean(await checkedOrdinaryReceipt(prisma, claim))
  const log = await prisma.pointLog.findUnique({where:{businessKey:'redemption:packet-'+claim.id}})
  return Boolean(log && log.userId === userId && log.action === 'USER_REWARD' &&
    log.points === claim.pointsAmount && log.after - log.before === log.points)
}

export async function claimPacket(userId: string, password: string, requestKey: string, confirmRate?: () => Promise<void>, expectedPacketId?: string, protocol?: unknown, previousReceiptId?: string) {
  if (!password.trim() || password.length > 200 || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestKey)) throw err('领取请求无效')
  const digest = passwordDigest(password.trim())
  return redemptionPacketAdmission.run(digest, async()=>{
    await confirmRate?.()
    return settlePacketClaim(userId,digest,requestKey,expectedPacketId,protocol,previousReceiptId)
  })
}

async function settlePacketClaim(userId:string,digest:string,requestKey:string,expectedPacketId?:string,protocol?:unknown,previousReceiptId?:string) {
  for (let tries = 0; ; tries++) {
    let attemptedPacketId: string | undefined
    try {
      return await prisma.$transaction(async tx => {
        const code = await lockPacketCode(tx, digest)
        if (!code) throw err('口令不正确或红包尚未发布',404)
        const { packet } = code
        assertCurrentPacket(expectedPacketId, packet.id, code.reused)
        if (packet.status === 'DRAFT' || packet.status === 'COMBINED_DRAFT') throw err('口令不正确或红包尚未发布',404)
        const combined = isCombinedPacketReward(packet.fixedReward)
        if (protocol === ordinaryReceiptProtocol && (expectedPacketId !== packet.id || !supportsOrdinaryReceipt(packet))) {
          throw err('这份红包不支持到账确认，请重新打开。',409)
        }
        if (combined && (protocol !== combinedClaimProtocol || expectedPacketId !== packet.id)) {
          throw err('请使用支持组合奖励的新版红包页面。',409)
        }
        await requirePacketEligibility(tx,packet,userId)
        const prior = await tx.redemptionPacketClaim.findUnique({ where: { packetId_userId_requestKey: { packetId: packet.id, userId, requestKey } } })
        if (prior) {
          if (combined && !await checkedCombinedReceipt(tx,prior)) throw err('正在确认领取结果，请稍后再试。',409)
          return { packetId:packet.id,reward: prior.rewardSnapshot, status: prior.status, id: prior.id, pointsAmount: prior.pointsAmount, createdAt: prior.createdAt, remaining: present(packet).remaining, packetStatus: present(packet).status, recipients: packet.claimedUsers }
        }
        await lockShunItemUsers(tx, [userId])
        const user = await tx.user.findUnique({ where: { id: userId }, select: { isDeleted: true, status: true } })
        if (!user || user.isDeleted || user.status !== 'ACTIVE') throw err('当前账号不可领取红包',403)
        const now = new Date()
        let combinedUsed:number|undefined
        if (combined) {
          const latest = await tx.redemptionPacketClaim.findFirst({
            where:{packetId:packet.id,userId},orderBy:{claimNumber:'desc'},
          })
          combinedUsed=latest?.claimNumber??0
          if (latest && (previousReceiptId!==latest.id || combinedUsed>=packet.perUser || packetState(packet,now)!=='ACTIVE')) {
            const restored=await checkedCombinedReceipt(tx,latest)
            if (!restored) throw err('正在确认领取结果，请稍后再试。',409)
            return {...restored,packetId:packet.id,remaining:present(packet).remaining,packetStatus:present(packet).status,recipients:packet.claimedUsers}
          }
          if (!latest && previousReceiptId) throw err('领取记录已更新，请重新打开红包。',409)
          if (latest && !await checkedCombinedReceipt(tx,latest)) throw err('请先确认上一份红包的到账结果。',409)
        }
        const state = packetState(packet, now)
        if (state !== 'ACTIVE') throw err(({SCHEDULED:'红包还没开始',SOLD_OUT:'红包已经抢完',ENDED:'红包已经结束',CANCELLED:'红包已取消',DRAFT:'红包尚未发布'})[state],409)
        const used = combinedUsed ?? await tx.redemptionPacketClaim.count({ where: { packetId: packet.id, userId } })
        if (used >= packet.perUser) throw err('已达到这个红包的领取次数',409)
        if (combined && !combinedPacketControls().claims) throw err('组合红包领取暂时关闭，已到账记录仍可查看。',409)
        attemptedPacketId = packet.id
        const id = randomUUID()
        const raw = packet.fixedReward
        if (combined) {
          const plan = publishedCombinedPacket(raw)
          const slot = packet.claimedSlots + 1
          const chosen = await readCombinedPacketSlot(tx,packet.id,slot,packet.remainingBudget,plan.groups.length)
          const group = groupForCombinedAmount(plan,chosen.ordinal,chosen.amount,packet.remainingBudget,slot===packet.totalSlots)
          const result = await settleCombinedPacketRewards(tx,{
            claimId:id, userId, name:packet.name, amount:chosen.amount, assets:group.assets, now, shunVersion:enabledShunVersion,
          })
          const reward = {type:combinedPacketType,groupName:group.name,lucky:group.lucky,pointsAmount:result.pointsAmount,bonuses:result.outcomes}
          await notifyRedemptionSuccess(tx,{recordId:'packet-'+id,pointLogId:result.journal.pointLogId,userId,campaignName:packet.name,
            pointsAmount:result.pointsAmount,newBadgeNames:result.outcomes.flatMap(row=>row.kind==='BADGE'&&row.status==='GRANTED'?[row.name]:[]),
            alreadyOwnedBadgeNames:result.outcomes.flatMap(row=>row.kind==='BADGE'&&row.status==='ALREADY_OWNED'?[row.name]:[]),
          })
          await tx.redemptionPacketFailure.deleteMany({where:{packetId:packet.id,userId,requestKey}})
          const created = await tx.redemptionPacketClaim.create({data:{
            id,packetId:packet.id,userId,slot,claimNumber:used+1,requestKey,pointsAmount:result.pointsAmount,
            rewardSnapshot:reward,journal:result.journal,createdAt:now,rewardGroupKey:group.key,groupLucky:group.lucky,
          }})
          const updated = await tx.redemptionPacket.update({where:{id:packet.id},data:{
            claimedSlots:{increment:1},claimedUsers:{increment:used===0?1:0},remainingBudget:{decrement:result.pointsAmount},
          }})
          return { packetId:packet.id,reward:created.rewardSnapshot,status:created.status,id:created.id,pointsAmount:created.pointsAmount,createdAt:created.createdAt,
            remaining:present(updated,now).remaining,packetStatus:present(updated,now).status,recipients:updated.claimedUsers }
        }
        const shun = raw && typeof raw === 'object' && !Array.isArray(raw) && raw.type === 'SHUN_ITEM' ? parseRewardConfig(raw) : null
        const journal: Record<string, Prisma.InputJsonValue | null> = {}
        let actual: Prisma.InputJsonValue
        let pointsAmount = 0
        if (shun?.type === 'SHUN_ITEM' && isFreeShunItemCode(shun.code)) {
          const day = shunDay(now)
          const configVersion = await enabledShunVersion(tx,shun.code)
          const itemLedgerIds: string[] = []
          for (let n=1;n<=shun.quantity;n++) {
            const { entry } = await postShunItemMovement(tx, { userId, code:shun.code,type:'ADMIN_GRANT',day,configVersion,requestKey:'packet:'+id+':'+n })
            itemLedgerIds.push(entry.id)
          }
          actual=shun
          journal.shunEntryIds=itemLedgerIds
        } else {
          const mixed = mixedPrize(raw)
          const slot = packet.claimedSlots + 1
          const assignedBadge = mixed?.slot === slot ? mixed.badge : null
          let pointsBudget = packet.remainingBudget, pointsSlots = packet.totalSlots - packet.claimedSlots
          if (mixed && !assignedBadge) {
            if (mixed.slot > slot) {
              pointsSlots -= 1
              pointsBudget -= BADGE_DUPLICATE_POINTS
            } else {
              const earlier = await tx.redemptionPacketClaim.findUnique({where:{packetId_slot:{packetId:packet.id,slot:mixed.slot}},select:{pointsAmount:true}})
              if (!earlier) throw new Error('PACKET_BADGE_SLOT_MISMATCH')
              pointsBudget -= BADGE_DUPLICATE_POINTS - earlier.pointsAmount
            }
          }
          const low = mixed?.min ?? packet.minimumPoints, high = mixed?.max ?? packet.maximumPoints
          let planned: number | null = null
          if (!assignedBadge && low > 0 && raw && typeof raw==='object' && !Array.isArray(raw) && raw.distributionVersion === 1) {
            const ordinal = slot - 1 - (mixed && mixed.slot < slot ? 1 : 0)
            const start = (typeof raw.distributionStart === 'number' && Number.isSafeInteger(raw.distributionStart)) ? raw.distributionStart : 0
            if (start < 0 || start > ordinal) throw new Error('PACKET_DISTRIBUTION_MISMATCH')
            const jsonPath = '$[' + (ordinal - start) + ']'
            const entries = await tx.$queryRaw<{ amount: bigint | null; beforeAmount: bigint | null }[]>`
              SELECT CAST(JSON_UNQUOTE(JSON_EXTRACT(amounts, CONCAT(${jsonPath}, '[1]'))) AS UNSIGNED) AS amount,
                CAST(JSON_UNQUOTE(JSON_EXTRACT(amounts, CONCAT(${jsonPath}, '[0]'))) AS UNSIGNED) AS beforeAmount
              FROM RedemptionPacketDistribution WHERE packetId = ${packet.id}`
            const entry = entries[0]
            if (entry?.amount == null || entry.beforeAmount == null) throw new Error('PACKET_DISTRIBUTION_MISMATCH')
            planned = Number(entry.amount)
            if (Number(entry.beforeAmount) !== pointsBudget) {
              // Older Web can consume a slot between rollout and rollback using the
              // original bounded draw. Keep actual grants; privately reshuffle only what remains.
              const mode = raw.allocationMode==='UNIFORM' || raw.allocationMode==='VARIED' ? raw.allocationMode : null
              if (mode && validatePacketAllocation(pointsBudget,pointsSlots,low,high,mode)) throw err('剩余预算已无法按原随机模式分配，请联系管理员',409)
              const revised = packetDistribution(pointsBudget,pointsSlots,low,high,mode,raw.variedSamplerVersion !== 2)
              await tx.redemptionPacketDistribution.update({where:{packetId:packet.id},data:{amounts:revised}})
              await tx.redemptionPacket.update({where:{id:packet.id},data:{fixedReward:{...raw,distributionStart:ordinal} as Prisma.InputJsonValue}})
              planned = revised[0][1]
            }
            if (planned === null || !Number.isSafeInteger(planned) || planned < low || planned > high ||
                (pointsSlots === 1 ? pointsBudget !== planned : !packetBudgetValid(pointsBudget - planned, pointsSlots - 1, low, high))) {
              throw new Error('PACKET_DISTRIBUTION_MISMATCH')
            }
          }
          const chosen = assignedBadge ?? (low > 0
            ? snapshotPoints(planned ?? packetDraw(pointsBudget, pointsSlots, low, high))
            : parseRewardSnapshot(raw))
          if (!chosen) throw err('红包奖励当前无法领取',409)
          await validateRedemptionReward(tx, userId, chosen, now)
          const result = await grantRedemptionReward(tx, userId, chosen, 'packet-'+id, packet.name, now)
          const converted = Boolean(assignedBadge && result.badgeAlreadyOwned)
          const payout = converted ? await grantRedemptionReward(tx,userId,snapshotPoints(BADGE_DUPLICATE_POINTS),'packet-'+id,packet.name,now) : result
          pointsAmount=payout.pointsAwarded
          if ((converted ? BADGE_DUPLICATE_POINTS : chosen.pointsAmount) !== pointsAmount) throw new Error('PACKET_POINTS_MISMATCH')
          journal.pointsBusinessKey=payout.pointsBusinessKey
          journal.badgeGrantKey=chosen.badgeId && !result.badgeAlreadyOwned ? 'redemption:packet-'+id : null
          journal.avatarFrameGrantSourceId=chosen.avatarFrame && !result.frameAlreadyOwned ? 'packet-'+id : null
          actual={...chosen, type:converted?'POINTS':chosen.type, pointsAmount, badgeAlreadyOwned:result.badgeAlreadyOwned, frameAlreadyOwned:result.frameAlreadyOwned,
            ...(assignedBadge ? { mixedBadgePrize:true, badgeConverted:converted } : {})}
          await notifyRedemptionSuccess(tx, { recordId:'packet-'+id, pointLogId:payout.pointLogId, userId, campaignName:packet.name,
            newBadgeNames:result.newBadgeNames, alreadyOwnedBadgeNames:result.alreadyOwnedBadgeNames, pointsAmount,
            avatarFrame:chosen.avatarFrame?{name:chosen.avatarFrame.name,alreadyOwned:result.frameAlreadyOwned}:undefined })
        }
        await tx.redemptionPacketFailure.deleteMany({where:{packetId:packet.id,userId,requestKey}})
        const created = await tx.redemptionPacketClaim.create({ data: {
          id, packetId:packet.id,userId,slot:packet.claimedSlots+1,claimNumber:used+1,requestKey,rewardSnapshot:actual,journal,pointsAmount,createdAt:now,
        } })
        const updated = await tx.redemptionPacket.update({ where:{id:packet.id},data:{claimedSlots:{increment:1},claimedUsers:{increment:used===0?1:0},remainingBudget:{decrement:pointsAmount}} })
        return { packetId:packet.id,reward: created.rewardSnapshot, status: created.status, id: created.id, pointsAmount, createdAt: created.createdAt, remaining: present(updated,now).remaining, packetStatus: present(updated,now).status, recipients: updated.claimedUsers }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted })
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2034' && tries < 2) continue
      if (attemptedPacketId) {
        const packetId=attemptedPacketId
        await prisma.$transaction(async tx=>{
          await tx.$queryRaw`SELECT id FROM RedemptionPacket WHERE id=${packetId} FOR UPDATE`
          const granted = await tx.redemptionPacketClaim.findUnique({where:{packetId_userId_requestKey:{packetId,userId,requestKey}},select:{id:true}})
          if (!granted) await tx.redemptionPacketFailure.upsert({
            where:{packetId_userId_requestKey:{packetId,userId,requestKey}},
            create:{packetId,userId,requestKey,code:'GRANT_FAILED'},update:{},
          })
        },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted}).catch(error=>console.error('[redemption-packet.failure-record]', error))
      }
      throw e
    }
  }
}


export async function packetHistory(userId: string, ordinaryPilot = false) {
  if (ordinaryPilot) {
    const rows = await prisma.redemptionPacketClaim.findMany({where:{userId},take:50,orderBy:{createdAt:'desc'},
      include:{packet:{select:{name:true,perUser:true,fixedReward:true,minimumPoints:true}}}})
    const keys = rows.filter(row=>supportsOrdinaryReceipt(row.packet)).map(row=>'redemption:packet-'+row.id)
    const proof = keys.length ? await prisma.pointLog.findMany({where:{userId,businessKey:{in:keys}},
      select:{businessKey:true,userId:true,points:true,before:true,after:true,action:true}}) : []
    const byKey = new Map(proof.map(row=>[row.businessKey,row]))
    return rows.map(row=>{
      const {id,pointsAmount,status,rewardSnapshot,createdAt,packet:{name}}=row
      if (supportsOrdinaryReceipt(row.packet) && !checkOrdinaryReceipt(row,byKey.get('redemption:packet-'+id)??null)) {
        return {id,pointsAmount:0,status:'CONFIRMING',rewardSnapshot:null,createdAt,packet:{name}}
      }
      return {id,pointsAmount,status,rewardSnapshot,createdAt,packet:{name}}
    })
  }
  return prisma.redemptionPacketClaim.findMany({ where: { userId }, take:50, orderBy: {createdAt:'desc'}, select: {
    id:true, pointsAmount:true,status:true,rewardSnapshot:true,createdAt:true,packet:{select:{name:true}},
  } })
}

const adminSelect = {
  id:true,name:true,blessing:true,description:true,theme:true,status:true,startsAt:true,endsAt:true,totalSlots:true,claimedSlots:true,totalBudget:true,remainingBudget:true,
  allowEarlyEnd:true,publicClaim:true,showClaims:true,showRemaining:true,
} satisfies Prisma.RedemptionPacketSelect

export async function adminPackets() {
  const rows=await prisma.redemptionPacket.findMany({ select:{...adminSelect,_count:{select:{failures:true}}},take:100,orderBy:{createdAt:'desc'} })
  const now = new Date()
  return rows.map(({_count,...row})=>({...presentAdminPacket(row,now),failedCount:_count.failures}))
}

function presentAdminPacket(row: Prisma.RedemptionPacketGetPayload<{select: typeof adminSelect}>, now: Date) {
  return {
    ...row, status:row.status === 'ENDED' ? 'ENDED_EARLY' : packetState(row,now),
    canEnd:canEndPacketEarly(row,now),
    remainingSlots:Math.max(0,row.totalSlots-row.claimedSlots),
    grantedBudget:row.totalBudget-row.remainingBudget,
  }
}

export async function adminPacketRecords(id: string, offset=0, take=30) {
  const [packet, count, rows, failedCount] = await Promise.all([
    prisma.redemptionPacket.findUnique({ where:{id},select:{...adminSelect,fixedReward:true} }),
    prisma.redemptionPacketClaim.count({ where:{packetId:id} }),
    prisma.redemptionPacketClaim.findMany({ where:{packetId:id}, orderBy:{slot:'desc'},skip:offset,take }),
    prisma.redemptionPacketFailure.count({where:{packetId:id}}),
  ])
  if (!packet) throw err('红包不存在',404)
  const users = await prisma.user.findMany({where:{id:{in:rows.map(r=>r.userId)}}, select:{id:true,uid:true,nickname:true}})
  const byId=new Map(users.map(u=>[u.id,u]))
  const { fixedReward, ...publicPacket } = packet
  let groups: {key:string;name:string;count:number;lucky:boolean;claimed:number;remaining:number}[] | undefined
  if (fixedReward && typeof fixedReward==='object' && !Array.isArray(fixedReward) && fixedReward.type===combinedPacketType) {
    const base= fixedReward.planVersion===1 ? publishedCombinedPacket(fixedReward).groups :
      parseCombinedPacketConfig(fixedReward.config,packet.totalSlots).groups
    const claimed=fixedReward.planVersion===1 ? await prisma.redemptionPacketClaim.groupBy({
      by:['rewardGroupKey'],where:{packetId:id,status:'GRANTED'},_count:{_all:true},
    }) : []
    const counts=new Map(claimed.map(row=>[row.rewardGroupKey,row._count._all]))
    groups=base.map(group=>({key:group.key,name:group.name,count:group.count,lucky:group.lucky,
      claimed:counts.get(group.key)??0,remaining:group.count-(counts.get(group.key)??0)}))
  }
  return {packet:presentAdminPacket(publicPacket,new Date()),count,failedCount,...(groups?{groups}:{}),rows:rows.map(r=>({
    id:r.id,slot:r.slot,uid:byId.get(r.userId)?.uid??null, nickname:byId.get(r.userId)?.nickname??null,
    createdAt:r.createdAt,pointsAmount:r.pointsAmount,reward:r.rewardSnapshot,journal:r.journal,status:r.status,
    ...(groups ? {rewardGroupKey:r.rewardGroupKey,isLucky:r.groupLucky===true} : {}),
  }))}
}

export async function editPacketPresentation(operatorId: string, id: string, input: unknown) {
  const v = object(input)
  const data = { name: string(v.name,120,true), blessing: string(v.blessing,120), description: string(v.description,3000), theme: string(v.theme,32,true) }
  if (!['VERMILION','WINE','CHAMPAGNE'].includes(data.theme)) throw err('请选择有效主题')
  return prisma.$transaction(async tx => {
    const ids = await tx.$queryRaw<{id:string}[]>`SELECT id FROM RedemptionPacket WHERE id=${id} FOR UPDATE`
    if (!ids[0]) throw err('红包不存在',404)
    const row = await tx.redemptionPacket.update({ where:{ id }, data })
    await createAdminActionAudit(tx, { operatorId, action:'UPDATE_SETTING', operationType:'REDEMPTION_CAMPAIGN_UPDATE', targetType:'REDEMPTION_PACKET', targetId:id, targetTitle:row.name, metadata:{ packetAction:'EDIT_PRESENTATION', fields:Object.keys(data) } })
    return present(row)
  })
}

export async function transitionPacket(operatorId:string,id:string,action:'PUBLISH'|'END'|'CANCEL') {
  return prisma.$transaction(async tx=>{
    const ids = await tx.$queryRaw<{id:string}[]>`SELECT id FROM RedemptionPacket WHERE id=${id} FOR UPDATE`
    if (!ids[0]) throw err('红包不存在',404)
    const packet=await tx.redemptionPacket.findUniqueOrThrow({where:{id}})
    const now=new Date()
    if (action === 'PUBLISH' && isCombinedPacketReward(packet.fixedReward)) {
      if (!combinedPacketControls().publish || packet.status !== 'COMBINED_DRAFT' || packet.endsAt <= now) throw err('组合奖励暂仅可保存草稿。',409)
      const prepared = await prepareCombinedPublication(tx,packet.fixedReward,packet.totalSlots,packet.totalBudget,now,enabledShunVersion)
      const updated=await tx.redemptionPacket.update({where:{id},data:{status:'ACTIVE',fixedReward:prepared.published as unknown as Prisma.InputJsonValue,
        distribution:{create:{amounts:prepared.amounts}},
      }})
      await createAdminActionAudit(tx,{operatorId,action:'UPDATE_SETTING',operationType:'REDEMPTION_CAMPAIGN_UPDATE',targetType:'REDEMPTION_PACKET',
        targetId:id,targetTitle:packet.name,metadata:{packetAction:'PUBLISH',status:'ACTIVE',rewardMode:combinedPacketType}})
      return presentAdminPacket(updated,now)
    }
    if (action==='PUBLISH' && (packet.status!=='DRAFT' || packet.endsAt<=now)) throw err('只有未过期的草稿可以发布',409)
    if (action==='END' && packet.status==='ENDED') return presentAdminPacket(packet,now)
    if (action==='END' && !canEndPacketEarly(packet,now)) throw err('只有已发布且未结束、未领完的红包可以提前结束',409)
    if (action==='CANCEL' && (packet.status==='CANCELLED' || packet.status==='ENDED' || packet.endsAt<=now || packet.claimedSlots > 0)) throw err('已有领取记录或已结束，请使用提前结束（如允许）',409)
    const status=action==='PUBLISH'?'ACTIVE':action==='END'?'ENDED':'CANCELLED'
    const updated=await tx.redemptionPacket.update({where:{id}, data:{status}})
    await createAdminActionAudit(tx, {operatorId,action:'UPDATE_SETTING',operationType:'REDEMPTION_CAMPAIGN_UPDATE',targetType:'REDEMPTION_PACKET',targetId:id,targetTitle:packet.name,metadata:{packetAction:action,status}})
    // This budget is not debited from a wallet at creation. Keep the unspent
    // amount as an audit snapshot; the terminal status blocks all new grants.
    return presentAdminPacket(updated,now)
  })
}


function csvCell(value:unknown) {
  const raw=value==null?'':String(value)
  const safe=/^[\s\uFEFF]*[=+@-]/u.test(raw)?"'"+raw:raw
  return '"'+safe.replaceAll('"','""')+'"'
}

export async function exportPacketRecords(operatorId:string,id:string){
  const packet = await prisma.redemptionPacket.findUnique({where:{id},select:{name:true,claimedSlots:true,fixedReward:true}})
  if(!packet) throw err('红包不存在',404)
  await prisma.$transaction(tx=>createAdminActionAudit(tx,{operatorId,action:'UPDATE_SETTING',operationType:'REDEMPTION_CODE_EXPORT',targetType:'REDEMPTION_PACKET',targetId:id,targetTitle:packet.name,metadata:{format:'CSV'}}))
  const combined=isCombinedPacketReward(packet.fixedReward)
  let lastSlot=0
  const encoder=new TextEncoder()
  return new ReadableStream<Uint8Array>({
    async pull(controller){
      if(lastSlot===0 && combined)controller.enqueue(encoder.encode('\uFEFF份数,UID,昵称,领取时间（UTC）,奖励组,实际挂号费,其他奖励,手气王,领取状态\r\n'))
      if(lastSlot===0 && !combined)controller.enqueue(encoder.encode('\uFEFF份数,UID,昵称,领取时间（UTC）,实际挂号费,状态,实际奖励,关联流水\r\n'))
      const rows=await prisma.redemptionPacketClaim.findMany({where:{packetId:id,slot:{gt:lastSlot,lte:packet.claimedSlots}},orderBy:{slot:'asc'},take:1000})
      if(!rows.length){controller.close();return}
      const users=await prisma.user.findMany({where:{id:{in:rows.map(r=>r.userId)}},select:{id:true,uid:true,nickname:true}})
      const people=new Map(users.map(u=>[u.id,u]))
      const table=rows.map(r=>{
        const fields=[r.slot,people.get(r.userId)?.uid,people.get(r.userId)?.nickname,r.createdAt.toISOString()]
        if (combined) {
          const reward=r.rewardSnapshot
          const detail=(reward && typeof reward==='object' && !Array.isArray(reward))?reward:null
          const bonuses= Array.isArray(detail?.bonuses) ? detail.bonuses.flatMap(bonus=>{
            if (!bonus || typeof bonus!=='object' || Array.isArray(bonus) || typeof bonus.name!=='string') return []
            const state=bonus.status==='GRANTED'?'已发放':bonus.status==='ALREADY_OWNED'?'已拥有，未重复发放':'曾领取，未重复发放'
            return [bonus.name+(typeof bonus.quantity==='number'?' × '+bonus.quantity:'')+'（'+state+'）']
          }).join('；') : ''
          fields.push(typeof detail?.groupName==='string'?detail.groupName:r.rewardGroupKey??'',r.pointsAmount,bonuses,r.groupLucky?'是':'否',r.status)
        } else fields.push(r.pointsAmount,r.status,JSON.stringify(r.rewardSnapshot),JSON.stringify(r.journal))
        return fields.map(csvCell).join(',')
      }).join('\r\n')
      controller.enqueue(encoder.encode(table+'\r\n'))
      lastSlot=rows.at(-1)!.slot
      if(rows.length<1000)controller.close()
    },
  })
}
