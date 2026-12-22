import { prisma } from '@/lib/prisma'
import { existingSiteCdPreview } from './badge-cd-existing-preview'
import { buildGuessSongObjectKey } from '@/lib/guess-song-storage'
export async function currentBadgeCdClip(badgeId:string) {
  const clip=await prisma.badgeCdClip.findUnique({where:{badgeId},include:{binding:{include:{song:{select:{
    id:true,albumId:true,previewUrl:true,previewDuration:true,sourceAudioDurationMs:true,sourceAudioRevision:true,MusicAlbum:{select:{status:true}}
  }}}}}})
  const source=clip?existingSiteCdPreview(clip.binding.song):null
  if(!clip||!source||clip.startMs+clip.durationMs>source.durationMs||!clip.binding.enabled||clip.expiresAt.getTime()<=Date.now()||
    clip.bindingUpdatedAt.getTime()!==clip.binding.updatedAt.getTime()||clip.songId!==clip.binding.songId||
    clip.sourceRevision!==clip.binding.song.sourceAudioRevision||clip.binding.song.MusicAlbum.status!=='PUBLISHED'||
    clip.startMs!==clip.binding.startMs||clip.durationMs<1||clip.durationMs>clip.binding.durationMs||clip.durationMs>60000||
    clip.startMs<clip.excerptStartMs||clip.startMs+clip.durationMs>clip.excerptEndMs||
    clip.assetKey!==buildGuessSongObjectKey('cd-preview/'+clip.revision+'.wav'))return null
  return clip
}
