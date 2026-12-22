import { requireAdmin } from '@/lib/security'
import { currentBadgeCdClip } from '@/lib/badge-cd-clip-record'
import { getGuessSongObjectMetadata } from '@/lib/guess-song-storage'
import { streamProtectedGuessSongAudio } from '@/lib/protected-audio'
export const runtime='nodejs'
export const dynamic='force-dynamic'
const deny=()=>new Response(null,{status:404,headers:{'Cache-Control':'no-store'}})
async function handle(req:Request,{params}:{params:Promise<{badgeId:string}>}){
  const first=await requireAdmin('achievement_manage',req)
  if(!first.user)return first.response
  const second=await requireAdmin('music_manage',req)
  if(!second.user)return second.response
  const {badgeId}=await params
  const revision=new URL(req.url).searchParams.get('revision')
  const clip=await currentBadgeCdClip(badgeId)
  if(!clip||clip.revision!==revision)return deny()
  const meta=await getGuessSongObjectMetadata(clip.assetKey).catch(()=>null)
  if(!meta||meta.etag!==clip.assetEtag||meta.contentLength!==clip.size||meta.contentType!=='audio/wav')return deny()
  const confirmed=await currentBadgeCdClip(badgeId)
  if(confirmed?.revision!==revision)return deny()
  const response=await streamProtectedGuessSongAudio(req,clip.assetKey)
  const last=await currentBadgeCdClip(badgeId)
  if(last?.revision!==revision){await response.body?.cancel().catch(()=>undefined);return deny()}
  return response
}
export const GET=handle
export const HEAD=handle
