import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { prisma } from '@/lib/prisma'
import { requireRequestUser } from '@/lib/security'
import { buildGuessSongObjectKey,getGuessSongObjectMetadata,openGuessSongObjectStream } from '@/lib/guess-song-storage'
import { createAngelGiftCdDelivery,type Viewer,type Lookup,type Grant } from './angel-gift-cd-delivery'
import { getWebAccountRequestActor, webAccountCookieValues } from './web-account-ingress'
import { webAccountStore } from './web-account-runtime'
import { existingSiteCdPreview } from './badge-cd-existing-preview'
import { resolveCdDeliveryOrigin } from './angel-gift-cd-origin'
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
const clipKey=(revision:string)=>buildGuessSongObjectKey('cd-preview/'+revision+'.wav')

export async function resolveLiveCdGrant(viewer:Viewer,query:Lookup):Promise<Grant|null>{
      const now=new Date()
      const selected=query.by==='selection'?await prisma.pharmacyPrize.findFirst({
        where:{id:query.selection.prizeId,campaignId:query.selection.campaignId,type:'BADGE'},
        select:{badgeId:true}
      }):null
      if(query.by==='selection'&&!selected?.badgeId)return null
      const clip=await prisma.badgeCdClip.findUnique({
        where:query.by==='selection'?{badgeId:selected!.badgeId!}:{revision:query.target.revision},
        include:{binding:{include:{song:{select:{id:true,albumId:true,title:true,artist:true,previewUrl:true,previewDuration:true,sourceAudioDurationMs:true,sourceAudioRevision:true,MusicAlbum:{select:{status:true}}}}}}}
      })
      const source=clip?existingSiteCdPreview(clip.binding.song):null
      if(!clip||!source||clip.startMs+clip.durationMs>source.durationMs||clip.assetKey!==clipKey(clip.revision)||clip.expiresAt<=now||
        clip.bindingUpdatedAt.getTime()!==clip.binding.updatedAt.getTime()||!clip.binding.enabled||
        clip.songId!==clip.binding.songId||clip.sourceRevision!==clip.binding.song.sourceAudioRevision||
        clip.startMs!==clip.binding.startMs||clip.durationMs>clip.binding.durationMs||
        clip.binding.song.MusicAlbum.status!=='PUBLISHED'||
        (query.by==='clip'&&query.target.clipId!==clip.revision))return null
      const owned=Boolean(await prisma.userBadge.findFirst({where:{userId:viewer.id,badgeId:clip.badgeId,status:'ACTIVE',revokedAt:null,
        OR:[{expiresAt:null},{expiresAt:{gt:now}}]},select:{id:true}}))
      // Existing opened/paused/ended rights remain unchanged.
      const requested=query.by==='selection'?{id:query.selection.prizeId,campaignId:query.selection.campaignId}:{}
      let prize=await prisma.pharmacyPrize.findFirst({where:{
        type:'BADGE',badgeId:clip.badgeId,enabled:true,weight:{gt:0},
        Campaign:{OR:[
          {status:{in:['ACTIVE','PAUSED','ENDED']},OR:[{startsAt:null},{startsAt:{lte:now}}]},
          {status:'SCHEDULED',startsAt:{lte:now}},
        ]},
        Badge:{isActive:true,isEnabled:true,...(!owned?{visibility:'PUBLIC'}:{})},
        ...(!owned?{isHidden:false}:{}), ...requested,
      },select:{id:true,campaignId:true},orderBy:{id:'asc'}})
      if(!prize){
        // Only the already announced next round may expose future clips.
        // Neither ownership nor a guessed clip revision grants hidden art/audio.
        const upcoming=await prisma.pharmacyCampaign.findFirst({where:{
          status:{notIn:['DRAFT','ENDED']},startsAt:{gt:now},OR:[{endsAt:null},{endsAt:{gt:now}}],
        },orderBy:[{startsAt:'asc'},{createdAt:'asc'},{id:'asc'}],select:{id:true}})
        if(upcoming&&(query.by!=='selection'||query.selection.campaignId===upcoming.id)){
          prize=await prisma.pharmacyPrize.findFirst({where:{
            type:'BADGE',badgeId:clip.badgeId,enabled:true,weight:{gt:0},isHidden:false,
            Campaign:{id:upcoming.id,status:{notIn:['DRAFT','ENDED']},startsAt:{gt:now},OR:[{endsAt:null},{endsAt:{gt:now}}]},
            Badge:{isActive:true,isEnabled:true,visibility:'PUBLIC'}, ...requested,
          },select:{id:true,campaignId:true},orderBy:{id:'asc'}})
        }
      }
      if(!prize)return null
      const identity={clipId:clip.revision,revision:clip.revision,songId:clip.songId}
      return {
        viewerId:viewer.id,selection:{campaignId:prize.campaignId,prizeId:prize.id},
        policy:{viewerAllowed:true,visibility:'BROWSABLE',
          binding:{...identity,enabled:true,startMs:clip.binding.startMs,requestedMs:clip.binding.durationMs},
          song:{id:clip.binding.song.id,published:true,title:clip.binding.song.title,artist:clip.binding.song.artist},
          rights:{...identity,evidenceRef:clip.evidenceRef,approved:true,revoked:false,scope:'ANGEL_GIFT_CD_PREVIEW',
            viewerInScope:true,startsAtMs:clip.approvedAt.getTime(),expiresAtMs:clip.expiresAt.getTime(),excerptStartMs:clip.excerptStartMs,excerptEndMs:clip.excerptEndMs},
          clip:{...identity,storage:'PRIVATE_PRECLIPPED',verified:true,sourceStartMs:clip.startMs,playableDurationMs:clip.durationMs}},
        asset:{clipId:clip.revision,revision:clip.revision,assetId:clip.revision,assetVersion:hash(clip.assetEtag),size:clip.size,contentType:'audio/wav'},
      }
}

