import { Prisma, type MaterialRedemptionReminder } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { publicImageUrl, storedImageUrl } from '@/lib/images'
import { PUBLIC_COS_HOST } from '@/lib/media-url'
import {
  materialReminderWindow, reminderCanClaim, reminderIdentityKey, validReminderIdentity,
  parseReminderOffsets, REMINDER_MAX_OFFSET, REMINDER_DAY_MINUTES, REMINDER_MINUTE_MS,
  REMINDER_MAX_BATCH, REMINDER_CLAIM_NONCE,
  type MaterialReminderCard, type MaterialReminderConfig, type MaterialReminderMaterial,
  type ReminderIdentity, type ClaimedMaterialReminder,
} from '@/lib/material-reminder-domain'

export function materialReminderRuntimeEnabled(){return process.env.MATERIAL_REDEMPTION_POPUP_ENABLED==='1'}
export class MaterialReminderError extends Error {
  constructor(readonly code:string,message:string,readonly status=400){super(message);this.name='MaterialReminderError'}
}
const selectMaterial={
  id:true,title:true,coverImageUrl:true,stockRemaining:true,status:true,publishedAt:true,
  exchangeStartAt:true,exchangeEndAt:true,redemptionRule:true,linkedActivityId:true,
  linkedActivity:{select:{id:true,status:true,startsAt:true,endsAt:true}},
} satisfies Prisma.MaterialRedemptionSelect
const reminderSelect={...selectMaterial,reminder:true} satisfies Prisma.MaterialRedemptionSelect
type MaterialWithReminder=Prisma.MaterialRedemptionGetPayload<{select:typeof reminderSelect}>

function text(value:unknown,max:number):string|null{
  if(value===undefined||value===null||value==='')return null
  if(typeof value!=='string'||value.trim().length>max)throw new MaterialReminderError('INVALID_REMINDER','提醒文字长度或格式无效')
  return value.trim()||null
}
function validReminderImage(value:string|null){
  if(!value)return null
  const stored=storedImageUrl(value)
  if(!stored)return null
  try{
    const parsed=new URL(stored)
    // Popup images may be delivered to every authenticated viewer. Do not
    // expose arbitrary external tracking URLs or scoped/private media.
    if(parsed.protocol!=='https:'||parsed.hostname!==PUBLIC_COS_HOST||parsed.port||parsed.username||parsed.password||
      parsed.search||parsed.hash||!/^\/material-redemptions\/[a-zA-Z0-9_-]+\.(?:webp|png|jpe?g|avif|gif)$/i.test(parsed.pathname))return null
    return stored
  }catch{return null}
}
type ReminderConfigWrite=Omit<MaterialReminderConfig,'stoppedForDate'>
/** Admin forms submit absolute Beijing minute inputs. Null custom dates mean
 * inherit the exchange day forever, rather than freezing a historical date. */
