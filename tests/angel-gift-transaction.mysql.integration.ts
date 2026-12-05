import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { executePharmacyDraws, getPharmacyHistoryPage } from '../lib/pharmacy'

test('Isolated MySQL: replay and concurrent requests cannot double charge or award', {
  skip:process.env.ANGEL_GIFT_MYSQL_QA !== '1', timeout:120000,
},async()=>{
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(url.protocol,'mysql:')
  assert.equal(url.hostname,'127.0.0.1')
  assert.equal(url.port,'33437')
  assert.equal(url.pathname,'/ecfc_angel_gift_qa')
  assert.equal(await prisma.pharmacyCampaign.count(),0,'requires a newly created isolated database')
  assert.equal(await prisma.user.count(),0,'requires an empty user table')
  const seed=async(points=100)=>{
    const name='gift-qa-'+randomUUID()
    return prisma.user.create({data:{username:name,usernameNormalized:name,nickname:name,email:name+'@example.invalid',passwordHash:'isolated-fixture',points}})
  }
  const now=new Date('2026-12-05T05:00:00.000Z')
  const window={startsAt:new Date(now.getTime()-3600000),endsAt:new Date(now.getTime()+3600000)}
  const round=async(extra:{status?:'ACTIVE'|'PAUSED';dailyDrawLimit?:number;title:string})=>prisma.pharmacyCampaign.create({
    data:{status:'ACTIVE',drawCost:7,...window,...extra,PharmacyPrize:{create:{type:'POINTS',name:'Fixture',weight:100,rewardAmount:13}}},
  })
  try{
    const campaign=await round({title:'points',dailyDrawLimit:5})
    const user=await seed()
    const request={userId:user.id,campaignId:campaign.id,drawCount:5,idempotencyKey:randomUUID(),now}
    const [a,b]=await Promise.all([executePharmacyDraws(request),executePharmacyDraws(request)])
    assert.equal(a.draws.length,5)
    assert.deepEqual(a.draws.map(x=>x.id),b.draws.map(x=>x.id))
    assert.equal([a.duplicateRequest,b.duplicateRequest].filter(Boolean).length,1)
    assert.equal(await prisma.pharmacyDraw.count({where:{userId:user.id,campaignId:campaign.id}}),5)
    assert.equal((await prisma.user.findUniqueOrThrow({where:{id:user.id}})).points,130)
    assert.equal(await prisma.pointLog.count({where:{userId:user.id,action:'PHARMACY_DRAW_COST'}}),5)
    assert.equal(await prisma.pointLog.count({where:{userId:user.id,action:'PHARMACY_PRIZE_REWARD'}}),5)
    const history=await getPharmacyHistoryPage(user.id,campaign.id)
    assert.equal(history.items.filter(x=>x.kind==='DRAW').length,5)
    await assert.rejects(executePharmacyDraws({...request,drawCount:1}),{code:'IDEMPOTENCY_KEY_INVALID'})
    await assert.rejects(executePharmacyDraws({...request,idempotencyKey:randomUUID(),drawCount:1}),{code:'DAILY_LIMIT_REACHED'})
    const noPoints=await seed(0)
    await assert.rejects(executePharmacyDraws({...request,userId:noPoints.id,drawCount:1}),{code:'INSUFFICIENT_POINTS'})
    assert.equal(await prisma.pharmacyDraw.count({where:{userId:noPoints.id}}),0)
    const afterEnd=await executePharmacyDraws({...request,now:new Date(window.endsAt.getTime()+1000)})
    assert.equal(afterEnd.duplicateRequest,true)
    await assert.rejects(executePharmacyDraws({...request,now:new Date(window.endsAt.getTime()+1000),idempotencyKey:randomUUID()}),{code:'CAMPAIGN_ENDED'})
    const paused=await round({title:'paused',status:'PAUSED'})
    await assert.rejects(executePharmacyDraws({...request,campaignId:paused.id,idempotencyKey:randomUUID()}),{code:'CAMPAIGN_PAUSED'})

    const badge=await prisma.badge.create({data:{name:'Isolated collectible',slug:'isolated-collectible',code:'ANGEL_QA_COLLECTIBLE'}})
    const badgeRound=await prisma.pharmacyCampaign.create({data:{title:'badge',status:'ACTIVE',drawCost:7,...window,
      PharmacyPrize:{create:{type:'BADGE',badgeId:badge.id,weight:10}}}})
    const badgeReq={...request,campaignId:badgeRound.id,idempotencyKey:randomUUID(),drawCount:1}
    const same=await Promise.all([executePharmacyDraws(badgeReq),executePharmacyDraws(badgeReq)])
    assert.equal(same[0].draws[0].id,same[1].draws[0].id)
    assert.equal(same[0].draws[0].isNewBadge,true)
    const repeat=await executePharmacyDraws({...badgeReq,idempotencyKey:randomUUID()})
    assert.equal(repeat.draws[0].isDuplicate,true)
    assert.equal(await prisma.userBadge.count({where:{userId:user.id,badgeId:badge.id}}),1)
    const duplicate=await prisma.pharmacyDuplicateInventory.findFirstOrThrow({where:{campaignId:badgeRound.id,userId:user.id}})
    assert.equal(duplicate.quantity,1)
    assert.equal((await prisma.user.findUniqueOrThrow({where:{id:user.id}})).points,116)
  }finally{await prisma.$disconnect()}
})
