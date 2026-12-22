import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { requireAdmin } from '@/lib/security'
import { parseCdRightsApproval } from '@/lib/badge-cd-authorization'
import { createApprovedCdClip } from '@/lib/badge-cd-clip'
import { buildGuessSongObjectKey, downloadGuessSongObject, getGuessSongObjectMetadata, uploadGuessSongObject, deleteGuessSongObject } from '@/lib/guess-song-storage'

type Context={params:Promise<{badgeId:string}>}
const response=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}})
async function authorize(req:Request){
  const a=await requireAdmin('achievement_manage',req)
  if(!a.user)return a
  return requireAdmin('music_manage',req)
}
export async function POST(req:Request,{params}:Context){
  const guard=await authorize(req)
  if(!guard.user)return guard.response
  const {badgeId}=await params
  const binding=await prisma.badgeCdMusic.findUnique({where:{badgeId},include:{song:{select:{
    id:true,sourceAudioPath:true,sourceAudioRevision:true,sourceAudioDurationMs:true,MusicAlbum:{select:{status:true}}
  }}}})
  if(!binding||!binding.enabled)return response({message:'请先保存并启用单曲配置'},400)
  const song=binding.song
  if(song.MusicAlbum.status!=='PUBLISHED'||!song.sourceAudioPath||!song.sourceAudioRevision||!song.sourceAudioDurationMs)
    return response({message:'该歌曲暂无已发布的可裁切音源'},409)
  const range={startMs:binding.startMs,durationMs:binding.durationMs}
  const approval=parseCdRightsApproval(await req.json().catch(()=>null),range)
  if(!approval||approval.endMs>song.sourceAudioDurationMs)return response({message:'请确认CD试听授权凭证、允许的时间范围及有效期'},400)
  const revision=randomUUID()
  const key=buildGuessSongObjectKey('cd-preview/'+revision+'.wav')
  let uploaded=false
  try{
    // Existing private audio source; the original is never returned.
    const source=await downloadGuessSongObject(song.sourceAudioPath)
    const clip=await createApprovedCdClip(source,range,approval)
    await uploadGuessSongObject({key,body:clip.bytes,contentType:clip.contentType})
    uploaded=true
    const meta=await getGuessSongObjectMetadata(key)
    if(!meta||meta.contentLength!==clip.bytes.length||meta.contentType!=='audio/wav'||!meta.etag)throw Error('Clip verification failed')
    const result=await prisma.$transaction(async tx=>{
      const current=await tx.badgeCdMusic.findUnique({where:{badgeId},include:{song:{select:{sourceAudioRevision:true,sourceAudioPath:true}}}})
      if(!current||!current.enabled||current.songId!==binding.songId||current.updatedAt.getTime()!==binding.updatedAt.getTime()
        ||current.song.sourceAudioRevision!==song.sourceAudioRevision||current.song.sourceAudioPath!==song.sourceAudioPath
        ||Date.now()>=approval.expiresAtMs) return null
      const updatedAt=new Date(Math.max(Date.now(),binding.updatedAt.getTime()+1))
      const fenced=await tx.badgeCdMusic.updateMany({where:{badgeId,updatedAt:binding.updatedAt},data:{updatedAt}})
      if(fenced.count!==1)return null
      const data={
        revision,songId:song.id,sourceRevision:song.sourceAudioRevision!,bindingUpdatedAt:updatedAt,
        assetKey:key,assetEtag:meta.etag!,size:clip.bytes.length,startMs:range.startMs,durationMs:clip.durationMs,
        excerptStartMs:approval.startMs,excerptEndMs:approval.endMs,expiresAt:new Date(approval.expiresAtMs),
        evidenceRef:approval.evidenceRef,approvedById:guard.user!.id,approvedAt:new Date(),
      }
      await tx.badgeCdClip.upsert({where:{badgeId},create:{badgeId,...data},update:data})
      return {revision,durationMs:clip.durationMs}
    })
    if(!result){
      await deleteGuessSongObject(key).catch(()=>undefined)
      return response({message:'歌曲配置已更新，请重新确认'},409)
    }
    uploaded=false
    // Superseded clip objects are retained for safe audit/retention cleanup; only
    // the current revision can be issued by the delivery route.
    return response({ready:true,revision:result.revision,durationMs:result.durationMs})
  }catch{
    if(uploaded)await deleteGuessSongObject(key).catch(()=>undefined)
    return response({message:'生成或校验试听片段失败，请稍后重试'},503)
  }
}
export async function DELETE(req:Request,{params}:Context){
  const guard=await authorize(req)
  if(!guard.user)return guard.response
  const {badgeId}=await params
  // Revoking access is immediate; preserve the prior object and evidence.
  await prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT badgeId FROM BadgeCdMusic WHERE badgeId = ${badgeId} FOR UPDATE`
    const current=await tx.badgeCdMusic.findUnique({where:{badgeId},select:{updatedAt:true}})
    if(!current)return
    await tx.badgeCdMusic.update({where:{badgeId},data:{updatedAt:new Date(Math.max(Date.now(),current.updatedAt.getTime()+1))}})
    await tx.badgeCdClip.updateMany({where:{badgeId},data:{expiresAt:new Date(0)}})
  })
  return response({ready:false})
}
