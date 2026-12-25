import { hasAdminPermission } from './admin-permissions'
import { mkdtemp,stat,unlink,rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBadgeGifSourceDisk,BADGE_GIF_MAX_SOURCE_BYTES } from './badge-gif-source-disk'
import { decodedBadgeGif,readBadgeGifStructure } from './badge-gif-decoder'
import { writeVerifiedBadgeGifSource } from './badge-gif-worker'
import { activityGifPublicKey,activityGifSourceKey,claimActivityGifJob,finishActivityGifJob } from './activity-gif-jobs'
import { getCosUrl } from './tencent-cos'
import { uploadVerifiedSiteGif } from './site-media-storage'
import { getDynamicImageConfig } from './dynamic-image-config-server'
import { prisma } from './prisma'
const budget={sourceBytes:BADGE_GIF_MAX_SOURCE_BYTES,framePixels:4_194_304,maxFrames:500,timeoutMs:60_000}
class InvalidSource extends Error {}
/** Run only through the existing normal media-worker loop, serially with video;
 * its existing DB/COS permissions are used, never the restricted badge worker. */
export async function processOneActivityGifJob(ffmpeg:string,signal:AbortSignal,upload?:typeof uploadVerifiedSiteGif){
  if(process.env.ACTIVITY_GIF_ASYNC_ENABLED!=='1'||signal.aborted)return 'idle'
  const storage=createBadgeGifSourceDisk()
  if(!storage)return 'idle'
  const {config}=await getDynamicImageConfig()
  if(!config.policy.enabled)return 'idle'
  const job=await claimActivityGifJob()
  if(!job)return 'idle'
  const token=job.leaseToken!,purpose=job.purpose??'activity-cover'
  let dir:string|null=null
  try{
    const owner=await prisma.user.findUnique({where:{id:job.ownerId},select:{id:true,role:true,status:true,isDeleted:true}})
    if(!owner||owner.isDeleted||owner.status!=='ACTIVE'||!['ADMIN','SUPER_ADMIN'].includes(owner.role)||!(purpose==='today-admin'?await hasAdminPermission(owner,'today_manage'):['avatar','profile-background','post','feedback','today-image'].includes(purpose)?true:purpose==='avatar-frame'?await hasAdminPermission(owner,'avatar_frame_manage'):purpose==='angel-visual'?await hasAdminPermission(owner,'angel_gift_manage'):purpose==='site-image'||purpose==='hero-media'?await hasAdminPermission(owner,'site_config_manage')||await hasAdminPermission(owner,'home_manage'):await hasAdminPermission(owner,'activity_manage')||await hasAdminPermission(owner,'user_reward_manage')))throw new InvalidSource('OWNER_NO_LONGER_AUTHORIZED')
    dir=await mkdtemp(join(tmpdir(),'activity-gif-worker-'))
    const path=join(dir,'source.gif')
    if(!job.sha256)throw new InvalidSource('MISSING_SOURCE_DIGEST')
    const readSignal=AbortSignal.any([signal,AbortSignal.timeout(45000)])
    const body=await storage.openSource(activityGifSourceKey(job.id),job.bytes,readSignal)
    await writeVerifiedBadgeGifSource(body,path,job.bytes,job.sha256,readSignal)
    try{
      const structure=await readBadgeGifStructure(path,budget)
      if(structure.width*structure.height*structure.delays.length>200_000_000)throw new InvalidSource('PIXEL_BUDGET')
      if(purpose==='avatar-frame'&&structure.width!==structure.height)throw new InvalidSource('FRAME_NOT_SQUARE')
      let frames=0
      for await(const frame of decodedBadgeGif(path,ffmpeg,structure,budget.timeoutMs,signal).frames){if(!frame.rgba.length)throw new InvalidSource('EMPTY_FRAME');if(purpose==='avatar-frame'){let alpha=false;for(let i=3;i<frame.rgba.length;i+=4)if(frame.rgba[i]<255){alpha=true;break}if(!alpha)throw new InvalidSource('FRAME_NOT_TRANSPARENT')}frames++}
      if(frames!==structure.delays.length||frames<1)throw new InvalidSource('INCOMPLETE_ANIMATION')
    }catch(e){if(signal.aborted)throw e;throw new InvalidSource('GIF_STRUCTURE_OR_DECODE_INVALID')}
    signal.throwIfAborted()
    const sourceStat=await stat(path)
    if(!sourceStat.isFile()||sourceStat.size!==job.bytes)throw new InvalidSource('SOURCE_SIZE_MISMATCH')
    const url=await (upload??(purpose==='avatar-frame'?async params=>{await uploadVerifiedSiteGif(params);return getCosUrl(params.key)}:uploadVerifiedSiteGif))({key:activityGifPublicKey(job.id,job.ownerId,purpose),path,bytes:job.bytes,signal,contentType:'image/gif'})
    return await finishActivityGifJob(job.id,token,'ready',url)?'ready':'lease-lost'
  }catch(e){
    const outcome=e instanceof InvalidSource?'rejected':'retry'
    await finishActivityGifJob(job.id,token,outcome)
    return outcome
  }finally{if(dir){await unlink(join(dir,'source.gif')).catch(()=>{});await rmdir(dir).catch(()=>{})}}
}
