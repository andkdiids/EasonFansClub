import { prisma } from './prisma'
import { createBadgeGifPartStore } from './badge-gif-parts'
export const BADGE_GIF_UPLOAD_EXPIRATION_MS=24*60*60*1000
const leaseAvailable=(now:Date)=>({OR:[{leaseUntil:null},{leaseUntil:{lte:now}}]})
/** Only enumerate confirmed part directories belonging to a real expired queue job.
 * Raw GIFs, legacy media, completed derivatives, and unknown directories are never removed. */
export async function sweepExpiredBadgeGifParts(store=createBadgeGifPartStore(),now=new Date()){
  if(!store)return 0
  let cleaned=0
  for(const id of await store.ids()){
    if(cleaned>=100)break
    const job=await prisma.badgeGifAsset.findFirst({where:{id,createdAt:{lt:new Date(now.getTime()-BADGE_GIF_UPLOAD_EXPIRATION_MS)},...leaseAvailable(now)}})
    if(!job)continue
    if(job.state==='UPLOADING'){
      const closed=await prisma.badgeGifAsset.updateMany({where:{id,state:'UPLOADING',sourceSha256:null,...leaseAvailable(now)},data:{state:'FAILED',failureCode:'SOURCE_STORE_UNCONFIRMED'}})
      if(!closed.count)continue
    }
    // An expired queue job might have been completed before the cleanup acknowledgement.
    // Its immutable raw original is independent of this exact parts directory.
    if(await store.clear(id,job.sourceBytes))cleaned++
  }
  return cleaned
}
