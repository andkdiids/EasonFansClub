import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const url=process.env.WEB_ACCOUNT_TEST_DATABASE_URL
const parsed=url?new URL(url):null
const isolated=parsed?.protocol==='mysql:'&&parsed.hostname==='127.0.0.1'&&parsed.pathname==='/ecfc_web_account_qa'

test('real MySQL committed check-ins coalesce refreshes without serving stale counts to post-commit callers',{skip:!isolated,timeout:30000},async()=>{
  assert.ok(url&&isolated)
  const fixture=new PrismaClient({datasources:{db:{url}}})
  const {getTodayCheckInCount,getCheckInPublicStats,invalidateCheckInStatsCache,resetCheckInStatsCacheForTests}=await import('../lib/checkin-stats')
  const {prisma}=await import('../lib/prisma')
  resetCheckInStatsCacheForTests()
  const dateKey='2099-07-27'
  const date=new Date('2099-07-27T02:00:00.000Z')
  const users=Array.from({length:12},()=>randomUUID())
  let entered!:()=>void,release!:()=>void
  const inside=new Promise<void>(resolve=>{entered=resolve})
  const gate=new Promise<void>(resolve=>{release=resolve})
  let calls=0,active=0,peak=0
  const db={checkIn:{
    count:async()=>{calls++;active++;peak=Math.max(peak,active);try{
      const result=await fixture.checkIn.count({where:{checkinDateKey:dateKey}})
      if(calls===1){entered();await gate}
      return result
    }finally{active--}},
    groupBy:()=>fixture.checkIn.groupBy({by:['mood'],where:{checkinDateKey:dateKey,mood:{not:null}},_count:{mood:true}}),
  }}
  try{
    assert.equal(await fixture.checkIn.count({where:{checkinDateKey:dateKey}}),0)
    await fixture.user.createMany({data:users.map(id=>({id,username:id,usernameNormalized:id,nickname:id,passwordHash:'isolated-only'}))})
    const original=getTodayCheckInCount(dateKey,db as never)
    await inside
    const committed=[]
    for(const id of users){
      await fixture.checkIn.create({data:{userId:id,checkDate:date,checkinDateKey:dateKey,points:0,exp:0,mood:'GOOD'}})
      invalidateCheckInStatsCache(dateKey)
      committed.push(getTodayCheckInCount(dateKey,db as never))
    }
    assert.equal(calls,1)
    release()
    assert.equal(await original,0)
    assert.deepEqual(await Promise.all(committed),Array(users.length).fill(users.length))
    assert.equal(calls,2)
    assert.equal(peak,1)
    const stats=await getCheckInPublicStats(dateKey,db as never)
    assert.equal(stats.todayCount,users.length)
    assert.deepEqual(stats.moodStats,[{mood:'GOOD',_count:{mood:users.length}}])
    assert.equal(calls,2)
  }finally{
    release()
    await fixture.user.deleteMany({where:{id:{in:users}}})
    resetCheckInStatsCacheForTests()
    await fixture.$disconnect()
    await prisma.$disconnect()
  }
})
