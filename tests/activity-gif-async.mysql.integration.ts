import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
test('isolated MySQL activity GIF queue has one upload lease and one global processing job, capped pending source bytes',{skip:process.env.ECFC_ACTIVITY_GIF_MYSQL_QA!=='1',timeout:60000},async()=>{
 const url=process.env.ECFC_ACTIVITY_GIF_MYSQL_TEST_URL
 if(!url||process.env.DATABASE_URL!==url)throw Error('Missing isolated DB binding')
 const target=new URL(url)
 if(target.protocol!=='mysql:'||target.hostname!=='127.0.0.1'||target.pathname!=='/ecfc_activity_gif_test')throw Error('Refusing non-isolated DB')
 const {prisma}=await import('../lib/prisma')
 const jobs=await import('../lib/activity-gif-jobs')
 try{
  await prisma.$executeRawUnsafe("CREATE TABLE IF NOT EXISTS SiteSetting (id VARCHAR(191) NOT NULL PRIMARY KEY, `key` VARCHAR(191) NOT NULL UNIQUE, value TEXT NOT NULL, valueType ENUM('TEXT','IMAGE','JSON','BOOLEAN','NUMBER') NOT NULL DEFAULT 'TEXT', `group` VARCHAR(191) NOT NULL DEFAULT 'general', label VARCHAR(191) NULL, updatedAt DATETIME(3) NOT NULL, createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), INDEX SiteSetting_group_idx(`group`)) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci")
  const a=randomUUID(),b=randomUUID(),digest='a'.repeat(64)
  await jobs.initActivityGifJob(a,'fixture-a',6*1024*1024)
  await jobs.initActivityGifJob(b,'fixture-b',6*1024*1024,'avatar-frame')
  await assert.rejects(()=>jobs.initActivityGifJob(b,'fixture-b',6*1024*1024,'activity-cover'),{code:'NOT_FOUND'})
  assert.equal((await jobs.getActivityGifJob(b))?.job.purpose,'avatar-frame')
  const locks=await Promise.allSettled(Array.from({length:8},()=>jobs.leaseActivityGifUpload(a,'fixture-a')))
  const won=locks.filter(x=>x.status==='fulfilled')
  assert.equal(won.length,1)
  if(won[0].status!=='fulfilled')throw Error('missing lease')
  assert.equal((await jobs.finishActivityGifUpload(a,won[0].value.leaseToken!,'queued',digest))?.state,'QUEUED')
  const bLease=await jobs.leaseActivityGifUpload(b,'fixture-b')
  assert.equal((await jobs.finishActivityGifUpload(b,bLease.leaseToken!,'queued',digest))?.state,'QUEUED')
  const claims=await Promise.allSettled(Array.from({length:6},()=>jobs.claimActivityGifJob()))
  const processing=claims.flatMap(c=>c.status==='fulfilled'&&c.value?[c.value]:[])
  assert.equal(processing.length,1)
  assert.equal(await jobs.claimActivityGifJob(),null)
  await jobs.finishActivityGifJob(processing[0].id,processing[0].leaseToken!,'ready','https://fixture.invalid/gif')
  const next=await jobs.claimActivityGifJob();assert.ok(next);assert.notEqual(next.id,processing[0].id)
  await jobs.finishActivityGifJob(next.id,next.leaseToken!,'ready','https://fixture.invalid/other-gif')
  for(let i=0;i<4;i++)await jobs.initActivityGifJob(randomUUID(),'capacity-'+i,128*1024*1024)
  await assert.rejects(()=>jobs.initActivityGifJob(randomUUID(),'capacity-other',14),{code:'ACTIVITY_GIF_UPLOAD_BUSY'})
 }finally{await prisma.$disconnect()}
})
