import { sweepExpiredBadgeGifParts } from '@/lib/badge-gif-parts-maintenance'
import { createHash,randomUUID } from 'node:crypto'
import { mkdtemp, unlink, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireAdmin,rejectInvalidRequestOrigin } from '@/lib/security'
import { authorizeDynamicImageUpload,DynamicUploadBoundaryError } from '@/lib/dynamic-image-upload-boundary'
import { badgeGifSourceKey,queueStoredBadgeGif } from '@/lib/badge-gif-jobs'
import { BADGE_GIF_MAX_SOURCE_BYTES,createBadgeGifSourceDisk } from '@/lib/badge-gif-source-disk'
import { BadgeGifUploadError } from '@/lib/badge-gif-source-upload'
import { BADGE_GIF_PART_BYTES,createBadgeGifPartStore } from '@/lib/badge-gif-parts'

export const runtime='nodejs'
export const dynamic='force-dynamic'
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/
const pattern=/^[a-zA-Z0-9_-]{1,191}$/
const expiration=24*60*60*1000
const GLOBAL_PENDING_BYTES=512*1024*1024
const leaseAvailable=(now:Date)=>({OR:[{leaseUntil:null},{leaseUntil:{lte:now}}]})
const noStore={'Cache-Control':'private, no-store'}
const json=(body:unknown,status=200)=>NextResponse.json(body,{status,headers:noStore})
const error=(code:string,status:number)=>json({code},status)
async function handle(request:Request){
  if(process.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED!=='1')return error('NOT_FOUND',404)
  const origin=rejectInvalidRequestOrigin(request)
  if(origin)return origin
  const guard=await requireAdmin('achievement_manage',request)
  if(!guard.user)return guard.response
  const uploaderId=guard.user.id
  try{
    const auth=await authorizeDynamicImageUpload(guard.user,'badge',{format:'gif',animated:true})
    if(auth.decision.action==='deny')return error(auth.decision.code,403)
    const search=new URL(request.url).searchParams
    const id=search.get('id'),badgeId=search.get('badgeId'),action=search.get('action')
    if(!id||!uuid.test(id)||!badgeId||!pattern.test(badgeId)||!action)return error('BADGE_GIF_ACTION_INVALID',400)
    const store=createBadgeGifPartStore(),source=createBadgeGifSourceDisk()
    if(!store||!source)return error('BADGE_GIF_STORAGE_UNAVAILABLE',503)
    const where={id,uploaderId,targetBadgeId:badgeId,sourceKey:badgeGifSourceKey(id)}
    if(action==='init'&&request.method==='POST'){
      const bytes=Number(search.get('bytes'))
      if([...search].length!==4||!Number.isSafeInteger(bytes)||bytes<14||bytes>BADGE_GIF_MAX_SOURCE_BYTES)return error('BADGE_GIF_SOURCE_BUDGET',413)
      if(!await prisma.badge.findUnique({where:{id:badgeId},select:{id:true}}))return error('NOT_FOUND',404)
      const prior=await prisma.badgeGifAsset.findFirst({where})
      if(prior)return prior.sourceBytes===bytes?json({assetId:id,state:prior.state,partBytes:BADGE_GIF_PART_BYTES}):error('BADGE_GIF_PART_CONFLICT',409)
      await sweepExpiredBadgeGifParts(store)
      if(await store.freeBytes()<3*bytes+512*1024*1024)return error('BADGE_GIF_STORAGE_BUDGET',503)
      await prisma.$transaction(async tx=>{
        if(await tx.badgeGifAsset.count({where:{uploaderId,state:'UPLOADING'}})>=2)throw new BadgeGifUploadError(409,'BADGE_GIF_UPLOAD_BUSY')
        const pending=await tx.badgeGifAsset.aggregate({where:{state:'UPLOADING'},_sum:{sourceBytes:true}})
        if((pending._sum.sourceBytes||0)+bytes>GLOBAL_PENDING_BYTES)throw new BadgeGifUploadError(503,'BADGE_GIF_STORAGE_BUDGET')
        await tx.badgeGifAsset.create({data:{id,uploaderId,targetBadgeId:badgeId,sourceBytes:bytes,sourceKey:badgeGifSourceKey(id)}})
      },{isolationLevel:'Serializable'})
      await store.ensure(id)
      return json({assetId:id,state:'UPLOADING',partBytes:BADGE_GIF_PART_BYTES},201)
    }
    const job=await prisma.badgeGifAsset.findFirst({where})
    if(!job)return error('NOT_FOUND',404)
    if(action==='status'&&request.method==='GET'&&[...search].length===3){
      return json({assetId:id,state:job.state,partBytes:BADGE_GIF_PART_BYTES,parts:job.state==='UPLOADING'?await store.status(id,job.sourceBytes):[]})
    }
    if(action==='complete'&&request.method==='POST'&&[...search].length===3&&job.state!=='UPLOADING'&&job.sourceSha256)return json({assetId:id,state:job.state},202)
    if(job.state!=='UPLOADING'||Date.now()-job.createdAt.getTime()>expiration)return error('BADGE_GIF_ACTION_UNAVAILABLE',409)
    const uploadLease=randomUUID(),now=new Date()
    const acquired=await prisma.badgeGifAsset.updateMany({where:{...where,state:'UPLOADING',...leaseAvailable(now)},data:{leaseToken:uploadLease,leaseUntil:new Date(now.getTime()+5*60*1000)}})
    if(!acquired.count)return error('BADGE_GIF_UPLOAD_BUSY',409)
    try{
    if(action==='part'&&request.method==='PUT'&&[...search].length===5){
      const index=Number(search.get('index')),sha=search.get('sha256')
      if(!sha||!/^\d+$/.test(search.get('index')||''))return error('BADGE_GIF_PART_INVALID',400)
      await store.put(id,job.sourceBytes,index,sha,request)
      return json({assetId:id,index})
    }
    if(action==='cancel'&&request.method==='POST'&&[...search].length===3){
      const changed=await prisma.badgeGifAsset.updateMany({where:{...where,state:'UPLOADING'},data:{state:'FAILED',failureCode:'SOURCE_STORE_UNCONFIRMED'}})
      if(changed.count)await store.clear(id,job.sourceBytes)
      return changed.count?json({assetId:id,state:'FAILED'}):error('BADGE_GIF_ACTION_UNAVAILABLE',409)
    }
    if(action==='complete'&&request.method==='POST'&&[...search].length===3){
      const dir=await mkdtemp(join(tmpdir(),'badge-gif-parts-')),path=join(dir,'source.gif')
      try{
        const assembled=await store.assemble(id,job.sourceBytes,path,request.signal)
        try{await source.storeSource(job.sourceKey,path,assembled.bytes)}catch(e){
          // A previous complete request may have stored the immutable file before its response was interrupted.
          const hash=createHash('sha256')
          const existing=await source.openSource(job.sourceKey,assembled.bytes,request.signal)
          for await(const chunk of existing)hash.update(chunk)
          if(hash.digest('hex')!==assembled.sha256)throw e
        }
        const queued=await queueStoredBadgeGif(id,uploaderId,assembled.bytes,assembled.sha256)
        if(!queued){
          const current=await prisma.badgeGifAsset.findFirst({where})
          if(!current||current.sourceSha256!==assembled.sha256)return error('BADGE_GIF_QUEUE_UNCONFIRMED',503)
        }
        await store.clear(id,job.sourceBytes)
        return json({assetId:id,state:'QUEUED'},202)
      }finally{await unlink(path).catch(()=>{});await rmdir(dir).catch(()=>{})}
    }
    return error('BADGE_GIF_ACTION_INVALID',400)
    }finally{await prisma.badgeGifAsset.updateMany({where:{...where,leaseToken:uploadLease},data:{leaseToken:null,leaseUntil:null}}).catch(()=>{})}
  }catch(e){
    if(e instanceof BadgeGifUploadError||e instanceof DynamicUploadBoundaryError)return error(e.code,e.status)
    if(request.signal.aborted)return error('BADGE_GIF_UPLOAD_ABORTED',408)
    return error('BADGE_GIF_UPLOAD_UNCONFIRMED',503)
  }
}
export const GET=handle
export const POST=handle
export const PUT=handle
