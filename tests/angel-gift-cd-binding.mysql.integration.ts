import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { buildPublicMediaUrl } from '../lib/media-url'
import { buildGuessSongObjectKey } from '../lib/guess-song-storage'
import { resolveLiveCdGrant } from '../lib/angel-gift-cd-live-delivery'
import { getPharmacyPageData, executePharmacyDraws } from '../lib/pharmacy'
import { GET as getGiftPage, POST as postGiftDraw } from '../app/api/angel-gift/route'
import { createMobileAccessToken } from '../lib/mobile-auth'

test('Isolated MySQL CD binding: versioned source, hidden eligibility and revocation',{skip:process.env.CD_BINDING_MYSQL_QA!=='1'},async()=>{
 const url=new URL(process.env.DATABASE_URL||'')
 assert.equal(url.hostname,'127.0.0.1')
 assert.equal(url.pathname,'/ecfc_cd_binding_qa')
 assert.equal(await prisma.user.count(),0)
 const seed=async()=>{
   const s='cd-qa-'+randomUUID()
   return prisma.user.create({data:{username:s,usernameNormalized:s,nickname:s,email:s+'@example.invalid',emailVerifiedAt:new Date(),passwordHash:'fixture',Profile:{create:{displayName:s}}}})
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
    excerptStartMs:0,excerptEndMs:60000,expiresAt:new Date(Date.now()+600000),evidenceRef:'synthetic fixture',approvedById:owner.id,approvedAt:new Date()}})
  const select={by:'selection' as const,selection:{campaignId:campaign.id,prizeId:prize.id}}
  const viewer=(id:string)=>({id,sessionScope:'fixture'})
  const ref={by:'clip' as const,target:{clipId:revision,revision}}
  assert.ok(await resolveLiveCdGrant(viewer(other.id),select),'public unowned CD may be previewed')
  // Recording Sessions I is persisted as SCHEDULED even after its configured
  // start: the page derives ACTIVE from the clock; playback must do the same.
  await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{status:'SCHEDULED',startsAt:new Date(Date.now()-60_000),endsAt:new Date(Date.now()+60_000)}})
  assert.ok(await resolveLiveCdGrant(viewer(other.id),select),'opened scheduled campaign allows public CD preflight')
  assert.ok(await resolveLiveCdGrant(viewer(other.id),ref),'opened scheduled campaign permits the revision stream')
  await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{startsAt:new Date(Date.now()+300_000),endsAt:new Date(Date.now()+900_000)}})
  assert.ok(await resolveLiveCdGrant(viewer(other.id),select),'announced future public disc is previewable')
  assert.ok(await resolveLiveCdGrant(viewer(other.id),ref),'announced future public disc permits only its authorized clip')
  const hiddenBadge=await prisma.badge.create({data:{name:'Synthetic hidden unrevealed',slug:'synthetic-hidden',code:'CD_QA_HIDDEN',visibility:'PUBLIC'}})
  const privateBadge=await prisma.badge.create({data:{name:'Synthetic unpublished',slug:'synthetic-private',code:'CD_QA_PRIVATE',visibility:'HIDDEN'}})
  await prisma.pharmacyPrize.createMany({data:[
    {campaignId:campaign.id,type:'BADGE',badgeId:hiddenBadge.id,enabled:true,weight:10,isHidden:true},
    {campaignId:campaign.id,type:'BADGE',badgeId:privateBadge.id,enabled:true,weight:10},
  ]})
  const flag=process.env.ANGEL_GIFT_CD_MUSIC_ENABLED
  process.env.ANGEL_GIFT_CD_MUSIC_ENABLED='1'
  try {
    const balance=(await prisma.user.findUniqueOrThrow({where:{id:other.id},select:{points:true}})).points
    const ledgerCount=await prisma.pointLog.count({where:{userId:other.id}})
    const priorSecret=process.env.MOBILE_ACCESS_TOKEN_SECRET
    process.env.MOBILE_ACCESS_TOKEN_SECRET='isolated-cd-preview-route-fixture-only-0123456789'
    const mobileSession=await prisma.mobileAuthSession.create({data:{userId:other.id,refreshTokenHash:'isolated-cd-route-'+randomUUID(),expiresAt:new Date(Date.now()+60000)}})
    const access=await createMobileAccessToken(other.id,mobileSession.id)
    const authHeaders={authorization:'Bearer '+access,'content-type':'application/json'}
    const pageUrl='https://ecfc.fans/api/angel-gift?campaignId='+campaign.id
    const routeResponse=await getGiftPage(new Request(pageUrl,{headers:authHeaders}))
    assert.equal(routeResponse.status,200,await routeResponse.clone().text())
    assert.match(routeResponse.headers.get('cache-control')||'',/no-store/)
    const preview=(await routeResponse.json()).data as Awaited<ReturnType<typeof getPharmacyPageData>>
    try {
      for(const drawCount of [1,5,10]){
        const denied=await postGiftDraw(new Request('https://ecfc.fans/api/angel-gift',{method:'POST',headers:authHeaders,body:JSON.stringify({campaignId:campaign.id,idempotencyKey:'route-preview-denial-'+drawCount,drawCount})}))
        assert.equal((await denied.json()).code,'CAMPAIGN_NOT_STARTED')
        assert.ok(denied.status>=400&&denied.status<500)
      }
    }finally{
      if(priorSecret===undefined)delete process.env.MOBILE_ACCESS_TOKEN_SECRET;else process.env.MOBILE_ACCESS_TOKEN_SECRET=priorSecret
    }
    assert.equal(preview.campaign?.status,'SCHEDULED')
    assert.deepEqual(preview.campaign?.cdShelf?.prizes.map(p=>p.badgeId),[badge.id])
    assert.equal(preview.campaign?.cdShelf?.prizes[0].audioAvailable,true)
    assert.equal(preview.campaign?.cdShelf?.prizes[0].probability,undefined)
    assert.equal(preview.campaign?.probabilityPublic,false)
    assert.deepEqual(preview.campaign?.cdCabinet,[])
    assert.deepEqual(preview.campaign?.prizes,[])
    assert.deepEqual(preview.history,[])
    assert.ok(!JSON.stringify(preview).includes(hiddenBadge.id)&&!JSON.stringify(preview).includes(privateBadge.id))
    assert.equal(preview.campaign?.prizePoolValid,false)
    for(const drawCount of [1,5,10]) await assert.rejects(executePharmacyDraws({userId:other.id,campaignId:campaign.id,idempotencyKey:'preview-denial-'+drawCount,drawCount}),{code:'CAMPAIGN_NOT_STARTED'})
    assert.equal(await prisma.pharmacyDraw.count({where:{campaignId:campaign.id}}),0)
    assert.equal((await prisma.user.findUniqueOrThrow({where:{id:other.id},select:{points:true}})).points,balance)
    assert.equal(await prisma.pointLog.count({where:{userId:other.id}}),ledgerCount)
    const later=await prisma.pharmacyCampaign.create({data:{title:'Not announced yet',status:'SCHEDULED',startsAt:new Date(Date.now()+600_000),drawCost:7}})
    const laterPrize=await prisma.pharmacyPrize.create({data:{campaignId:later.id,type:'BADGE',badgeId:badge.id,enabled:true,weight:1}})
    await assert.rejects(getPharmacyPageData(other.id,later.id),{code:'CAMPAIGN_NOT_FOUND'})
    assert.equal(await resolveLiveCdGrant(viewer(other.id),{by:'selection',selection:{campaignId:later.id,prizeId:laterPrize.id}}),null)
    // Remove only the extra synthesized later-round fixture: once this round opens,
    // later would become announced and independently allow this same public badge.
    await prisma.pharmacyPrize.delete({where:{id:laterPrize.id}})
    await prisma.pharmacyCampaign.delete({where:{id:later.id}})
    await prisma.pharmacyPrize.update({where:{id:prize.id},data:{isHidden:true}})
    await prisma.userBadge.create({data:{userId:owner.id,badgeId:badge.id,status:'ACTIVE'}})
    assert.equal(await resolveLiveCdGrant(viewer(owner.id),select),null,'future hidden forbidden even to owners')
    assert.ok(!(await getPharmacyPageData(owner.id,campaign.id)).campaign?.cdShelf?.prizes.some(p=>p.badgeId===badge.id),'owned hidden badge remains out of future preview')
    await prisma.pharmacyPrize.update({where:{id:prize.id},data:{isHidden:false}})
    await prisma.badge.update({where:{id:badge.id},data:{visibility:'HIDDEN'}})
    assert.equal(await resolveLiveCdGrant(viewer(owner.id),select),null,'owned unpublished badge with valid song binding remains denied')
    assert.ok(!(await getPharmacyPageData(owner.id,campaign.id)).campaign?.cdShelf?.prizes.some(p=>p.badgeId===badge.id))
    await prisma.badge.update({where:{id:badge.id},data:{visibility:'PUBLIC'}})
    await prisma.pharmacyPrize.update({where:{id:prize.id},data:{isHidden:true}})
    assert.equal(await resolveLiveCdGrant(viewer(other.id),ref),null,'revision cannot reveal hidden future clip')
    await prisma.pharmacyPrize.update({where:{id:prize.id},data:{isHidden:false}})
    await prisma.userBadge.deleteMany({where:{userId:owner.id,badgeId:badge.id}})
    await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{startsAt:new Date(Date.now()-1000)}})
    assert.equal((await getPharmacyPageData(other.id,campaign.id)).campaign?.status,'ACTIVE')
    await prisma.pharmacyPrize.deleteMany({where:{badgeId:{in:[hiddenBadge.id,privateBadge.id]}}})
    await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{startsAt:new Date(Date.now()+300_000)}})
  } finally {
    if(flag===undefined)delete process.env.ANGEL_GIFT_CD_MUSIC_ENABLED;else process.env.ANGEL_GIFT_CD_MUSIC_ENABLED=flag
  }
  await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{startsAt:null}})
  assert.equal(await resolveLiveCdGrant(viewer(other.id),select),null,'malformed scheduled campaign without start remains protected')
  await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{status:'DRAFT',startsAt:new Date(Date.now()-60_000)}})
  assert.equal(await resolveLiveCdGrant(viewer(other.id),select),null,'unpublished draft remains protected')
  await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{status:'PAUSED'}})
  assert.ok(await resolveLiveCdGrant(viewer(other.id),select),'already opened paused campaign remains browseable')
  await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{status:'ENDED',endsAt:new Date(Date.now()-30_000)}})
  assert.ok(await resolveLiveCdGrant(viewer(other.id),ref),'ended public campaign retains CD preview')
  await prisma.pharmacyCampaign.update({where:{id:campaign.id},data:{status:'SCHEDULED',endsAt:new Date(Date.now()+60_000)}})

  await prisma.pharmacyPrize.update({where:{id:prize.id},data:{isHidden:true}})
  assert.equal(await resolveLiveCdGrant(viewer(other.id),select),null)
  await prisma.userBadge.create({data:{userId:owner.id,badgeId:badge.id,status:'ACTIVE'}})
  assert.ok(await resolveLiveCdGrant(viewer(owner.id),select),'actual owner can preview hidden disc')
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
