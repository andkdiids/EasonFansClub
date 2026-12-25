import { createBadgeGifPartStore } from './badge-gif-parts'
import { ACTIVITY_GIF_EXPIRATION_MS,expireActivityGifJob,getActivityGifJob } from './activity-gif-jobs'
export async function sweepExpiredActivityGifParts(parts=createBadgeGifPartStore(undefined,'activity-parts-'),now=Date.now()){
  if(!parts)return 0
  let cleaned=0
  for(const id of await parts.ids()){
    if(cleaned>=100)break
    const record=await getActivityGifJob(id)
    if(!record||record.job.leaseUntil>now||now-record.job.created<ACTIVITY_GIF_EXPIRATION_MS)continue
    const job=record.job
    if(job.state==='UPLOADING'&&!await expireActivityGifJob(id,now))continue
    if(job.state==='QUEUED'||job.state==='PROCESSING')continue
    if(await parts.clear(id,job.bytes))cleaned++
  }
  return cleaned
}
