import { createHash } from 'node:crypto'
import { ANYWHERE_DOOR_TARGET, buildInstagramStoragePrefix, getAnywhereDoorStorageMode } from '@/lib/anywhere-door/config'
import { archivedVideoPosterKeys, readBoundedArchivedVideo, deriveArchivedVideoPoster } from '@/lib/anywhere-door/archived-video-poster'
import { acquireInstagramSyncLease, releaseInstagramSyncLease, withInstagramLeaseTransaction } from '@/lib/instagram/sync-state'
import { withInstagramWorkerAdmission } from '@/lib/instagram/maintenance-protocol'
import { prisma } from '@/lib/prisma'
import { getCosUrl, getSignedCosObjectUrl, uploadToCos } from '@/lib/tencent-cos'

/** Explicit repair or the current homepage post, one missing preview at a time.
 * Public reads do not do this work. Preserve valid covers and the playback URL. */
export async function fillOneArchivedVideoPoster(requestedPostId?: string) {
  if (getAnywhereDoorStorageMode() !== 'production') return {kind:'storage-not-ready' as const}
  return withInstagramWorkerAdmission(prisma,ANYWHERE_DOOR_TARGET,async()=>{
    const lease=await acquireInstagramSyncLease({target:ANYWHERE_DOOR_TARGET})
    if(!lease.acquired) return {kind:'busy' as const}
    const generation=lease.generation
    if(generation===null) return {kind:'storage-not-ready' as const}
    try {
      const postId = requestedPostId || (await prisma.socialPost.findFirst({
        where: { status: 'READY', authorUsername: ANYWHERE_DOOR_TARGET },
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        select: { id: true },
      }))?.id
      if (!postId) return { kind: 'nothing-to-do' as const }
      const media=await prisma.socialPostMedia.findFirst({
        where:{postId,type:'VIDEO',thumbnailUrl:null,post:{status:'READY',authorUsername:ANYWHERE_DOOR_TARGET}},
        orderBy:[{sortOrder:'asc'},{id:'asc'}],
        select:{id:true,storageUrl:true},
      })
      if(!media) return {kind:'nothing-to-do' as const}
      const keys=archivedVideoPosterKeys(media.storageUrl,getCosUrl(''),buildInstagramStoragePrefix(ANYWHERE_DOOR_TARGET,'production'))
      if(!keys) return {kind:'unsupported-source' as const}
      const signed=getSignedCosObjectUrl(keys.videoKey,45)
      const response=await fetch(signed,{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)})
      const source=await readBoundedArchivedVideo(response)
      const poster=await deriveArchivedVideoPoster(source)
      const digest=createHash('sha256').update(poster).digest('hex').slice(0,16)
      const key=keys.posterKey.replace(/\.webp$/,'-'+digest+'.webp')
      const url=await uploadToCos({key,body:poster,contentType:'image/webp'})
      if(url!==getCosUrl(key)) throw new Error('POSTER_STORAGE_INVALID')
      const handoff=await withInstagramLeaseTransaction({target:ANYWHERE_DOOR_TARGET,token:lease.token,generation:generation},tx=>tx.socialPostMedia.updateMany({
        where:{id:media.id,postId,type:'VIDEO',storageUrl:media.storageUrl,thumbnailUrl:null,post:{status:'READY',authorUsername:ANYWHERE_DOOR_TARGET}},
        data:{thumbnailUrl:url},
      }))
      if(handoff.count!==1) return {kind:'stale' as const}
      return {kind:'done' as const,mediaId:media.id,thumbnailUrl:url}
    } finally {
      await releaseInstagramSyncLease(ANYWHERE_DOOR_TARGET,lease.token,generation).catch(()=>false)
    }
  })
}
