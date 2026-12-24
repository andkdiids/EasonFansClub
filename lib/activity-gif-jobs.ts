import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from './prisma'
import { BADGE_GIF_MAX_SOURCE_BYTES } from './badge-gif-source-disk'
import { BadgeGifUploadError } from './badge-gif-source-upload'
const group='activity-gif-original-v1'
const prefix='media.activityGifJob.'
export const ACTIVITY_GIF_EXPIRATION_MS=24*60*60*1000
const maxPending=512*1024*1024
const leaseMs=5*60*1000
const idPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const digestPattern=/^[a-f0-9]{64}$/
const states=['UPLOADING','QUEUED','PROCESSING','READY','FAILED','REJECTED','CANCELLED'] as const
export type AdminGifPurpose='activity-cover'|'avatar-frame'|'site-image'|'hero-media'|'angel-visual'
export type ActivityGifJob={purpose?:AdminGifPurpose;id:string;ownerId:string;bytes:number;state:typeof states[number];created:number;sha256:string|null;leaseToken:string|null;leaseUntil:number;attempts:number;failureCode:string|null;url:string|null}
type Db=Pick<Prisma.TransactionClient,'siteSetting'>
type RecordWithJob={job:ActivityGifJob;updatedAt:Date}
export const activityGifSourceKey=(id:string)=>'activity-gif/raw/'+id+'/original.gif'
export const activityGifPublicKey=(id:string,ownerId?:string,purpose:AdminGifPurpose='activity-cover')=>purpose==='avatar-frame'?'avatar-frames/'+ownerId+'/'+id+'/motion-original.gif':purpose==='site-image'?'site/'+id+'/motion-original.gif':purpose==='hero-media'?'page-visuals/admin-gif/original/'+id+'.gif':purpose==='angel-visual'?'angel-gift/'+id+'/motion-original.gif':'activities/'+id+'/motion-original.gif'
const error=(code:string,status=409)=>new BadgeGifUploadError(status,code)
const key=(id:string)=>prefix+id
const active=['UPLOADING','QUEUED','PROCESSING']
function parse(value:string,id:string):ActivityGifJob{
  const job=JSON.parse(value) as ActivityGifJob
  if(!job||job.purpose!==undefined&&!['activity-cover','avatar-frame','site-image','hero-media','angel-visual'].includes(job.purpose)||job.id!==id||!idPattern.test(id)||typeof job.ownerId!=='string'||!job.ownerId||job.ownerId.length>191||!Number.isSafeInteger(job.bytes)||job.bytes<14||job.bytes>BADGE_GIF_MAX_SOURCE_BYTES||!states.includes(job.state)||!Number.isSafeInteger(job.created)||!Number.isSafeInteger(job.leaseUntil)||!Number.isSafeInteger(job.attempts)||job.attempts<0||job.attempts>3||job.sha256!==null&&!digestPattern.test(job.sha256)||job.leaseToken!==null&&!idPattern.test(job.leaseToken)||job.url!==null&&typeof job.url!=='string')throw error('ACTIVITY_GIF_JOB_INVALID',503)
  return job
}
export async function getActivityGifJob(id:string,db:Db=prisma):Promise<RecordWithJob|null>{
  if(!idPattern.test(id))return null
  const row=await db.siteSetting.findUnique({where:{key:key(id)},select:{value:true,updatedAt:true,group:true}})
  return row?.group===group?{job:parse(row.value,id),updatedAt:row.updatedAt}:null
}
async function save(current:RecordWithJob,job:ActivityGifJob,db:Db=prisma){
  const result=await db.siteSetting.updateMany({where:{key:key(job.id),group,updatedAt:current.updatedAt},data:{value:JSON.stringify(job),updatedAt:new Date(Math.max(Date.now(),current.updatedAt.getTime()+1))}})
  return result.count===1?job:null
}
const stateFilter=(values:string[])=>values.map(state=>({value:{contains:'"state":"'+state+'"'}}))
export async function initActivityGifJob(id:string,ownerId:string,bytes:number,purpose:AdminGifPurpose='activity-cover'){
  if(!idPattern.test(id)||!ownerId||ownerId.length>191||!Number.isSafeInteger(bytes)||bytes<14||bytes>BADGE_GIF_MAX_SOURCE_BYTES)throw error('ACTIVITY_GIF_SOURCE_BUDGET',413)
  return prisma.$transaction(async tx=>{
    const prior=await getActivityGifJob(id,tx)
    if(prior){if(prior.job.ownerId!==ownerId||prior.job.bytes!==bytes||(prior.job.purpose??'activity-cover')!==purpose)throw error('NOT_FOUND',404);return prior.job}
    const rows=await tx.siteSetting.findMany({where:{group,OR:stateFilter(active)},select:{key:true,value:true},take:101})
    if(rows.length>=100)throw error('ACTIVITY_GIF_UPLOAD_BUSY',503)
    const pending=rows.map(row=>parse(row.value,row.key.slice(prefix.length)))
    if(pending.filter(job=>job.ownerId===ownerId).length>=2||pending.reduce((sum,job)=>sum+job.bytes,0)+bytes>maxPending)throw error('ACTIVITY_GIF_UPLOAD_BUSY',503)
    const job:ActivityGifJob={id,ownerId,bytes,purpose,state:'UPLOADING',created:Date.now(),sha256:null,leaseToken:null,leaseUntil:0,attempts:0,failureCode:null,url:null}
    await tx.siteSetting.create({data:{key:key(id),group,label:'活动原图GIF任务',valueType:'JSON',value:JSON.stringify(job)}})
    return job
  },{isolationLevel:'Serializable'})
}
export async function leaseActivityGifUpload(id:string,ownerId:string,now=Date.now()){
  const current=await getActivityGifJob(id)
  if(!current||current.job.ownerId!==ownerId)throw error('NOT_FOUND',404)
  if(current.job.state!=='UPLOADING'||now-current.job.created>=ACTIVITY_GIF_EXPIRATION_MS||current.job.leaseUntil>now)throw error('ACTIVITY_GIF_UPLOAD_BUSY')
  const token=randomUUID(),job=await save(current,{...current.job,leaseToken:token,leaseUntil:now+leaseMs})
  if(!job)throw error('ACTIVITY_GIF_UPLOAD_BUSY')
  return job
}
export async function finishActivityGifUpload(id:string,token:string,action:'queued'|'cancelled'|'release',sha256?:string){
  const current=await getActivityGifJob(id)
  if(!current||current.job.state!=='UPLOADING'||current.job.leaseToken!==token)return null
  if(action==='queued'&&(!sha256||!digestPattern.test(sha256)))throw error('ACTIVITY_GIF_JOB_INVALID',503)
  return save(current,{...current.job,leaseToken:null,leaseUntil:0,
    ...(action==='queued'?{state:'QUEUED',sha256:sha256!}:action==='cancelled'?{state:'CANCELLED'}:{})})
}
export async function claimActivityGifJob(now=Date.now()){
  return prisma.$transaction(async tx=>{
  const rows=await tx.siteSetting.findMany({where:{group,OR:stateFilter(['QUEUED','PROCESSING'])},orderBy:[{updatedAt:'asc'},{key:'asc'}],select:{key:true,value:true,updatedAt:true},take:100})
  if(rows.some(row=>{const job=parse(row.value,row.key.slice(prefix.length));return job.state==='PROCESSING'&&job.leaseUntil>now}))return null
  for(const row of rows){
    const current={job:parse(row.value,row.key.slice(prefix.length)),updatedAt:row.updatedAt}
    if(!current.job.sha256||current.job.leaseUntil>now)continue
    if(current.job.attempts>=3){await save(current,{...current.job,state:'FAILED',leaseToken:null,leaseUntil:0,failureCode:'ACTIVITY_GIF_ATTEMPTS_EXHAUSTED'},tx);continue}
    const next=await save(current,{...current.job,state:'PROCESSING',leaseToken:randomUUID(),leaseUntil:now+leaseMs,attempts:current.job.attempts+1},tx)
    if(next)return next
  }
  return null
  },{isolationLevel:'Serializable'})
}
export async function finishActivityGifJob(id:string,token:string,outcome:'ready'|'rejected'|'retry',url?:string){
  const current=await getActivityGifJob(id)
  if(!current||current.job.state!=='PROCESSING'||current.job.leaseToken!==token)return null
  if(outcome==='ready'&&!url)throw error('ACTIVITY_GIF_JOB_INVALID',503)
  return save(current,{...current.job,leaseToken:null,leaseUntil:0,
    state:outcome==='ready'?'READY':outcome==='rejected'?'REJECTED':current.job.attempts<3?'QUEUED':'FAILED',
    failureCode:outcome==='ready'?null:outcome==='rejected'?'ACTIVITY_GIF_INVALID_SOURCE':'ACTIVITY_GIF_RETRY',url:outcome==='ready'?url!:null})
}
export async function retryActivityGifJob(id:string,ownerId:string){
  const current=await getActivityGifJob(id)
  if(!current||current.job.ownerId!==ownerId||current.job.state!=='FAILED'||!current.job.sha256)return null
  return save(current,{...current.job,state:'QUEUED',attempts:0,leaseToken:null,leaseUntil:0,failureCode:null})
}
export async function expireActivityGifJob(id:string,now=Date.now()){
  const current=await getActivityGifJob(id)
  if(!current||current.job.state!=='UPLOADING'||current.job.leaseUntil>now||now-current.job.created<ACTIVITY_GIF_EXPIRATION_MS)return null
  return save(current,{...current.job,state:'CANCELLED',leaseToken:null,leaseUntil:0,failureCode:'ACTIVITY_GIF_EXPIRED'})
}