export function normalizeMaterialReminderInput(input:unknown,exchangeStartAt:Date):ReminderConfigWrite{
  if(input!==undefined&&(!input||typeof input!=='object'||Array.isArray(input)))throw new MaterialReminderError('INVALID_REMINDER','兑换提醒配置无效')
  const row=(input??{}) as Record<string,unknown>
  if(row.enabled!==undefined&&typeof row.enabled!=='boolean')throw new MaterialReminderError('INVALID_REMINDER','提醒开关无效')
  const offsets=parseReminderOffsets(row.displayStartAt,row.displayEndAt,exchangeStartAt)
  if(!offsets)throw new MaterialReminderError('INVALID_REMINDER','提醒开始和结束时间无效，须为北京时间且开始早于结束（距兑换日最多七天）')
  const image=text(row.imageUrl,1000),imageUrl=validReminderImage(image)
  if(image&&!imageUrl)throw new MaterialReminderError('INVALID_REMINDER_IMAGE','请使用物料图片上传入口提供的站内图片')
  return {enabled:row.enabled!==false,title:text(row.title,100),description:text(row.description,500),imageUrl,...offsets}
}
function card(material:MaterialReminderMaterial,config:MaterialReminderConfig,now:Date):MaterialReminderCard|null{
  const window=materialReminderWindow(material,config,now)
  if(!window)return null
  const image=validReminderImage(config.imageUrl)||validReminderImage(material.coverImageUrl)
  return {
    materialId:window.materialId,activityKey:window.activityKey,redemptionDate:window.redemptionDate,
    title:config.title||material.title,description:config.description,
    imageUrl:publicImageUrl(image),linkedActivityId:material.linkedActivityId,
    exchangeStartAt:window.exchangeStartAt.toISOString(),exchangeEndAt:window.exchangeEndAt.toISOString(),
    displayStartAt:window.displayStartAt.toISOString(),displayEndAt:window.displayEndAt.toISOString(),
    state:window.state,href:'/material-redemptions/'+encodeURIComponent(material.id),
  }
}
export function serializeMaterialReminderAdmin(material:MaterialReminderMaterial,config:MaterialRedemptionReminder|null|undefined,now=new Date()){
  if(!config)return null
  const preview=card(material,config,now)
  const midnight=preview?new Date(preview.redemptionDate+'T00:00:00+08:00').getTime():null
  // Expose manual overrides, never persist clipped effective dates as overrides.
  return {enabled:config.enabled,title:config.title,description:config.description,imageUrl:publicImageUrl(validReminderImage(config.imageUrl)),
    displayStartAt:config.startOffsetMinutes===null||midnight===null?null:new Date(midnight+config.startOffsetMinutes*REMINDER_MINUTE_MS).toISOString(),
    displayEndAt:config.endOffsetMinutes===null||midnight===null?null:new Date(midnight+(config.endOffsetMinutes-1)*REMINDER_MINUTE_MS).toISOString(),
    stoppedForDate:config.stoppedForDate,preview,runtimeEnabled:materialReminderRuntimeEnabled()}
}

const CACHE_MS=10_000
let candidateCache:{at:number;rows:MaterialWithReminder[]}|null=null
let candidatePending:Promise<MaterialWithReminder[]>|null=null
export function invalidateMaterialReminderCandidates(){candidateCache=null;candidatePending=null}
async function candidateRows(now:Date){
  if(candidateCache&&now.getTime()-candidateCache.at>=0&&now.getTime()-candidateCache.at<CACHE_MS)return candidateCache.rows
  if(candidatePending)return candidatePending
  const maxOffset=(REMINDER_MAX_OFFSET+REMINDER_DAY_MINUTES)*REMINDER_MINUTE_MS
  const request=prisma.materialRedemption.findMany({
    where:{status:'PUBLISHED',publishedAt:{not:null},exchangeEndAt:{gte:now},
      exchangeStartAt:{gte:new Date(now.getTime()-maxOffset),lte:new Date(now.getTime()+maxOffset)},reminder:{is:{enabled:true}}},
    orderBy:[{exchangeStartAt:'asc'},{id:'asc'}],select:reminderSelect,
  })
  candidatePending=request
  try{
    const rows=await request
    if(candidatePending===request)candidateCache={at:now.getTime(),rows}
    return rows
  }finally{if(candidatePending===request)candidatePending=null}
}
export async function listMaterialReminderCandidates(userId:string,now=new Date()){
  if(!materialReminderRuntimeEnabled())return {enabled:false,serverNow:now.toISOString(),nextCheckAt:null,candidates:[] as MaterialReminderCard[]}
  const cards=(await candidateRows(now)).flatMap(row=>row.reminder?[card(row,row.reminder,now)]:[]).filter((item):item is MaterialReminderCard=>Boolean(item))
  const active=cards.filter(item=>reminderCanClaim(item.state))
  const existing=active.length?await prisma.materialReminderExposure.findMany({
    where:{userId,materialId:{in:[...new Set(active.map(item=>item.materialId))]},redemptionDate:{in:[...new Set(active.map(item=>item.redemptionDate))]}},
    select:{materialId:true,activityKey:true,redemptionDate:true},
  }):[]
  const displayed=new Set(existing.map(reminderIdentityKey))
  const upcoming=cards.flatMap(item=>[item.displayStartAt,item.exchangeStartAt,item.displayEndAt])
    .map(value=>new Date(value).getTime()).filter(value=>value>now.getTime())
  return {enabled:true,serverNow:now.toISOString(),nextCheckAt:upcoming.length?new Date(Math.min(...upcoming)).toISOString():null,
    candidates:active.filter(item=>!displayed.has(reminderIdentityKey(item))).slice(0,REMINDER_MAX_BATCH)}
}
function validNonce(value:unknown):value is string{return typeof value==='string'&&REMINDER_CLAIM_NONCE.test(value)}
function validId(value:unknown):value is string{return typeof value==='string'&&value.length>0&&value.length<=191}

