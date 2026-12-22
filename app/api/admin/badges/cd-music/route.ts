import { prisma } from '@/lib/prisma'
import { existingSiteCdPreview } from '@/lib/badge-cd-existing-preview'
import { requireAdmin } from '@/lib/security'
export async function GET(request:Request){
 const guard=await requireAdmin('achievement_manage',request)
 if(!guard.user)return guard.response
 const now=Date.now()
 const rows=await prisma.badgeCdMusic.findMany({select:{badgeId:true,enabled:true,updatedAt:true,songId:true,startMs:true,durationMs:true,
   song:{select:{id:true,albumId:true,title:true,previewUrl:true,previewDuration:true,sourceAudioDurationMs:true,sourceAudioRevision:true,MusicAlbum:{select:{status:true}}}},
   clip:{select:{songId:true,sourceRevision:true,bindingUpdatedAt:true,startMs:true,durationMs:true,expiresAt:true}}}})
 const bindings=rows.map(row=>{
   const clip=row.clip
   const preview=existingSiteCdPreview(row.song)
   const ready=clip&&preview&&clip.startMs+clip.durationMs<=preview.durationMs&&clip.expiresAt.getTime()>now&&clip.songId===row.songId&&clip.sourceRevision===row.song.sourceAudioRevision&&
      clip.bindingUpdatedAt.getTime()===row.updatedAt.getTime()&&clip.startMs===row.startMs&&clip.durationMs<=row.durationMs&&row.song.MusicAlbum.status==='PUBLISHED'
   return {badgeId:row.badgeId,title:row.song.title,status:!row.enabled?'disabled':ready?'ready':'unavailable'}
 })
 return Response.json({bindings},{headers:{'Cache-Control':'no-store'}})
}
