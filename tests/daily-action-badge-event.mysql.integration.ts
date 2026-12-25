import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {PrismaClient} from '@prisma/client'

const url=process.env.WEB_ACCOUNT_TEST_DATABASE_URL
const parsed=url?new URL(url):null
const isolated=parsed?.protocol==='mysql:'&&parsed.hostname==='127.0.0.1'&&parsed.pathname==='/ecfc_web_account_qa'

test('real durable daily badge event rolls back atomically, retries and reclaims without duplicate grants',{skip:!isolated,timeout:60000},async()=>{
  assert.ok(url&&isolated)
  process.env.DATABASE_URL=url
  const db=new PrismaClient({datasources:{db:{url}}})
  const {prisma}=await import('../lib/prisma')
  const {enqueueDailyActionBadgeEvent}=await import('../lib/daily-action-badge-event-store')
  const {processDailyActionBadgeEvent}=await import('../lib/daily-action-badge-event')
  const {getShanghaiDateKey}=await import('../lib/checkin')
  const date=new Date(),dateKey=getShanghaiDateKey(date)
  const [owner,other]=Array.from({length:2},()=>randomUUID())
  const badgeKey='daily-badge-qa-'+randomUUID()
  let badgeId:string|undefined
  try{
    for(const id of [owner,other])await db.user.create({data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'isolated-only',Profile:{create:{displayName:id}}}})
    const rolled='rolled-'+randomUUID()
    await assert.rejects(db.$transaction(async tx=>{
      await tx.checkIn.create({data:{id:rolled,userId:owner,checkDate:date,checkinDateKey:dateKey,points:0,exp:0,type:'NORMAL',isMakeUp:false}})
      await enqueueDailyActionBadgeEvent(tx,{kind:'CHECKIN',sourceId:rolled,userId:owner,dateKey})
      throw Error('ROLLBACK_FIXTURE')
    }),/ROLLBACK_FIXTURE/)
    assert.equal(await db.checkIn.count({where:{id:rolled}}),0)
    assert.equal(await db.dailyActionBadgeEvent.count({where:{sourceId:rolled}}),0)
    const badge=await db.badge.create({data:{name:badgeKey,slug:badgeKey,code:badgeKey,grantType:'AUTO',isAutoGrant:true,isActive:true,BadgeRule:{create:{ruleType:'CHECKIN_ON_DATE',configJson:{dates:[dateKey]}}}}})
    badgeId=badge.id
    const sourceId=randomUUID()
    const event=await db.$transaction(async tx=>{
      await tx.checkIn.create({data:{id:sourceId,userId:owner,checkDate:date,checkinDateKey:dateKey,points:0,exp:0,type:'NORMAL',isMakeUp:false}})
      return enqueueDailyActionBadgeEvent(tx,{kind:'CHECKIN',sourceId,userId:owner,dateKey})
    })
    await assert.rejects(db.$transaction(tx=>enqueueDailyActionBadgeEvent(tx,{kind:'CHECKIN',sourceId,userId:owner,dateKey})),{code:'P2002'})
    const failure=await processDailyActionBadgeEvent(event.id,db,async(userId,type,id,source)=>{
      assert.deepEqual([userId,type,id,source],[owner,'CHECKIN_CREATED','normal:'+sourceId,'LIVE_CHECKIN'])
      return false
    })
    assert.equal(failure,'RETRY')
    assert.equal((await db.dailyActionBadgeEvent.findUniqueOrThrow({where:{id:event.id}})).status,'PENDING')
    assert.equal(await db.userBadge.count({where:{userId:owner,badgeId}}),0)
    // Simulate prior processor exit while owning an expired lease.
    await db.dailyActionBadgeEvent.update({where:{id:event.id},data:{status:'PROCESSING',lockToken:'expired-worker',lockedAt:new Date(0),availableAt:new Date(0)}})
    const outcomes=await Promise.all([processDailyActionBadgeEvent(event.id,db),processDailyActionBadgeEvent(event.id,db)])
    assert.deepEqual(outcomes.sort(),['COMPLETE','SKIPPED'])
    assert.equal(await processDailyActionBadgeEvent(event.id,db),'SKIPPED')
    assert.equal(await db.userBadge.count({where:{userId:owner,badgeId}}),1)
    assert.equal(await db.notification.count({where:{recipientId:owner,type:'BADGE'}}),1)
    // A wrong-user source must never grant, even with an otherwise valid date.
    const foreignId=randomUUID()
    await db.checkIn.create({data:{id:foreignId,userId:other,checkDate:date,checkinDateKey:dateKey,type:'NORMAL',points:0,exp:0}})
    const wrong=await db.$transaction(tx=>enqueueDailyActionBadgeEvent(tx,{kind:'CHECKIN',sourceId:foreignId,userId:owner,dateKey}))
    assert.equal(await processDailyActionBadgeEvent(wrong.id,db,async()=>{throw Error('must never evaluate')}),'CANCELLED')
    assert.equal(await db.userBadge.count({where:{userId:other,badgeId}}),0)
    const drawId=randomUUID()
    const prescription=await db.$transaction(async tx=>{
      await tx.entertainmentDailyDraw.create({data:{id:drawId,userId:other,dateKey,points:7,prescriptionCode:'qa-'+drawId}})
      return enqueueDailyActionBadgeEvent(tx,{kind:'PRESCRIPTION',sourceId:drawId,userId:other,dateKey})
    })
    assert.equal(await processDailyActionBadgeEvent(prescription.id,db,async(userId,type,id)=>{
      assert.deepEqual([userId,type,id],[other,'DAILY_PRESCRIPTION_CLAIMED',drawId])
      return true
    }),'COMPLETE')
    // A prior worker may still run during rollback or rolling deployment;
    // unknown future kinds must stay pending for the newer worker.
    const future=await db.dailyActionBadgeEvent.create({data:{kind:'FUTURE_PROJECTION',sourceId:sourceId,userId:owner,dateKey}})
    assert.equal(await processDailyActionBadgeEvent(future.id,db,async()=>{throw Error('unknown event must not be evaluated')}),'SKIPPED')
    assert.equal((await db.dailyActionBadgeEvent.findUniqueOrThrow({where:{id:future.id}})).status,'PENDING')
    console.info('REAL_DAILY_BADGE_EVENT_ATOMIC_RETRY_RECOVERY_IDENTITY=PASS')
  }finally{
    await db.user.deleteMany({where:{id:{in:[owner,other]}}})
    if(badgeId)await db.badge.delete({where:{id:badgeId}})
    await db.$disconnect()
    await prisma.$disconnect()
  }
})