export async function claimMaterialReminders(userId:string,nonce:unknown,requested:unknown,now=new Date()):Promise<ClaimedMaterialReminder[]>{
  if(!materialReminderRuntimeEnabled())return []
  if(!validNonce(nonce)||!Array.isArray(requested)||!requested.length||requested.length>REMINDER_MAX_BATCH||
    !requested.every(validReminderIdentity))throw new MaterialReminderError('INVALID_REMINDER_CLAIM','提醒请求无效')
  const identities=new Map<string,ReminderIdentity>(requested.map(item=>[reminderIdentityKey(item),item]))
  const ids=[...new Set(requested.map(item=>item.materialId))].sort()
  // The candidate cache is never a permission check. Re-read authoritative
  // material and activity state before inserting unique account/day claims.
  return prisma.$transaction(async tx=>{
    const previous=await tx.materialReminderExposure.findMany({where:{userId,claimNonce:nonce},
      select:{id:true,materialId:true,activityKey:true,redemptionDate:true,shownAt:true,dismissedAt:true}})
    if(previous.some(row=>row.shownAt||row.dismissedAt))return []
    const rows=await tx.materialRedemption.findMany({where:{id:{in:ids}},select:reminderSelect})
    const valid=rows.flatMap(row=>row.reminder?[card(row,row.reminder,now)]:[]).filter((item):item is MaterialReminderCard=>
      Boolean(item&&reminderCanClaim(item.state)&&identities.has(reminderIdentityKey(item))))
      .sort((a,b)=>reminderIdentityKey(a).localeCompare(reminderIdentityKey(b)))
    if(!valid.length)return []
    // A retry with the same nonce must not expand the original claim group.
    if(!previous.length){
      await tx.materialReminderExposure.createMany({data:valid.map(item=>({
        userId,materialId:item.materialId,activityKey:item.activityKey,redemptionDate:item.redemptionDate,
        claimNonce:nonce,claimedAt:now,exchangeEndAt:new Date(item.exchangeEndAt),
      })),skipDuplicates:true})
    }
    const claimed=await tx.materialReminderExposure.findMany({
      where:{userId,claimNonce:nonce,shownAt:null,dismissedAt:null},select:{id:true,materialId:true,activityKey:true,redemptionDate:true},
    })
    const byIdentity=new Map(claimed.map(item=>[reminderIdentityKey(item),item.id]))
    return valid.flatMap(item=>{
      const id=byIdentity.get(reminderIdentityKey(item))
      return id?[{...item,exposureId:id}]:[]
    })
  },{isolationLevel:Prisma.TransactionIsolationLevel.ReadCommitted})
}
function validExposureIds(value:unknown):value is string[]{
  return Array.isArray(value)&&value.length>0&&value.length<=REMINDER_MAX_BATCH&&value.every(validId)
}
export async function materialReminderClaimStatus(userId:string,ids:unknown,now=new Date()){
  if(!validExposureIds(ids))throw new MaterialReminderError('INVALID_REMINDER_CLAIM','提醒请求无效')
  if(!materialReminderRuntimeEnabled())return {enabled:false,serverNow:now.toISOString(),items:[]}
  const rows=await prisma.materialReminderExposure.findMany({
    where:{userId,id:{in:ids},dismissedAt:null},
    select:{id:true,materialId:true,activityKey:true,redemptionDate:true,material:{select:reminderSelect}},
  })
  return {enabled:true,serverNow:now.toISOString(),items:rows.map(row=>{
    const current=row.material.reminder?card(row.material,row.material.reminder,now):null
    const matching=current&&reminderIdentityKey(current)===reminderIdentityKey(row)
    if(!matching||current.state==='ENDED'||current.state==='DISABLED'||current.state==='PENDING')
      return {exposureId:row.id,state:'ENDED' as const,card:null}
    return {exposureId:row.id,state:current.state,card:{...current,exposureId:row.id}}
  })}
}
async function authorizedEventTarget(userId:string,nonce:string,exposureId:string,now:Date){
  const row=await prisma.materialReminderExposure.findFirst({where:{id:exposureId,userId,claimNonce:nonce},
    select:{id:true,materialId:true,activityKey:true,redemptionDate:true,shownAt:true,clickedAt:true,dismissedAt:true,material:{select:reminderSelect}}})
  if(!row)return null
  const current=row.material.reminder?card(row.material,row.material.reminder,now):null
  return {row,current:current&&reminderIdentityKey(current)===reminderIdentityKey(row)?current:null}
}
export async function recordMaterialReminderEvent(userId:string,nonce:unknown,exposureId:unknown,event:'shown'|'click',now=new Date()){
  if(!materialReminderRuntimeEnabled())throw new MaterialReminderError('REMINDER_DISABLED','兑换提醒暂未开启',409)
  if(!validNonce(nonce)||!validId(exposureId))throw new MaterialReminderError('INVALID_REMINDER_EVENT','提醒记录无效')
  const target=await authorizedEventTarget(userId,nonce,exposureId,now)
  if(!target)throw new MaterialReminderError('REMINDER_EVENT_NOT_FOUND','提醒记录无效',404)
  // Exact retries remain successful even after a later dismiss or expiry.
  if(event==='shown'&&target.row.shownAt)return {ok:true}
  if(event==='click'&&target.row.clickedAt)return {ok:true,href:'/material-redemptions/'+encodeURIComponent(target.row.materialId)}
  if(target.row.dismissedAt||!target.current||
      (event==='click'?!reminderCanClaim(target.current.state):!reminderCanClaim(target.current.state)&&target.current.state!=='SOLD_OUT'))
    throw new MaterialReminderError('REMINDER_NO_LONGER_ACTIVE','物料提醒状态已变更',409)
  const where={id:exposureId,userId,claimNonce:nonce,dismissedAt:null}
  // A click is also proof that the card was visible; make lost impression
  // acknowledgement recoverable without counting another display.
  await prisma.$transaction(async tx=>{
    await tx.materialReminderExposure.updateMany({where:{...where,shownAt:null},data:{shownAt:now}})
    if(event==='click')await tx.materialReminderExposure.updateMany({where:{...where,shownAt:{not:null},clickedAt:null},data:{clickedAt:now}})
  })
  const saved=await prisma.materialReminderExposure.findFirst({where:{id:exposureId,userId,claimNonce:nonce},select:{shownAt:true,clickedAt:true}})
  if(!(event==='shown'?saved?.shownAt:saved?.clickedAt))throw new MaterialReminderError('REMINDER_NO_LONGER_ACTIVE','提醒已关闭',409)
  return event==='click'?{ok:true,href:target.current.href}:{ok:true}
}
export async function dismissMaterialReminders(userId:string,nonce:unknown,ids:unknown,now=new Date()){
  if(!validNonce(nonce)||!validExposureIds(ids))throw new MaterialReminderError('INVALID_REMINDER_EVENT','提醒记录无效')
  await prisma.materialReminderExposure.updateMany({where:{userId,claimNonce:nonce,id:{in:ids},dismissedAt:null},data:{dismissedAt:now}})
  return {ok:true}
}
export async function attributeMaterialReminderOrder(userId:string,exposureId:unknown,orderId:unknown){
  if(!validId(exposureId)||!validId(orderId))throw new MaterialReminderError('INVALID_REMINDER_ATTRIBUTION','兑换来源无效')
  const exposure=await prisma.materialReminderExposure.findFirst({where:{id:exposureId,userId,clickedAt:{not:null}},
    select:{id:true,materialId:true,activityKey:true,clickedAt:true,exchangeEndAt:true}})
  const order=await prisma.materialRedemptionOrder.findFirst({where:{id:orderId,userId,status:{in:['SUCCESS','REDEEMED']}},
    select:{id:true,materialId:true,linkedActivityId:true,source:true,createdAt:true}})
  if(!exposure?.clickedAt||!order||order.materialId!==exposure.materialId||
    order.createdAt<exposure.clickedAt||order.createdAt>exposure.exchangeEndAt||
    order.createdAt.getTime()-exposure.clickedAt.getTime()>24*60*60_000||
    (exposure.activityKey==='DIRECT'?order.source!=='MANUAL'||order.linkedActivityId!==null:
      order.source!=='ACTIVITY_REGISTRATION_AUTO'||order.linkedActivityId!==exposure.activityKey))
      throw new MaterialReminderError('REMINDER_ATTRIBUTION_NOT_FOUND','兑换来源无效',404)
  await prisma.materialReminderAttribution.createMany({data:[{exposureId,orderId}],skipDuplicates:true})
  const saved=await prisma.materialReminderAttribution.findUnique({where:{orderId},select:{exposureId:true}})
  return {ok:true,attributed:saved?.exposureId===exposureId}
}

