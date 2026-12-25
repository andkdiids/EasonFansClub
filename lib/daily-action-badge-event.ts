import {randomUUID} from 'node:crypto'
import type {Prisma, PrismaClient} from '@prisma/client'
import {triggerBadgeEvaluation} from '@/lib/badge-rule-engine'
import {syncCheckInDerivedProjection} from '@/lib/checkin-derived-projection'
import {isDeploymentDbMaintenanceHeld} from '@/lib/deployment-db-maintenance-hold'
import {prisma} from '@/lib/prisma'

const LEASE_MS=300_000
const HEARTBEAT_MS=30_000
const SWEEP_INTERVAL_MS=3_000
const BATCH_SIZE=6
type Evaluate=typeof triggerBadgeEvaluation

function claimable(now:Date):Prisma.DailyActionBadgeEventWhereInput{
  return {
    // A rollback to this worker must never claim or cancel future kinds.
    kind:{in:['CHECKIN','PRESCRIPTION','CHECKIN_DERIVED']},
    availableAt:{lte:now},
    OR:[
      {status:'PENDING'},
      {status:'PROCESSING',lockedAt:{lt:new Date(now.getTime()-LEASE_MS)}},
      {status:'PROCESSING',lockedAt:null},
    ],
  }
}

export async function processDailyActionBadgeEvent(id:string,db:PrismaClient=prisma,evaluate:Evaluate=triggerBadgeEvaluation,now=new Date()){
  const token=randomUUID()
  const claimed=await db.dailyActionBadgeEvent.updateMany({where:{id,...claimable(now)},data:{
    status:'PROCESSING',lockedAt:now,lockToken:token,attempts:{increment:1},
  }})
  if(claimed.count!==1)return 'SKIPPED' as const
  const row=await db.dailyActionBadgeEvent.findUnique({where:{id}})
  if(!row||row.lockToken!==token)return 'SKIPPED' as const
  const owned={id,status:'PROCESSING',lockToken:token}
  let stopped=false,lost=false
  let timer:ReturnType<typeof setTimeout>|undefined
  const renew=async()=>{
    try{
      const result=await db.dailyActionBadgeEvent.updateMany({where:owned,data:{lockedAt:new Date()}})
      if(result.count!==1)lost=true
    }catch{lost=true}
    finally{
      if(!stopped&&!lost){timer=setTimeout(()=>void renew(),HEARTBEAT_MS);timer.unref?.()}
    }
  }
  timer=setTimeout(()=>void renew(),HEARTBEAT_MS);timer.unref?.()
  const finish=async(status:'COMPLETE'|'CANCELLED',code:string|null)=>{
    const result=await db.dailyActionBadgeEvent.updateMany({where:owned,data:{
      status,completedAt:new Date(),lastErrorCode:code,lockedAt:null,lockToken:null,
    }})
    return result.count===1?status:'SKIPPED'
  }
  try{
    // The queue stores no user-supplied identity. Re-read the exact durable
    // fact before granting, and never reinterpret a makeup or another user.
    if(row.kind==='CHECKIN'){
      const source=await db.checkIn.findFirst({where:{id:row.sourceId,userId:row.userId,checkinDateKey:row.dateKey,type:'NORMAL',isMakeUp:false},select:{id:true}})
      if(!source)return await finish('CANCELLED','SOURCE_MISSING_OR_INVALID')
      if(lost)return 'SKIPPED' as const
      if(!await evaluate(row.userId,'CHECKIN_CREATED','normal:'+source.id,'LIVE_CHECKIN'))throw Error('BADGE_EVALUATION_FAILED')
    }else if(row.kind==='CHECKIN_DERIVED'){
      if(lost)return 'SKIPPED' as const
      if(!await syncCheckInDerivedProjection(row,db))return await finish('CANCELLED','SOURCE_MISSING_OR_INVALID')
    }else if(row.kind==='PRESCRIPTION'){
      const source=await db.entertainmentDailyDraw.findFirst({where:{id:row.sourceId,userId:row.userId,dateKey:row.dateKey},select:{id:true}})
      if(!source)return await finish('CANCELLED','SOURCE_MISSING_OR_INVALID')
      if(lost)return 'SKIPPED' as const
      if(!await evaluate(row.userId,'DAILY_PRESCRIPTION_CLAIMED',source.id))throw Error('BADGE_EVALUATION_FAILED')
    }else return await finish('CANCELLED','SOURCE_KIND_INVALID')
    if(lost)return 'SKIPPED' as const
    return await finish('COMPLETE',null)
  }catch{
    // Existing badge grants and reward ledger keys are idempotent. A partial
    // evaluation is retried, never silently marked complete. Lease CAS fences
    // the stale processor's event status if another process reclaims it.
    if(lost)return 'SKIPPED' as const
    const backoff=Math.min(300_000,2000*2**Math.min(8,row.attempts-1))
    const result=await db.dailyActionBadgeEvent.updateMany({where:owned,data:{
      status:'PENDING',availableAt:new Date(Date.now()+backoff),lockedAt:null,lockToken:null,lastErrorCode:'EVALUATION_RETRY',
    }})
    return result.count===1?'RETRY':'SKIPPED'
  }finally{
    stopped=true
    if(timer)clearTimeout(timer)
  }
}

const key=Symbol.for('ecfc.daily-action-badge-sweep-v1')
const state=globalThis as typeof globalThis&{[key]?:{running:boolean}}
const shared=state[key]??={running:false}

export async function runDailyActionBadgeSweep(db:PrismaClient=prisma,isHeld=isDeploymentDbMaintenanceHeld){
  if(shared.running||isHeld())return {scanned:0,complete:0,retry:0}
  shared.running=true
  try{
    const now=new Date()
    const rows=await db.dailyActionBadgeEvent.findMany({where:claimable(now),select:{id:true},orderBy:[{availableAt:'asc'},{id:'asc'}],take:BATCH_SIZE})
    let complete=0,retry=0
    for(const row of rows){
      if(isHeld())break
      const result=await processDailyActionBadgeEvent(row.id,db)
      if(result==='COMPLETE')complete++
      if(result==='RETRY')retry++
    }
    return {scanned:rows.length,complete,retry}
  }finally{shared.running=false}
}
export function kickDailyActionBadgeSweep(){
  void runDailyActionBadgeSweep().catch(()=>console.error('[daily-action-badge.sweep] failed; durable retry retained'))
}
export function startDailyActionBadgeWorker(){
  const timer=setInterval(kickDailyActionBadgeSweep,SWEEP_INTERVAL_MS)
  timer.unref?.()
  kickDailyActionBadgeSweep()
  return ()=>clearInterval(timer)
}
