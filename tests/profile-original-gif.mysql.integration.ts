import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
test('real isolated MySQL profile READY commit is self scoped, stale fenced and replay safe',{skip:!process.env.POST_DRAFT_LIFECYCLE_QA_URL,timeout:60000},async()=>{
 const url=process.env.POST_DRAFT_LIFECYCLE_QA_URL!
 if(url!==process.env.DATABASE_URL||new URL(url).hostname!=='127.0.0.1'||new URL(url).pathname!=='/ecfc_post_draft_lifecycle_qa')throw Error('Not isolated database')
 const {prisma}=await import('../lib/prisma')
 const jobs=await import('../lib/activity-gif-jobs')
 const {buildPublicMediaUrl}=await import('../lib/media-url')
 const owner='profile-gif-qa-'+randomUUID(),other='profile-gif-qa-'+randomUUID()
 try{
  for(const id of [owner,other]){await prisma.user.create({data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'fixture-only',role:'ADMIN'}});await prisma.profile.create({data:{userId:id,displayName:'Synthetic profile'}})}
  async function ready(purpose:'avatar'|'profile-background',expected:{user:string|null;profile:string|null}){
    const id=randomUUID()
    await jobs.initActivityGifJob(id,owner,1024,purpose,expected)
    const lease=await jobs.leaseActivityGifUpload(id,owner)
    await jobs.finishActivityGifUpload(id,lease.leaseToken!,'queued','a'.repeat(64))
    const claimed=await jobs.claimActivityGifJob()
    assert.equal(claimed?.id,id)
    const media=buildPublicMediaUrl(jobs.activityGifPublicKey(id,owner,purpose))
    await jobs.finishActivityGifJob(id,claimed!.leaseToken!,'ready',media)
    return {id,media}
  }
  const a=await ready('avatar',{user:null,profile:null}),b=await ready('avatar',{user:null,profile:null})
  assert.equal(await jobs.applyReadyProfileGif(a.id,other,'avatar'),null)
  assert.equal(await jobs.applyReadyProfileGif(a.id,owner,'profile-background'),null)
  await Promise.allSettled([jobs.applyReadyProfileGif(a.id,owner,'avatar'),jobs.applyReadyProfileGif(a.id,owner,'avatar')])
  assert.equal(await jobs.applyReadyProfileGif(a.id,owner,'avatar'),a.media)
  await assert.rejects(()=>jobs.applyReadyProfileGif(b.id,owner,'avatar'),{code:'PROFILE_GIF_STALE'})
  const current=await prisma.user.findUniqueOrThrow({where:{id:owner},select:{avatarUrl:true,backgroundUrl:true,Profile:{select:{avatarUrl:true,backgroundUrl:true,updatedAt:true}}}})
  assert.equal(current.avatarUrl,a.media);assert.equal(current.Profile?.avatarUrl,a.media);assert.equal(current.backgroundUrl,null)
  assert.equal(await jobs.applyReadyProfileGif(a.id,owner,'avatar'),a.media)
  assert.equal((await prisma.profile.findUniqueOrThrow({where:{userId:owner},select:{updatedAt:true}})).updatedAt.getTime(),current.Profile?.updatedAt.getTime())
  const bg=await ready('profile-background',{user:null,profile:null})
  await prisma.user.update({where:{id:owner},data:{role:'USER'},select:{id:true}})
  await assert.rejects(()=>jobs.applyReadyProfileGif(bg.id,owner,'profile-background'),{code:'NOT_FOUND'})
  await prisma.user.update({where:{id:owner},data:{role:'ADMIN'},select:{id:true}})
  assert.equal(await jobs.applyReadyProfileGif(bg.id,owner,'profile-background'),bg.media)
  const final=await prisma.profile.findUniqueOrThrow({where:{userId:owner},select:{avatarUrl:true,backgroundUrl:true}})
  assert.deepEqual(final,{avatarUrl:a.media,backgroundUrl:bg.media})
 }finally{await prisma.$disconnect()}
})
