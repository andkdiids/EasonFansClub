import { createHash, randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import type { DynamicImageModule } from './dynamic-image-upload-policy'
import type { DynamicImageLimits } from './dynamic-image-config'
export class DynamicQuotaError extends Error {
  constructor(public readonly code:string,public readonly status=429){super(code);this.name='DynamicQuotaError'}
}
export type DynamicGifFacts={width:number;height:number;frames:number;delaysCentiseconds:readonly number[];bytes:number}
export function checkDynamicGifLimits(f:DynamicGifFacts,l:DynamicImageLimits){
  if(f.bytes>l.maxBytes)throw new DynamicQuotaError('DYNAMIC_MAX_BYTES',413)
  if(f.width>l.maxWidth||f.height>l.maxHeight)throw new DynamicQuotaError('DYNAMIC_MAX_DIMENSIONS',413)
  if(f.frames>l.maxFrames)throw new DynamicQuotaError('DYNAMIC_MAX_FRAMES',413)
  if(f.delaysCentiseconds.reduce((sum,i)=>sum+i*10,0)>l.maxDurationMs)throw new DynamicQuotaError('DYNAMIC_MAX_DURATION',413)
  if(f.frames>1&&f.delaysCentiseconds.some(delay=>delay<=0||100/delay>l.maxFrameRate))throw new DynamicQuotaError('DYNAMIC_MAX_FRAME_RATE',413)
}
type Usage={day:string;dailyCount:number;dailyBytes:number;reservedStorageBytes:number;timestamps:number[];leases:{id:string;until:number}[]}
const USAGE_GROUP='dynamic-image-usage-v2'
// Charge reservations conservatively if COS writes are ambiguous; leases expire
// only for concurrency, not quota. Reconciliation/deletion is a later stage.
const LEASE_MS=30*60*1000
type Db=Pick<Prisma.TransactionClient,'siteSetting'>
const dayKey=(time:number)=>new Date(time+8*60*60*1000).toISOString().slice(0,10)
function emptyUsage(now:number):Usage{return {day:dayKey(now),dailyCount:0,dailyBytes:0,reservedStorageBytes:0,timestamps:[],leases:[]}}
function usageKey(actorId:string,module:DynamicImageModule){
  return 'media.dynamicImageUsageV2.'+createHash('sha256').update(actorId+'\0'+module).digest('hex')
}
const nonnegative=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
function parseUsage(value:string):Usage{
  const parsed=JSON.parse(value) as Usage
  if(!parsed||!/^(\d{4})-(\d{2})-(\d{2})$/.test(parsed.day)||!nonnegative(parsed.dailyCount)||!nonnegative(parsed.dailyBytes)||
    !nonnegative(parsed.reservedStorageBytes)||!Array.isArray(parsed.timestamps)||parsed.timestamps.length>60||!parsed.timestamps.every(nonnegative)||
    !Array.isArray(parsed.leases)||parsed.leases.length>20||parsed.leases.some(l=>!l||typeof l.id!=='string'||!nonnegative(l.until)))throw Error('Invalid dynamic upload usage state')
  return parsed
}
async function updateUsage<T>(db:Db,key:string,now:number,change:(state:Usage)=>T):Promise<T>{
  for(let tries=0;tries<10;tries++){
    const row=await db.siteSetting.findUnique({where:{key},select:{value:true,updatedAt:true}})
    const state=row?parseUsage(row.value):emptyUsage(now)
    if(state.day!==dayKey(now)){state.day=dayKey(now);state.dailyCount=0;state.dailyBytes=0}
    state.timestamps=state.timestamps.filter(t=>t>now-60000)
    state.leases=state.leases.filter(l=>l.until>now)
    const result=change(state)
    const value=JSON.stringify(state)
    const data={value,valueType:'JSON' as const,group:USAGE_GROUP,label:'动态图片上传预留额度'}
    if(row){
      const saved=await db.siteSetting.updateMany({where:{key,updatedAt:row.updatedAt},data:{...data,updatedAt:new Date(Math.max(now,row.updatedAt.getTime()+1))}})
      if(saved.count===1)return result
    }else{
      try{await db.siteSetting.create({data:{key,...data}});return result}
      catch(error){if(!error||typeof error!=='object'||!('code'in error)||error.code!=='P2002')throw error}
    }
  }
  throw new DynamicQuotaError('DYNAMIC_QUOTA_BUSY',503)
}
export type DynamicQuotaReservation={release:()=>Promise<void>}
export async function reserveDynamicQuota(actorId:string,module:DynamicImageModule,bytes:number,limits:DynamicImageLimits,database:Db=prisma,now=()=>Date.now()):Promise<DynamicQuotaReservation>{
  if(!actorId||!Number.isSafeInteger(bytes)||bytes<1||bytes>limits.maxBytes)throw new DynamicQuotaError('DYNAMIC_MAX_BYTES',413)
  const id=randomUUID(),key=usageKey(actorId,module),time=now()
  await updateUsage(database,key,time,state=>{
    if(state.dailyCount>=limits.dailyCount)throw new DynamicQuotaError('DYNAMIC_DAILY_COUNT')
    if(state.dailyBytes+bytes>limits.dailyBytes)throw new DynamicQuotaError('DYNAMIC_DAILY_BYTES')
    if(state.reservedStorageBytes+bytes>limits.storageBytes)throw new DynamicQuotaError('DYNAMIC_STORAGE_QUOTA')
    if(state.timestamps.length>=limits.perMinute)throw new DynamicQuotaError('DYNAMIC_FREQUENCY')
    if(state.leases.length>=limits.maxConcurrent)throw new DynamicQuotaError('DYNAMIC_CONCURRENCY')
    state.dailyCount++;state.dailyBytes+=bytes;state.reservedStorageBytes+=bytes
    state.timestamps.push(time);state.leases.push({id,until:time+LEASE_MS})
  })
  let done=false
  return {release:async()=>{
    if(done)return
    await updateUsage(database,key,now(),state=>{state.leases=state.leases.filter(l=>l.id!==id)})
    done=true
  }}
}
export const dynamicQuotaMessage=(code:string)=>({
  DYNAMIC_MAX_BYTES:'动态图片超过单文件容量限制',
  DYNAMIC_MAX_DIMENSIONS:'动态图片分辨率超过当前限制',
  DYNAMIC_MAX_FRAMES:'动画帧数超过当前限制',
  DYNAMIC_MAX_DURATION:'动画时长超过当前限制',
  DYNAMIC_MAX_FRAME_RATE:'动画帧率超过当前限制',
  DYNAMIC_DAILY_COUNT:'今日动态图片上传次数已用完',
  DYNAMIC_DAILY_BYTES:'今日动态图片上传容量已用完',
  DYNAMIC_STORAGE_QUOTA:'动态图片存储预留额度已用完',
  DYNAMIC_FREQUENCY:'动态图片上传频率过高',
  DYNAMIC_CONCURRENCY:'已有动态图片正在上传',
  DYNAMIC_QUOTA_BUSY:'上传额度暂时无法确认，请稍后重试',
} as Record<string,string>)[code]||'动态图片上传额度暂时无法确认'
