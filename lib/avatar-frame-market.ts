import { Prisma, type PrismaClient } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { resolveUserAvatarFrameStatus } from '@/lib/avatar-frame'
import { consumeRegistrationFee } from '@/lib/registration-fee'
import { avatarFrameGrantKey, grantAvatarFrameWithDb } from '@/lib/avatar-frame-service'
import { completedFrameRevenueWeek, frameRenewalExpiry, frameRevenue, frameRevenueMonth } from '@/lib/avatar-frame-market-rules'

type PurchaseInput = { buyerId: string; productId: string; durationDays: 30 | 60; requestKey: string; expectedRuleVersion?: number }
export class FrameMarketError extends Error {
  constructor(public code: string, public status = 409) { super(code) }
}
export async function withFrameTransactionRetry<T>(operation: () => Promise<T>) {
  for (let attempt=0;;attempt++) {
    try { return await operation() } catch (e) {
      const known=e instanceof Prisma.PrismaClientKnownRequestError
      const rollback=known&&(e.code==='P2034'||e.code==='P2002'||(e.code==='P2010'&&['1213','1205'].includes(String(e.meta?.code))))
      if(!rollback||attempt>=3)throw e
      await new Promise(resolve=>setTimeout(resolve,20*(attempt+1)))
    }
  }
}
/** Server-only clock injection is used by real isolated MySQL tests; never accepted by HTTP. */
export async function purchaseFrame(input:PurchaseInput, options:{db?:PrismaClient;clock?:()=>Date}={}) {
  if(!/^[a-zA-Z0-9_-]{8,100}$/.test(input.requestKey)||![30,60].includes(input.durationDays))throw new FrameMarketError('INVALID_PURCHASE',400)
  const db=options.db??prisma
  const preflight=await db.frameMarketProduct.findUnique({where:{id:input.productId},select:{creatorId:true}})
  if(!preflight)throw new FrameMarketError('PRODUCT_NOT_FOUND',404)
  return withFrameTransactionRetry(()=>db.$transaction(async tx=>{
    // Every currency and monthly-cap operation shares sorted existing User-row locks.
    for(const id of [...new Set([input.buyerId,preflight.creatorId])].sort()) {
      const rows=await tx.$queryRaw<Array<{id:string}>>`SELECT id FROM User WHERE id=${id} FOR UPDATE`
      if(!rows.length)throw new FrameMarketError('USER_NOT_FOUND',404)
    }
    const previous=await tx.frameMarketExchange.findUnique({where:{buyerId_requestKey:{buyerId:input.buyerId,requestKey:input.requestKey}}})
    if(previous){if(previous.productId!==input.productId||previous.durationDays!==input.durationDays)throw new FrameMarketError('IDEMPOTENCY_CONFLICT');if(input.expectedRuleVersion!==undefined){const bound=await tx.frameMarketRule.findUniqueOrThrow({where:{id:previous.ruleId},select:{version:true}});if(bound.version!==input.expectedRuleVersion)throw new FrameMarketError('IDEMPOTENCY_CONFLICT')}return {exchange:previous,duplicate:true}}
    await tx.$queryRaw`SELECT id FROM FrameMarketProduct WHERE id=${input.productId} FOR UPDATE`
    const product=await tx.frameMarketProduct.findUnique({where:{id:input.productId},include:{AvatarFrame:true,Creator:{select:{status:true,isDeleted:true}}}})
    if(!product||!product.listed||product.violationDisabled||product.AvatarFrame.seriesId||product.AvatarFrame.status!=='ACTIVE')throw new FrameMarketError('PRODUCT_UNAVAILABLE')
    if(product.creatorId!==preflight.creatorId)throw new FrameMarketError('PRODUCT_CHANGED')
    if(product.creatorId===input.buyerId)throw new FrameMarketError('CREATOR_ALREADY_OWNS')
    const buyer=await tx.user.findUniqueOrThrow({where:{id:input.buyerId},select:{status:true,isDeleted:true}})
    if(buyer.status!=='ACTIVE'||buyer.isDeleted||product.Creator.status!=='ACTIVE'||product.Creator.isDeleted)throw new FrameMarketError('ACCOUNT_UNAVAILABLE',403)
    const now=options.clock?.()??new Date()
    const rule=await tx.frameMarketRule.findFirst({where:{effectiveAt:{lte:now}},orderBy:[{effectiveAt:'desc'},{version:'desc'}]})
    if(!rule?.enabled)throw new FrameMarketError('MARKET_DISABLED',503)
    if(input.expectedRuleVersion!==undefined&&rule.version!==input.expectedRuleVersion)throw new FrameMarketError('PRICE_RULE_CHANGED_RECONFIRM')
    const owned=await tx.userAvatarFrame.findMany({where:{userId:input.buyerId,avatarFrameId:product.avatarFrameId,status:{not:'REVOKED'}}})
    const permanent=owned.some(r=>r.expiresAt===null&&resolveUserAvatarFrameStatus(r,now)==='ACTIVE')
    const latest=owned.reduce<Date|null>((date,row)=>row.expiresAt&&(!date||row.expiresAt>date)?row.expiresAt:date,null)
    let expiresAt:Date
    try{expiresAt=frameRenewalExpiry(now,{permanent,expiresAt:latest},input.durationDays,rule.renewalHours)}catch(e){throw new FrameMarketError(e instanceof Error?e.message:'OWNERSHIP_INELIGIBLE')}
    const amount=input.durationDays===30?rule.price30:rule.price60
    const renewal=latest!==null&&latest.getTime()>now.getTime()
    const businessKey=`avatar-frame-purchase:${input.buyerId}:${input.requestKey}`
    const debit=await consumeRegistrationFee(tx,{userId:input.buyerId,amount,action:renewal?'AVATAR_FRAME_RENEWAL':'AVATAR_FRAME_PURCHASE',reason:`跳蚤市场 · ${product.AvatarFrame.name} · ${input.durationDays}天`,businessKey,now})
    if(debit.duplicate)throw new FrameMarketError('PURCHASE_LEDGER_RECONCILIATION_REQUIRED',503)
    const pointLog=await tx.pointLog.findUniqueOrThrow({where:{businessKey},select:{id:true}})
    const scope=`market-product:${product.id}`
    const grantKey=avatarFrameGrantKey({userId:input.buyerId,avatarFrameId:product.avatarFrameId,scope})
    const marketRight=await tx.userAvatarFrame.findUnique({where:{grantKey}})
    let ownershipId:string
    if(marketRight){
      if(marketRight.status==='REVOKED')throw new FrameMarketError('MARKET_RIGHT_REVOKED')
      await tx.userAvatarFrame.update({where:{id:marketRight.id},data:{expiresAt,status:'ACTIVE'}});ownershipId=marketRight.id
    }else{
      const granted=await grantAvatarFrameWithDb(tx,{userId:input.buyerId,avatarFrameId:product.avatarFrameId,sourceType:'MARKET',sourceId:product.id,sourceLabel:'跳蚤市场兑换',validityType:'FIXED_DATE',expiresAt,idempotencyScope:scope,grantedAt:now});ownershipId=granted.recordId
    }
    const exchange=await tx.frameMarketExchange.create({data:{buyerId:input.buyerId,productId:product.id,ruleId:rule.id,ownershipId,pointLogId:pointLog.id,requestKey:input.requestKey,durationDays:input.durationDays,amount,renewal,previousExpiresAt:latest,expiresAt,confirmedAt:now}})
    const month=frameRevenueMonth(now)
    // Future cap changes do not retroactively mutate a month already created.
    const capRule=await tx.frameMarketRule.findFirst({where:{effectiveAt:{lte:now},capEffectiveMonth:{lte:month}},orderBy:[{capEffectiveMonth:'desc'},{effectiveAt:'desc'},{version:'desc'}]})
    if(!capRule)throw new FrameMarketError('MONTHLY_RULE_MISSING',503)
    const monthly=await tx.frameRevenueMonth.upsert({where:{creatorId_month:{creatorId:product.creatorId,month}},create:{creatorId:product.creatorId,month,capUnits:capRule.monthlyCapUnits},update:{}})
    const revenue=frameRevenue(amount,monthly.effectiveUnits,{basisPoints:rule.revenueBasisPoints,capUnits:monthly.capUnits})
    await tx.frameRevenueEntry.create({data:{exchangeId:exchange.id,monthId:monthly.id,theoreticalUnits:revenue.theoretical,effectiveUnits:revenue.effective,excludedUnits:revenue.excluded,weekStart:completedFrameRevenueWeek(now).end,earnedAt:now}})
    await tx.frameRevenueMonth.update({where:{id:monthly.id},data:{effectiveUnits:{increment:revenue.effective},theoreticalUnits:{increment:revenue.theoretical},excludedUnits:{increment:revenue.excluded}}})
    await tx.frameMarketProduct.update({where:{id:product.id},data:{saleCount:{increment:1},...(renewal?{renewalCount:{increment:1}}:{})}})
    return {exchange,duplicate:false}
  },{timeout:20000,maxWait:15000}))
}
