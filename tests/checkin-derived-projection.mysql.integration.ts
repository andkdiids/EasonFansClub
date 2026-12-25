import assert from 'node:assert/strict'
import test from 'node:test'
import {randomUUID} from 'node:crypto'
import {PrismaClient} from '@prisma/client'

const url=process.env.WEB_ACCOUNT_TEST_DATABASE_URL
const parsed=url?new URL(url):null
const isolated=parsed?.hostname==='127.0.0.1'&&parsed.protocol==='mysql:'&&parsed.pathname==='/ecfc_web_account_qa'

test('real durable check-in projections preserve edited/deleted content and never duplicate activities or rewards',{skip:!isolated,timeout:60000},async()=>{
  assert.ok(url&&isolated)
  process.env.DATABASE_URL=url
  const db=new PrismaClient({datasources:{db:{url}}})
  const {prisma}=await import('../lib/prisma')
  const {enqueueDailyActionBadgeEvent}=await import('../lib/daily-action-badge-event-store')
  const {processDailyActionBadgeEvent}=await import('../lib/daily-action-badge-event')
  const {syncCheckInDerivedProjection}=await import('../lib/checkin-derived-projection')
  const {syncDailyMessageContentEffects,syncDailyMessageDeletionEffects}=await import('../lib/daily-message-deletion')
  const {getShanghaiDateKey,startOfLocalDay}=await import('../lib/checkin')
  const date=new Date(),dateKey=getShanghaiDateKey(date),today=startOfLocalDay(date)
  const users=Array.from({length:2},()=>randomUUID())
  try{
    for(const id of users)await db.user.create({data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'isolated-only',points:1000,Profile:{create:{displayName:id}}}})
    const task=await db.dailyTaskTemplate.upsert({where:{key:'daily-checkin'},update:{},create:{key:'daily-checkin',title:'isolated checkin'}})
    async function make(userId:string){
      return db.$transaction(async tx=>{
        const checkIn=await tx.checkIn.create({data:{userId,checkDate:date,checkinDateKey:dateKey,type:'NORMAL',isMakeUp:false,points:0,exp:0,message:'original'}})
        const message=await tx.dailyMessage.create({data:{userId,checkInId:checkIn.id,date:today,content:'original'}})
        const job=await enqueueDailyActionBadgeEvent(tx,{kind:'CHECKIN_DERIVED',sourceId:checkIn.id,userId,dateKey})
        return {checkIn,message,job}
      })
    }
    const first=await make(users[0])
    await db.$transaction(async tx=>{
      const message=await tx.dailyMessage.update({where:{id:first.message.id},data:{content:'edited'}})
      await syncDailyMessageContentEffects(tx,message)
    })
    assert.equal(await processDailyActionBadgeEvent(first.job.id,db),'COMPLETE')
    const row=await db.friendActivity.findFirstOrThrow({where:{checkInId:first.checkIn.id}})
    assert.equal(row.content,'edited')
    assert.equal(row.dailyMessageId,first.message.id)
    const progress=await db.dailyTaskProgress.findUniqueOrThrow({where:{userId_templateId_taskDate:{userId:users[0],templateId:task.id,taskDate:today}}})
    assert.equal(progress.progress,1)
    assert.equal(progress.isCompleted,true)
    assert.ok(progress.completedAt)
    await db.$transaction(async tx=>{
      const message=await tx.dailyMessage.update({where:{id:first.message.id},data:{isDeleted:true,deletedAt:new Date()}})
      await syncDailyMessageDeletionEffects(tx,message,true)
    })
    assert.equal(await syncCheckInDerivedProjection({sourceId:first.checkIn.id,userId:users[0],dateKey},db),true)
    assert.equal(await db.friendActivity.count({where:{checkInId:first.checkIn.id}}),1)
    assert.equal((await db.friendActivity.findUniqueOrThrow({where:{id:row.id}})).content,null)
    assert.equal((await db.dailyTaskProgress.findUniqueOrThrow({where:{id:progress.id}})).completedAt?.getTime(),progress.completedAt.getTime())
    const second=await make(users[1])
    await db.$transaction(async tx=>{
      const message=await tx.dailyMessage.update({where:{id:second.message.id},data:{isDeleted:true,deletedAt:new Date()}})
      await syncDailyMessageDeletionEffects(tx,message,true)
    })
    assert.equal(await processDailyActionBadgeEvent(second.job.id,db),'COMPLETE')
    const late=await db.friendActivity.findFirstOrThrow({where:{checkInId:second.checkIn.id}})
    assert.equal(late.content,null)
    assert.equal(await syncCheckInDerivedProjection({sourceId:second.checkIn.id,userId:users[0],dateKey},db),false)
    assert.equal(await db.friendActivity.count({where:{checkInId:second.checkIn.id}}),1)
    assert.equal(await db.pointLog.count({where:{userId:{in:users}}}),0)
    assert.equal(await db.user.count({where:{id:{in:users},points:1000}}),2)
    console.info('REAL_CHECKIN_PROJECTION_RETRY_DELETION=PASS')
  }finally{
    await db.user.deleteMany({where:{id:{in:users}}})
    await db.$disconnect()
    await prisma.$disconnect()
  }
})
