import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { FrameMarketError,withFrameTransactionRetry } from '@/lib/avatar-frame-market'
import { frameRevenueMonth } from '@/lib/avatar-frame-market-rules'
import { FRAME_CREATOR_COMMISSION_V2_BASIS_POINTS } from '@/lib/avatar-frame-creator-revenue-v2'
export type FrameRuleInput={requestKey:string;expectedVersion:number;enabled:boolean;price30:number;price60:number;revenueBasisPoints:number;monthlyCapUnits:string;renewalHours:number;effectiveAt:string}
export async function createFrameMarketRule(adminId:string,input:FrameRuleInput,now=new Date()){
 if(!input||!/^[a-zA-Z0-9_-]{8,100}$/.test(input.requestKey)||!Number.isSafeInteger(input.expectedVersion)||typeof input.enabled!=='boolean'||![input.price30,input.price60].every(p=>Number.isSafeInteger(p)&&p>0&&p<=1000000)||!Number.isSafeInteger(input.revenueBasisPoints)||input.revenueBasisPoints<0||input.revenueBasisPoints>10000||input.revenueBasisPoints%10!==0||!Number.isInteger(input.renewalHours)||input.renewalHours<1||input.renewalHours>168||typeof input.monthlyCapUnits!=='string'||!/^\d{1,12}$/.test(input.monthlyCapUnits))throw new FrameMarketError('INVALID_MARKET_RULE',400)
 const effectiveAt=new Date(input.effectiveAt);if(!Number.isFinite(effectiveAt.getTime()))throw new FrameMarketError('RULE_EFFECTIVE_TIME_MUST_BE_FUTURE',400)
 const cap=BigInt(input.monthlyCapUnits),canonical=JSON.stringify(input)
 return withFrameTransactionRetry(()=>prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM User WHERE id=${adminId} FOR UPDATE`
  const previous=await tx.adminActionLog.findFirst({where:{adminId,action:'FRAME_MARKET_RULE_CREATED',detail:{path:'$.requestKey',equals:input.requestKey}},orderBy:{createdAt:'desc'}})
  if(previous){const detail=previous.detail as Prisma.JsonObject;if(detail.canonical!==canonical)throw new FrameMarketError('IDEMPOTENCY_CONFLICT');return tx.frameMarketRule.findUniqueOrThrow({where:{id:String(detail.ruleId)}})}
  if(effectiveAt<now)throw new FrameMarketError('RULE_EFFECTIVE_TIME_MUST_BE_FUTURE',400)
  const latest=await tx.frameMarketRule.findFirst({orderBy:{version:'desc'}})
  if((latest?.version??0)!==input.expectedVersion)throw new FrameMarketError('RULE_VERSION_CHANGED')
  if(latest&&effectiveAt<latest.effectiveAt)throw new FrameMarketError('RULE_EFFECTIVE_ORDER_INVALID',400)
  const month=frameRevenueMonth(effectiveAt),[year,n]=frameRevenueMonth(now).split('-').map(Number),nextMonth=frameRevenueMonth(new Date(Date.UTC(year,n,1)-8*3600000))
  // Initial rule establishes the default month. Changed caps only take effect next calendar month.
  const capEffectiveMonth=latest&&latest.monthlyCapUnits!==cap?(month>nextMonth?month:nextMonth):(latest?.capEffectiveMonth??month)
  const rule=await tx.frameMarketRule.create({data:{version:(latest?.version??0)+1,enabled:input.enabled,price30:input.price30,price60:input.price60,revenueBasisPoints:input.revenueBasisPoints,monthlyCapUnits:cap,renewalHours:input.renewalHours,effectiveAt,capEffectiveMonth,createdById:adminId}})
  await tx.adminActionLog.create({data:{adminId,targetUserId:adminId,action:'FRAME_MARKET_RULE_CREATED',detail:{requestKey:input.requestKey,canonical,ruleId:rule.id,beforeRuleId:latest?.id??null,version:rule.version,capEffectiveMonth}}})
  return rule
 }))
}


/** Schedule the V2 default without changing prices, availability or monthly caps. */
export async function scheduleFrameCreatorCommissionV2(adminId: string,
 input: {requestKey: string; expectedVersion: number; effectiveAt: string}, now = new Date()) {
 if (!input || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 1) throw new FrameMarketError('RULE_VERSION_CHANGED')
 const before = await prisma.frameMarketRule.findUnique({where:{version:input.expectedVersion}})
 if (!before) throw new FrameMarketError('RULE_VERSION_CHANGED')
 return createFrameMarketRule(adminId,{
  requestKey:input.requestKey,expectedVersion:input.expectedVersion,effectiveAt:input.effectiveAt,
  enabled:before.enabled,price30:before.price30,price60:before.price60,
  revenueBasisPoints:FRAME_CREATOR_COMMISSION_V2_BASIS_POINTS,monthlyCapUnits:String(before.monthlyCapUnits),renewalHours:before.renewalHours,
 },now)
}
