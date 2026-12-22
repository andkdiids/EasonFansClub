import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { buildPublicMediaUrl } from '../lib/media-url'
import { buildGuessSongObjectKey } from '../lib/guess-song-storage'
import { resolveLiveCdGrant } from '../lib/angel-gift-cd-live-delivery'

test('Isolated MySQL CD binding: versioned source, hidden eligibility and revocation',{skip:process.env.CD_BINDING_MYSQL_QA!=='1'},async()=>{
 const url=new URL(process.env.DATABASE_URL||'')
 assert.equal(url.hostname,'127.0.0.1')
 assert.equal(url.pathname,'/ecfc_cd_binding_qa')
 assert.equal(await prisma.user.count(),0)
 const seed=async()=>{
   const s='cd-qa-'+randomUUID()
   return prisma.user.create({data:{username:s,usernameNormalized:s,nickname:s,email:s+'@example.invalid',passwordHash:'fixture'}})
 }
 try{
  const owner=await seed(),other=await seed()
  const badge=await prisma.badge.create({data:{name:'Synthetic Badge',slug:'synthetic-badge',code:'CD_QA'}})
  const album=await prisma.musicAlbum.create({data:{name:'Synthetic Album',artist:'Fixture',releaseYear:2026,status:'PUBLISHED'}})
  const song=await prisma.musicSong.create({data:{title:'Synthetic Song',artist:'Fixture',albumId:album.id,trackNumber:1,releaseYear:2026,sourceAudioRevision:'source-r1',sourceAudioDurationMs:120000,previewDuration:60}})
  await prisma.musicSong.update({where:{id:song.id},data:{previewUrl:buildPublicMediaUrl("music-preview/"+album.id+"/"+song.id+"/source-r1.mp3")+"?v=source-r1"}})
  const campaign=await prisma.pharmacyCampaign.create({data:{title:'CD fixture',status:'ACTIVE',drawCost:7}})
  const prize=await prisma.pharmacyPrize.create({data:{campaignId:campaign.id,type:'BADGE',badgeId:badge.id,enabled:true,weight:10}})
  const binding=await prisma.badgeCdMusic.create({data:{badgeId:badge.id,songId:song.id,startMs:10000,durationMs:20000,enabled:true}})
  const revision=randomUUID()
  await prisma.badgeCdClip.create({data:{badgeId:badge.id,revision,songId:song.id,sourceRevision:'source-r1',bindingUpdatedAt:binding.updatedAt,
    assetKey:buildGuessSongObjectKey('cd-preview/'+revision+'.wav'),assetEtag:'fixture-etag',size:176444,startMs:10000,durationMs:1000,
    excerptStartMs:0,excerptEndMs:60000,expiresAt:new Date(Date.now()+60000),evidenceRef:'synthetic fixture',approvedById:owner.id,approvedAt:new Date()}})
  const select={by:'selection' as const,selection:{campaignId:campaign.id,prizeId:prize.id}}
  const viewer=(id:string)=>({id,sessionScope:'fixture'})
  assert.ok(await resolveLiveCdGrant(viewer(other.id),select),'public unowned CD may be previewed')
  await prisma.pharmacyPrize.update({where:{id:prize.id},data:{isHidden:true}})
  assert.equal(await resolveLiveCdGrant(viewer(other.id),select),null)
  await prisma.userBadge.create({data:{userId:owner.id,badgeId:badge.id,status:'ACTIVE'}})
  assert.ok(await resolveLiveCdGrant(viewer(owner.id),select),'actual owner can preview hidden disc')
  const ref={by:'clip' as const,target:{clipId:revision,revision}}
  assert.equal(await resolveLiveCdGrant(viewer(other.id),ref),null,'direct clip ID must not bypass hidden policy')
  assert.ok(await resolveLiveCdGrant(viewer(owner.id),ref))
  await prisma.musicSong.update({where:{id:song.id},data:{sourceAudioRevision:'source-r2'}})
  assert.equal(await resolveLiveCdGrant(viewer(owner.id),ref),null,'old source revision is invalidated')
  await prisma.musicSong.update({where:{id:song.id},data:{sourceAudioRevision:'source-r1'}})
  await prisma.badgeCdClip.update({where:{badgeId:badge.id},data:{expiresAt:new Date(0)}})
  assert.equal(await resolveLiveCdGrant(viewer(owner.id),select),null,'revocation denies new metadata and stream')
  await prisma.badgeCdMusic.delete({where:{badgeId:badge.id}})
  assert.equal(await prisma.badgeCdClip.count(),0,'binding removal revokes the active pointer')
 }finally{await prisma.$disconnect()}
})