export function cdLiveDelivery(request:Request){
  const origin=resolveCdDeliveryOrigin(request,{production:process.env.NODE_ENV==='production',port:process.env.PORT??'3000'})
  return createAngelGiftCdDelivery({
    siteOrigin:origin?.siteOrigin??'',transportOrigin:origin?.transportOrigin,
    enabled:()=>Boolean(origin)&&process.env.ANGEL_GIFT_CD_MUSIC_ENABLED==='1',
    now:()=>Date.now(),
    async currentViewer(req){
      const result=await requireRequestUser(req)
      if(!result.user)return null
      const actor=getWebAccountRequestActor()
      if(actor){
        const handles=webAccountCookieValues(req.headers.get('cookie')??undefined)
        const current=handles.length===1?await webAccountStore.resolve(handles[0]):null
        if(!current||current.containerId!==actor.containerId||current.generation!==actor.generation||current.slotId!==actor.slotId||current.userId!==result.user.id)return null
        return {id:result.user.id,sessionScope:hash(actor.containerId+':'+actor.generation+':'+actor.slotId)}
      }
      return {id:result.user.id,sessionScope:hash((req.headers.get('cookie')||'')+'\n'+(req.headers.get('authorization')||''))}
    },
    lookup:resolveLiveCdGrant,
    async statPrivateClip(asset,signal){
      if(signal.aborted)return null
      const meta=await getGuessSongObjectMetadata(clipKey(asset.assetId))
      if(!meta?.etag||meta.contentLength===null||!meta.contentType)return null
      return {assetVersion:hash(meta.etag),size:meta.contentLength,contentType:meta.contentType}
    },
    async openPrivateClipSlice(asset,slice,signal){
      if(signal.aborted)throw new Error('cancelled')
      const stream=openGuessSongObjectStream(clipKey(asset.assetId),'bytes='+slice.start+'-'+slice.end) as Readable
      stream.on('error',()=>undefined)
      return Readable.toWeb(stream) as unknown as ReadableStream<Uint8Array>
    },
  })
}
