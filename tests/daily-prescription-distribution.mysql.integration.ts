import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
const url=process.env.SPECIAL_PRESCRIPTION_TEST_DATABASE_URL
const isolated=Boolean(url&&new URL(url).hostname==='127.0.0.1'&&new URL(url).pathname==='/ecfc_special_prescription_qa')
test('real MySQL: indexed Beijing day, exact ledger-backed boundaries and special awards, not pending or other days', {skip:!isolated,timeout:60000},async()=>{
  process.env.DATABASE_URL=url!
  const db=new PrismaClient({datasources:{db:{url}}})
  const {prisma}=await import('../lib/prisma')
  const {readDailyPrescriptionDistributionCounts,summarizeDailyPrescriptionDistribution}=await import('../lib/daily-prescription-distribution')
  const label='rx-distribution-'+randomUUID().slice(0,10)
  const inputs=[7,13,14,20,21,27,74,1,14,21,19]
  const users=inputs.map((_,i)=>label+'-u'+i)
  const day='2088-12-25'
  const dateKeys=inputs.map((_,i)=>i===10?'2088-12-26':day)
  try{
    await db.user.createMany({data:users.map(id=>({id,username:id,usernameNormalized:id,nickname:id,passwordHash:'synthetic-only'}))})
    await db.entertainmentDailyDraw.createMany({data:inputs.map((points,i)=>({id:label+'-draw'+i,userId:users[i],dateKey:dateKeys[i],points,prescriptionCode:label+'-code'+i}))})
    await db.pointLog.createMany({data:inputs.flatMap((points,i)=>i===8?[]:[{userId:users[i],dailyDrawId:label+'-draw'+i,action:'ENTERTAINMENT_DAILY_DRAW' as const,points:i===9?20:points,before:100,after:100+(i===9?20:points),businessKey:'entertainment-draw:'+label+'-draw'+i}])})
    const actual=await readDailyPrescriptionDistributionCounts(day,db)
    assert.deepEqual(actual,{totalDraws:10,low:2,middle:2,high:2,outside:2})
    const view=summarizeDailyPrescriptionDistribution(day,new Date(day+'T12:00:00+08:00'),actual)
    assert.equal(view.total,8);assert.equal(view.unverified,2)
    assert.deepEqual(view.ranges.map(row=>row.percentTenths),[250,250,250])
    assert.equal(view.outside.percentTenths,250)
    assert.deepEqual(await readDailyPrescriptionDistributionCounts('2088-12-26',db),{totalDraws:1,low:0,middle:1,high:0,outside:0})
    console.info('REAL_PRESCRIPTION_DISTRIBUTION_LEDGER=PASS')
  }finally{
    await db.pointLog.deleteMany({where:{userId:{in:users}}})
    await db.entertainmentDailyDraw.deleteMany({where:{userId:{in:users}}})
    await db.user.deleteMany({where:{id:{in:users}}})
    await db.$disconnect();await prisma.$disconnect()
  }
})
