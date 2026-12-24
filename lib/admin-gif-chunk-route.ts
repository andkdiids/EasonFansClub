import { sweepExpiredActivityGifParts } from '@/lib/activity-gif-maintenance'
import { signalWebPostVideoWork } from '@/lib/web-post-video-wake'
import { createHash } from 'node:crypto'
import { mkdtemp,unlink,rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextResponse } from 'next/server'
import { enforceApiRateLimit,requireAdmin,requireUser,requireRequestUser,rejectInvalidRequestOrigin } from '@/lib/security'
import { authorizeDynamicImageUpload,DynamicUploadBoundaryError } from '@/lib/dynamic-image-upload-boundary'
import { BADGE_GIF_MAX_SOURCE_BYTES,createBadgeGifSourceDisk } from '@/lib/badge-gif-source-disk'
import { BADGE_GIF_PART_BYTES,createBadgeGifPartStore } from '@/lib/badge-gif-parts'
import { BadgeGifUploadError } from '@/lib/badge-gif-source-upload'
import { prisma } from '@/lib/prisma'
import { invalidateCurrentUserCache } from '@/lib/auth'
import { issueAvatarFrameGifReceipt } from '@/lib/avatar-frame-gif-receipt'
import { getCosUrl } from '@/lib/tencent-cos'
import { applyReadyProfileGif,activityGifPublicKey,type AdminGifPurpose,type ActivityGifJob,activityGifSourceKey,finishActivityGifUpload,getActivityGifJob,initActivityGifJob,leaseActivityGifUpload,retryActivityGifJob } from '@/lib/activity-gif-jobs'
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:{'Cache-Control':'private, no-store'}})
const error=(code:string,status:number)=>json({code},status)
async function requireActivityAdmin(request:Request){
  const guard=await requireAdmin('activity_manage',request)
  return guard.user||guard.response?.status!==403?guard:requireAdmin('user_reward_manage',request)
}
export function makeAdminGifChunkHandler(purpose:AdminGifPurpose){
  const endpoint=({'avatar-frame':'/api/admin/avatar-frames/upload/chunks','activity-cover':'/api/uploads/activity-image/chunks','site-image':'/api/uploads/site-image/chunks','hero-media':'/api/uploads/hero-media/chunks','angel-visual':'/api/admin/angel-gift/visual-image/chunks',avatar:'/api/uploads/profile-image/avatar/chunks','profile-background':'/api/uploads/profile-image/background/chunks',post:'/api/uploads/post-gif/chunks',feedback:'/api/uploads/feedback-image/chunks','today-image':'/api/uploads/today-image/chunks','today-admin':'/api/uploads/today-image/admin/chunks'} as const)[purpose]
  const ready=(job:ActivityGifJob)=>{
    if(purpose!=='avatar-frame'||job.state!=='READY')return {url:job.url}
    const storageKey=activityGifPublicKey(job.id,job.ownerId,purpose)
    if(!job.url||job.url!==getCosUrl(storageKey))throw new BadgeGifUploadError(503,'DYNAMIC_RECEIPT_UNAVAILABLE')
    const motionReceipt=issueAvatarFrameGifReceipt({owner:job.ownerId,key:storageKey,url:job.url})
    if(!motionReceipt)throw new BadgeGifUploadError(503,'DYNAMIC_RECEIPT_UNAVAILABLE')
    return {url:job.url,storageKey,motionReceipt}
  }
  return async function handle(request:Request){
  if(process.env.ACTIVITY_GIF_ASYNC_ENABLED!=='1')return error('NOT_FOUND',404)
  const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
  let guard
  if(purpose==='avatar-frame')guard=await requireAdmin('avatar_frame_manage',request)
  else if(purpose==='avatar'||purpose==='profile-background')guard=await requireUser()
  else if(purpose==='post'||purpose==='feedback')guard=await requireRequestUser(request)
  else if(purpose==='today-image')guard=await requireUser()
  else if(purpose==='today-admin')guard=await requireAdmin('today_manage',request)
  else if(purpose==='angel-visual')guard=await requireAdmin('angel_gift_manage',request)
  else if(purpose==='site-image'||purpose==='hero-media'){guard=await requireAdmin('site_config_manage',request);if(!guard.user&&guard.response?.status===403)guard=await requireAdmin('home_manage',request)}
  else guard=await requireActivityAdmin(request)
  if(!guard.user)return guard.response
  if((['avatar','profile-background','post','feedback','today-image','today-admin'].includes(purpose))&&!['ADMIN','SUPER_ADMIN'].includes(guard.user.role))return error('DYNAMIC_UPLOAD_FORBIDDEN',403)
  const ownerId=guard.user.id
  try{
    const auth=await authorizeDynamicImageUpload(guard.user,purpose==='angel-visual'?'virtual-gift':purpose==='today-admin'?'today-image':purpose,{format:'gif',animated:true},purpose==='post'?'validated-post-composer':undefined)
    if(auth.decision.action==='deny')return error(auth.decision.code,403)
    const limited=await enforceApiRateLimit(request,ownerId,{endpoint,ip:{limit:720,windowSeconds:3600},user:{limit:360,windowSeconds:3600}},'图片上传过于频繁，请稍后再试')
    if(limited)return limited
    const parts=createBadgeGifPartStore(undefined,'activity-parts-'),source=createBadgeGifSourceDisk()
    if(!parts||!source)return error('ACTIVITY_GIF_STORAGE_UNAVAILABLE',503)
    const query=new URL(request.url).searchParams,id=query.get('id'),action=query.get('action')
    if(request.method==='GET'&&!query.size){if(await parts.freeBytes()<512*1024*1024)return error('ACTIVITY_GIF_STORAGE_BUDGET',503);return json({enabled:true,maxBytes:BADGE_GIF_MAX_SOURCE_BYTES,partBytes:BADGE_GIF_PART_BYTES})}
    if(!id||!uuid.test(id)||!action)return error('ACTIVITY_GIF_ACTION_INVALID',400)
    if(action==='init'&&request.method==='POST'&&query.size===3){
      const bytes=Number(query.get('bytes'))
      if(!Number.isSafeInteger(bytes)||bytes<14||bytes>BADGE_GIF_MAX_SOURCE_BYTES)return error('ACTIVITY_GIF_SOURCE_BUDGET',413)
      await sweepExpiredActivityGifParts(parts)
      if(await parts.freeBytes()<3*bytes+512*1024*1024)return error('ACTIVITY_GIF_STORAGE_BUDGET',503)
      let expected
      if(purpose==='avatar'||purpose==='profile-background'){
        const self=await prisma.user.findUnique({where:{id:ownerId},select:{avatarUrl:true,backgroundUrl:true,Profile:{select:{avatarUrl:true,backgroundUrl:true}}}})
        if(!self)return error('NOT_FOUND',404)
        expected={user:purpose==='avatar'?self.avatarUrl:self.backgroundUrl,profile:(purpose==='avatar'?self.Profile?.avatarUrl:self.Profile?.backgroundUrl)??null}
      }
      const job=await initActivityGifJob(id,ownerId,bytes,purpose,expected)
      if(job.state==='UPLOADING')await parts.ensure(id)
      return json({assetId:id,state:job.state,partBytes:BADGE_GIF_PART_BYTES,...ready(job)})
    }
    const current=await getActivityGifJob(id)
    if(!current||current.job.ownerId!==ownerId||(current.job.purpose??'activity-cover')!==purpose)return error('NOT_FOUND',404)
    const job=current.job
    if(action==='commit'&&request.method==='POST'&&query.size===2&&(purpose==='avatar'||purpose==='profile-background')){
      const url=await applyReadyProfileGif(id,ownerId,purpose)
      if(!url)return error('PROFILE_GIF_NOT_READY',409)
      invalidateCurrentUserCache(ownerId)
      return json({assetId:id,state:'READY',url,mimeType:'image/gif'})
    }
    if(action==='status'&&request.method==='GET'&&query.size===2)return json({assetId:id,state:job.state,partBytes:BADGE_GIF_PART_BYTES,...ready(job),failureCode:job.failureCode,parts:job.state==='UPLOADING'?await parts.status(id,job.bytes):[]})
    if(action==='retry'&&request.method==='POST'&&query.size===2){
      const retry=await retryActivityGifJob(id,ownerId)
      return retry?json({assetId:id,state:retry.state}):error('ACTIVITY_GIF_ACTION_UNAVAILABLE',409)
    }
    if(action==='complete'&&request.method==='POST'&&query.size===2&&job.state!=='UPLOADING'&&job.sha256)return json({assetId:id,state:job.state,...ready(job)},202)
    const lease=await leaseActivityGifUpload(id,ownerId),token=lease.leaseToken!
    try{
      if(action==='part'&&request.method==='PUT'&&query.size===4){
        const index=query.get('index'),sha=query.get('sha256')
        if(!index||!/^\d+$/.test(index)||!sha)return error('ACTIVITY_GIF_PART_INVALID',400)
        await parts.put(id,job.bytes,Number(index),sha,request)
        return json({assetId:id,index:Number(index)})
      }
      if(action==='cancel'&&request.method==='POST'&&query.size===2){
        const closed=await finishActivityGifUpload(id,token,'cancelled')
        if(closed)await parts.clear(id,job.bytes)
        return closed?json({assetId:id,state:'CANCELLED'}):error('ACTIVITY_GIF_ACTION_UNAVAILABLE',409)
      }
      if(action==='complete'&&request.method==='POST'&&query.size===2){
        const dir=await mkdtemp(join(tmpdir(),'activity-gif-parts-')),path=join(dir,'source.gif')
        try{
          const complete=await parts.assemble(id,job.bytes,path,request.signal),key=activityGifSourceKey(id)
          try{await source.storeSource(key,path,complete.bytes)}catch(err){
            const existing=await source.openSource(key,complete.bytes,request.signal),hash=createHash('sha256')
            for await(const chunk of existing)hash.update(chunk)
            if(hash.digest('hex')!==complete.sha256)throw err
          }
          const queued=await finishActivityGifUpload(id,token,'queued',complete.sha256)
          if(!queued)return error('ACTIVITY_GIF_QUEUE_UNCONFIRMED',503)
          await parts.clear(id,job.bytes)
          await signalWebPostVideoWork()
          return json({assetId:id,state:'QUEUED'},202)
        }finally{await unlink(path).catch(()=>{});await rmdir(dir).catch(()=>{})}
      }
      return error('ACTIVITY_GIF_ACTION_INVALID',400)
    }finally{await finishActivityGifUpload(id,token,'release').catch(()=>{})}
  }catch(e){
    if(e instanceof BadgeGifUploadError||e instanceof DynamicUploadBoundaryError)return error(e.code,e.status)
    return error('ACTIVITY_GIF_UPLOAD_UNCONFIRMED',503)
  }
}
}