type AggregateRow={shownUsers:bigint|null;shownCount:bigint|null;clickedUsers:bigint|null;clickedCount:bigint|null;convertedUsers:bigint|null}
export async function materialReminderStats(materialId:string,activityKey:string,redemptionDate?:string){
  const dateFilter=redemptionDate?Prisma.sql` AND e.redemptionDate = ${redemptionDate}`:Prisma.empty
  const rows=await prisma.$queryRaw<AggregateRow[]>(Prisma.sql`
    SELECT COUNT(DISTINCT CASE WHEN e.shownAt IS NOT NULL THEN e.userId END) shownUsers,
      COALESCE(SUM(CASE WHEN e.shownAt IS NOT NULL THEN 1 ELSE 0 END),0) shownCount,
      COUNT(DISTINCT CASE WHEN e.clickedAt IS NOT NULL THEN e.userId END) clickedUsers,
      COALESCE(SUM(CASE WHEN e.clickedAt IS NOT NULL THEN 1 ELSE 0 END),0) clickedCount,
      COUNT(DISTINCT CASE WHEN o.status IN ('SUCCESS','REDEEMED') THEN e.userId END) convertedUsers
      FROM MaterialReminderExposure e
      LEFT JOIN MaterialReminderAttribution a ON a.exposureId=e.id
      LEFT JOIN MaterialRedemptionOrder o ON o.id=a.orderId AND o.userId=e.userId AND o.materialId=e.materialId
      WHERE e.materialId=${materialId} AND e.activityKey=${activityKey}${dateFilter}
  `)
  const row=rows[0],shownCount=Number(row?.shownCount??0),clickedCount=Number(row?.clickedCount??0)
  return {shownUsers:Number(row?.shownUsers??0),shownCount,clickedUsers:Number(row?.clickedUsers??0),clickedCount,
    clickThroughRate:shownCount?Math.round(clickedCount/shownCount*10000)/100:0,convertedUsers:Number(row?.convertedUsers??0)}
}
export async function getAdminMaterialReminder(materialId:string,now=new Date()){
  const material=await prisma.materialRedemption.findUnique({where:{id:materialId},select:reminderSelect})
  if(!material)throw new MaterialReminderError('MATERIAL_NOT_FOUND','物料不存在',404)
  const config=serializeMaterialReminderAdmin(material,material.reminder,now)
  const activityKey=material.linkedActivityId??'DIRECT'
  const date=config?.preview?.redemptionDate
  const [stats,currentDayStats]=await Promise.all([materialReminderStats(materialId,activityKey),
    date?materialReminderStats(materialId,activityKey,date):Promise.resolve(null)])
  return {config,stats,currentDayStats,runtimeEnabled:materialReminderRuntimeEnabled()}
}
export async function endAdminMaterialReminder(adminId:string,materialId:string,now=new Date()){
  await prisma.$transaction(async tx=>{
    const material=await tx.materialRedemption.findUnique({where:{id:materialId},select:reminderSelect})
    if(!material?.reminder)throw new MaterialReminderError('MATERIAL_NOT_FOUND','物料提醒不存在',404)
    const current=materialReminderWindow(material,material.reminder,now)
    if(!current)throw new MaterialReminderError('INVALID_REMINDER','当前活动无有效兑换日期',409)
    await tx.materialRedemptionReminder.update({where:{materialId},data:{stoppedForDate:current.redemptionDate}})
    await tx.adminActionLog.create({data:{adminId,targetUserId:adminId,action:'MATERIAL_REDEMPTION_REMINDER_END',
      detail:{materialId,redemptionDate:current.redemptionDate}}})
  })
  invalidateMaterialReminderCandidates()
  return getAdminMaterialReminder(materialId,now)
}
