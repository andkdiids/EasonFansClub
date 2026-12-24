import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { executePharmacyDraws, getPharmacyHistoryPage, savePharmacyPrizeProbabilities, updatePharmacyPrize, validatePharmacyPrizePool, chooseWeightedPharmacyPrize, getPharmacyPageData, readCommittedPharmacyDraw, setPharmacyCdVisual } from '../lib/pharmacy'

test('Isolated MySQL: replay and concurrent requests cannot double charge or award', {
  skip:process.env.ANGEL_GIFT_MYSQL_QA !== '1', timeout:360000,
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
    const missing=await readCommittedPharmacyDraw(request)
    assert.equal(missing,null)
    assert.equal(await prisma.pharmacyDraw.count(),0,'checking an uncommitted receipt is read-only')
    const pointsPrize=await prisma.pharmacyPrize.findFirstOrThrow({where:{campaignId:campaign.id}})
    const revision=campaign.updatedAt.toISOString()
    const theme={theme:{material:'cherry',label:'隔离主题'},sleeves:{[pointsPrize.id]:{rarity:'gold',spine:'真材实料'}}}
    await assert.rejects(setPharmacyCdVisual({operatorId:user.id,campaignId:campaign.id,visual:{sleeves:{'not-this-prize':{rarity:'blue'}}},revision}),{code:'INVALID_PRIZE'})
    const saved=await setPharmacyCdVisual({operatorId:user.id,campaignId:campaign.id,visual:theme,revision})
    assert.equal(saved.config.theme.material,'cherry')
    await assert.rejects(setPharmacyCdVisual({operatorId:user.id,campaignId:campaign.id,visual:theme,revision}),{code:'PRIZE_POOL_CHANGED'})
    const currentPrize=await prisma.pharmacyPrize.findUniqueOrThrow({where:{id:pointsPrize.id}})
    assert.equal(currentPrize.weight,pointsPrize.weight)
    assert.equal(currentPrize.rewardAmount,pointsPrize.rewardAmount)
    assert.equal((await prisma.pharmacyCampaign.findUniqueOrThrow({where:{id:campaign.id}})).drawCost,7)
    const [a,b]=await Promise.all([executePharmacyDraws(request),executePharmacyDraws(request)])
    assert.equal(a.draws.length,5)
    assert.deepEqual(a.draws.map(x=>x.animationRarity),['gold','gold','gold','gold','gold'])
    await setPharmacyCdVisual({operatorId:user.id,campaignId:campaign.id,visual:{},revision:saved.revision})
    const receipt=await readCommittedPharmacyDraw(request)
    assert.equal(receipt?.duplicateRequest,true)
    assert.deepEqual(receipt?.draws,a.draws,'later visual edits do not change already committed results')
    await assert.rejects(readCommittedPharmacyDraw({...request,drawCount:1}),{code:'IDEMPOTENCY_KEY_INVALID'})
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
    assert.equal(await readCommittedPharmacyDraw({...request,userId:noPoints.id}),null)
    await assert.rejects(executePharmacyDraws({...request,userId:noPoints.id,drawCount:1}),{code:'INSUFFICIENT_POINTS'})
    assert.equal(await prisma.pharmacyDraw.count({where:{userId:noPoints.id}}),0)
    const afterEnd=await executePharmacyDraws({...request,now:new Date(window.endsAt.getTime()+1000)})
    assert.equal(afterEnd.duplicateRequest,true)
    await assert.rejects(executePharmacyDraws({...request,now:new Date(window.endsAt.getTime()+1000),idempotencyKey:randomUUID()}),{code:'CAMPAIGN_ENDED'})
    const paused=await round({title:'paused',status:'PAUSED'})
    await assert.rejects(executePharmacyDraws({...request,campaignId:paused.id,idempotencyKey:randomUUID()}),{code:'CAMPAIGN_PAUSED'})

    const badge=await prisma.badge.create({data:{name:'Isolated collectible',slug:'isolated-collectible',code:'ANGEL_QA_COLLECTIBLE'}})
    await prisma.badgeSerialEdition.create({data:{badgeId:badge.id,kind:'LIMITED',enabled:true,total:20,digits:3,method:'SEQUENTIAL'}})
    const badgeRound=await prisma.pharmacyCampaign.create({data:{title:'badge',status:'ACTIVE',drawCost:7,...window,
      PharmacyPrize:{create:{type:'BADGE',badgeId:badge.id,weight:10}}}})
    const badgeReq={...request,campaignId:badgeRound.id,idempotencyKey:randomUUID(),drawCount:1}
    const same=await Promise.all([executePharmacyDraws(badgeReq),executePharmacyDraws(badgeReq)])
    assert.equal(same[0].draws[0].id,same[1].draws[0].id)
    assert.equal(same[0].draws[0].isNewBadge,true)
    assert.equal(same[0].draws[0].badge?.serial,'001 / 20')
    assert.equal((await readCommittedPharmacyDraw(badgeReq))?.draws[0].badge?.serial,'001 / 20')
    const repeat=await executePharmacyDraws({...badgeReq,idempotencyKey:randomUUID()})
    assert.equal(repeat.draws[0].isDuplicate,true)
    assert.equal(await prisma.userBadge.count({where:{userId:user.id,badgeId:badge.id}}),1)
    const duplicate=await prisma.pharmacyDuplicateInventory.findFirstOrThrow({where:{campaignId:badgeRound.id,userId:user.id}})
    assert.equal(duplicate.quantity,1)
    assert.equal((await prisma.user.findUniqueOrThrow({where:{id:user.id}})).points,116)

    const poolRound=await round({title:'exact decimal probabilities'})
    const extra=await prisma.pharmacyPrize.create({data:{campaignId:poolRound.id,type:'POINTS',weight:20,rewardAmount:5}})
    const original=await prisma.pharmacyPrize.findMany({where:{campaignId:poolRound.id}})
    const rows=original.map((prize)=>({id:prize.id,weight:prize.weight,enabled:prize.enabled,probability:prize.id===extra.id?'12.5':'87.5'}))
    const save=(requested:unknown)=>savePharmacyPrizeProbabilities({operatorId:user.id,campaignId:poolRound.id,rows:requested})
    await assert.rejects(save(rows.map((row)=>({...row,probability:'40'}))),{code:'INVALID_PROBABILITY_TOTAL'})
    const attempts=await Promise.allSettled([save(rows),save(rows)])
    assert.equal(attempts.filter((attempt)=>attempt.status==='fulfilled').length,1)
    const rejection=attempts.find((attempt)=>attempt.status==='rejected')
    assert.equal(rejection?.reason?.code,'PRIZE_POOL_CHANGED')
    const pool=await validatePharmacyPrizePool(poolRound.id)
    assert.equal(pool.totalWeight,1000000)
    assert.equal(pool.prizes.find((p)=>p.id===extra.id)?.weight,125000)
    const order=[...pool.prizes].sort((a,b)=>a.id===extra.id?-1:b.id===extra.id?1:0)
    assert.equal(chooseWeightedPharmacyPrize(order,124999).id,extra.id)
    assert.notEqual(chooseWeightedPharmacyPrize(order,125000).id,extra.id)
    await updatePharmacyPrize({operatorId:user.id,prizeId:extra.id,data:{metadataOnly:true,type:'POINTS',name:'renamed',weight:1,enabled:false,rewardAmount:6}})
    assert.equal((await prisma.pharmacyPrize.findUniqueOrThrow({where:{id:extra.id}})).weight,125000)
    const current=pool.prizes.map((prize)=>({id:prize.id,weight:prize.weight,enabled:prize.enabled,probability:prize.id===extra.id?'0':'100'}))
    await save(current)
    const remaining=await validatePharmacyPrizePool(poolRound.id)
    assert.equal(remaining.prizes.length,1)
    assert.notEqual(remaining.prizes[0].id,extra.id)

    const visible=await prisma.badge.create({data:{name:'Visible CD',slug:'visible-cd',code:'VISIBLE_CD'}})
    const hidden=await prisma.badge.create({data:{name:'Invisible CD',slug:'invisible-cd',code:'INVISIBLE_CD',iconUrl:'/hidden-cd.png'}})
    const collectionReward=await prisma.badge.create({data:{name:'Cabinet collection bonus',slug:'cabinet-collection-bonus',code:'CABINET_BONUS',iconUrl:'/cd-collection-bonus.png'}})
    const active=await prisma.pharmacyCampaign.create({data:{title:'public CD QA',status:'ACTIVE',drawCost:7,collectionRewardBadgeId:collectionReward.id,
      startsAt:new Date(Date.now()-3600000),endsAt:new Date(Date.now()+3600000),probabilityPublic:true,
      PharmacyPrize:{create:[{type:'BADGE',badgeId:visible.id,weight:25},{type:'BADGE',badgeId:hidden.id,weight:75,isHidden:true}]},
    },include:{PharmacyPrize:true}})
    const hiddenPrize=active.PharmacyPrize.find(p=>p.badgeId===hidden.id)!
    await setPharmacyCdVisual({operatorId:user.id,campaignId:active.id,visual:{sleeves:{[hiddenPrize.id]:{spine:'do not leak hidden CD',rarity:'gold'}}},revision:active.updatedAt.toISOString()})
    const page=await getPharmacyPageData(user.id,active.id)
    assert.deepEqual(page.campaign?.cdShelf?.prizes.map(x=>x.title),['Visible CD'])
    assert.equal(page.campaign?.cdShelf?.prizes[0].probability,25,'public odds still include hidden items in the true denominator')
    assert.doesNotMatch(JSON.stringify(page.campaign?.cdShelf),/do not leak|hidden-cd.png|Invisible CD/)
    assert.deepEqual(page.campaign?.cdCabinet?.map(x=>x.badgeId),[visible.id])
    assert.doesNotMatch(JSON.stringify(page.campaign?.cdCabinet),/do not leak|hidden-cd.png|Invisible CD|Cabinet collection bonus/)
    await prisma.userBadge.createMany({data:[hidden,collectionReward].map(x=>({userId:user.id,badgeId:x.id}))})
    const ownedPage=await getPharmacyPageData(user.id,active.id)
    assert.deepEqual(ownedPage.campaign?.cdShelf?.prizes.map(x=>x.badgeId),[visible.id],'hidden catalog items always stay out of the rotating display')
    assert.deepEqual(new Set(ownedPage.campaign?.cdCabinet?.map(x=>x.badgeId)),new Set([visible.id,hidden.id,collectionReward.id]),'the cabinet keeps previously visible earned hidden items and collection bonuses')
    assert.equal(ownedPage.campaign?.cdCabinet?.find(x=>x.badgeId===hidden.id)?.owned,true)
    assert.equal(ownedPage.campaign?.cdCabinet?.find(x=>x.badgeId===collectionReward.id)?.probability,null)
    const otherPage=await getPharmacyPageData(noPoints.id,active.id)
    assert.deepEqual(otherPage.campaign?.cdCabinet?.map(x=>x.badgeId),[visible.id],'one account cannot see another account’s revealed cabinet rewards')
    assert.equal(ownedPage.campaign?.cdCabinet?.find(x=>x.badgeId===hidden.id)?.isHiddenBadge,true)
    assert.equal(ownedPage.campaign?.cdCabinet?.find(x=>x.badgeId===collectionReward.id)?.isHiddenBadge,undefined)
    assert.doesNotMatch(JSON.stringify(otherPage),/do not leak|hidden-cd.png|Invisible CD/)

    const hiddenRound=await prisma.pharmacyCampaign.create({data:{
      title:'hidden receipt QA',status:'ACTIVE',drawCost:7,...window,
      PharmacyPrize:{create:{type:'BADGE',badgeId:hidden.id,weight:100,isHidden:true}},
    },include:{PharmacyPrize:true}})
    const hiddenUser=await seed(200)
    const receipts=[]
    for (const drawCount of [1,5,10]) {
      const hreq={userId:hiddenUser.id,campaignId:hiddenRound.id,drawCount,idempotencyKey:randomUUID(),now}
      const outcome=await executePharmacyDraws(hreq)
      assert.equal(outcome.draws.length,drawCount)
      assert.ok(outcome.draws.every(row=>row.isHiddenBadge===true && row.animationRarity==='white'))
      assert.equal(outcome.draws.filter(row=>row.isNewBadge).length,drawCount===1 ? 1 : 0)
      assert.equal(outcome.draws.filter(row=>row.isDuplicate).length,drawCount===1 ? 0 : drawCount)
      assert.deepEqual((await readCommittedPharmacyDraw(hreq))?.draws,outcome.draws)
      assert.deepEqual((await executePharmacyDraws(hreq)).draws,outcome.draws)
      assert.equal(await readCommittedPharmacyDraw({...hreq,userId:noPoints.id}),null)
      receipts.push({req:hreq,draws:outcome.draws})
    }
    assert.equal((await getPharmacyHistoryPage(hiddenUser.id,hiddenRound.id,{pageSize:50})).items.filter(row=>row.isHiddenBadge===true).length,16)
    assert.equal(await prisma.pointLog.count({where:{userId:hiddenUser.id,action:'PHARMACY_DRAW_COST'}}),16)
    assert.equal(await prisma.userBadge.count({where:{userId:hiddenUser.id,badgeId:hidden.id}}),1)

    const linkedHiddenPrize=hiddenRound.PharmacyPrize[0]
    const legacy=receipts[0]
    await prisma.pharmacyDraw.update({where:{id:legacy.draws[0].id},data:{isHiddenBadge:null}})
    assert.equal((await readCommittedPharmacyDraw(legacy.req))?.draws[0].isHiddenBadge,true,'legacy receipt resolves its exact linked configured badge')
    await prisma.pharmacyPrize.update({where:{id:linkedHiddenPrize.id},data:{badgeId:visible.id,isHidden:false}})
    assert.equal((await readCommittedPharmacyDraw(legacy.req))?.draws[0].isHiddenBadge,undefined,'legacy receipt cannot inherit another badge configuration')
    assert.deepEqual((await readCommittedPharmacyDraw(receipts[1].req))?.draws,receipts[1].draws,'new receipts preserve the committed flag through prize edits')
  const failures:string[]=[]
  for(const n of [20,50,100]){
    const pool=await round({title:'multi'+n})
    const users=await Promise.all(Array.from({length:n},()=>seed()))
    const req=users.map(u=>({userId:u.id,campaignId:pool.id,drawCount:1,idempotencyKey:randomUUID(),now}))
    for(const mode of ['same','mixed']){
      const responses=await Promise.allSettled(req.map(r=>executePharmacyDraws(mode==='same'?req[0]:r)))
      const ids=new Set(responses.flatMap(r=>r.status==='fulfilled'?[r.value.draws[0].id]:[]))
      const count=await prisma.pharmacyDraw.count({where:{campaignId:pool.id}})
      const userId={in:users.map(u=>u.id)}
      const costs=await prisma.pointLog.count({where:{userId,action:'PHARMACY_DRAW_COST'}})
      const rewards=await prisma.pointLog.count({where:{userId,action:'PHARMACY_PRIZE_REWARD'}})
      console.log({n,mode,count,costs,rewards,distinct:ids.size,rejected:responses.filter(r=>r.status==='rejected').length})
      console.log("errors",responses.filter(r=>r.status==="rejected").map(r=>r.reason.code||r.reason.name));try{assert.equal(count,mode==='same'?1:n);assert.equal(costs,count);assert.equal(rewards,count);assert.equal(ids.size,count)
      for(const [i,r] of responses.entries()){
        if(r.status!=='fulfilled') throw r.reason
        assert.equal((await readCommittedPharmacyDraw(mode==='same'?req[0]:req[i]))?.draws[0].id,r.value.draws[0].id)
      }
      }catch(e){failures.push(String(e))}
    }
    try{assert.equal(await prisma.user.count({where:{id:{in:users.map(u=>u.id)},points:106}}),n)}catch(e){failures.push(String(e))}
  }
  const limited=await prisma.badge.create({data:{name:'Last',slug:'last-qa',code:'LAST_QA'}})
  await prisma.badgeSerialEdition.create({data:{badgeId:limited.id,kind:'LIMITED',enabled:true,total:1,digits:3,method:'SEQUENTIAL'}})
  const last=await prisma.pharmacyCampaign.create({data:{title:'last',status:'ACTIVE',drawCost:7,...window,PharmacyPrize:{create:{type:'BADGE',badgeId:limited.id,weight:10}}}})
  const contenders=await Promise.all(Array.from({length:100},()=>seed()))
  const outcomes=await Promise.allSettled(contenders.map(u=>executePharmacyDraws({userId:u.id,campaignId:last.id,drawCount:1,idempotencyKey:randomUUID(),now})))
  const awarded=await prisma.userBadge.count({where:{badgeId:limited.id}})
  const charged=await prisma.pointLog.count({where:{userId:{in:contenders.map(u=>u.id)},action:'PHARMACY_DRAW_COST'}})
  console.log({awarded,charged,success:outcomes.filter(o=>o.status==='fulfilled').length,errors:[...new Set(outcomes.flatMap(o=>o.status==='rejected'?[o.reason.code]:[]))]})
  assert.equal(await prisma.pharmacyDraw.count({where:{campaignId:last.id}}),1);assert.equal(await prisma.pharmacyDuplicateInventory.count({where:{campaignId:last.id}}),0);assert.equal(await prisma.user.count({where:{id:{in:contenders.map(u=>u.id)},points:100}}),99);assert.equal(awarded,1);assert.equal(charged,1);assert.equal(outcomes.filter(o=>o.status==='fulfilled').length,1);assert.deepEqual(failures,[])
  }finally{await prisma.$disconnect()}
})

