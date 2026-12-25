import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const url = process.env.FRAME_SALARY_ISOLATED_DB_URL
if (url) {
  const parsed = new URL(url)
  assert.equal(parsed.protocol, 'mysql:')
  assert.equal(parsed.hostname, '127.0.0.1')
  assert.equal(parsed.pathname, '/frame_salary_v2_qa')
  assert.equal(parsed.port, '56189')
  process.env.DATABASE_URL=url
}

test('actual exchange snapshots 1.5% or 10% at the effective boundary and reports one settled payout over two months', {skip: !url}, async ()=>{
 const db=new PrismaClient({datasourceUrl:url!})
 const [{createFrameMarketRule,scheduleFrameCreatorCommissionV2},{purchaseFrame},{settleFrameCreator},
  {readFrameCreatorRevenueActual},{completedFrameRevenueWeek}] = await Promise.all([
  import('../lib/frame-market-admin'),import('../lib/avatar-frame-market'),import('../lib/avatar-frame-settlement'),
  import('../lib/avatar-frame-creator-income-actual'),import('../lib/avatar-frame-market-rules'),
 ])
 const {creatorIncomeReportFilters,readCreatorIncomeReport,creatorIncomeReportCsv}=await import('../lib/frame-creator-admin-income')
 const {creatorRevenueOverview}=await import('../lib/frame-creator-revenue-overview')
 const {initializeFrameSalaryEligibility}=await import('../lib/avatar-frame-creator-salary-eligibility')
 const {createFrameCreatorSalaryPolicy}=await import('../lib/avatar-frame-creator-salary-job')
 const {settleFrameCreatorSalarySnapshot}=await import('../lib/avatar-frame-creator-salary-settlement')
 let fixtureCoverage:Date|null=null
 let policyId:string|null=null
 const ids:string[]=[],ruleIds:string[]=[],tag='qa-commission-'+randomUUID()
 const user=async(label:string,points:number,role:'USER'|'SUPER_ADMIN'='USER')=>{
  const username=tag+'-'+label
  const row=await db.user.create({data:{username,usernameNormalized:username,nickname:label,passwordHash:'fixture-only',role,points}})
  ids.push(row.id)
  return row
 }
 try{
  const admin=await user('admin',0,'SUPER_ADMIN'),creator=await user('creator',0),oldBuyer=await user('before',500),newBuyer=await user('after',500)
  const project=await db.studioProject.create({data:{userId:creator.id,toolSlug:'avatar-frame',title:'QA frame',data:{}}})
  const asset=await db.frameMarketAsset.create({data:{ownerId:creator.id,storageKey:'qa/'+tag+'.png',sha256:'0'.repeat(64),purpose:'FINAL',width:512,height:512,bytes:1024}})
  const submission=await db.frameSubmission.create({data:{projectId:project.id,creatorId:creator.id,version:1,finalAssetId:asset.id,name:'QA frame',description:'isolated',copyrightDeclaration:'isolated',document:{},sourceAssetIds:[],status:'APPROVED'}})
  const frame=await db.avatarFrame.create({data:{name:tag,imageUrl:'https://example.invalid/qa.png'}})
  const product=await db.frameMarketProduct.create({data:{projectId:project.id,creatorId:creator.id,avatarFrameId:frame.id,activeSubmissionId:submission.id}})
  const latest=await db.frameMarketRule.findFirst({orderBy:{version:'desc'}})
  const before=new Date('2030-01-31T15:59:59.999Z'),effective=new Date('2030-01-31T16:00:00.000Z')
  const old=await createFrameMarketRule(admin.id,{expectedVersion:latest?.version??0,enabled:true,price30:74,price60:127,renewalHours:72,
    effectiveAt:'2030-01-29T16:00:00.000Z',monthlyCapUnits:'1874000',revenueBasisPoints:150,requestKey:randomUUID()},new Date('2030-01-20T00:00:00Z'))
  ruleIds.push(old.id)
  const newRuleInput={expectedVersion:old.version,effectiveAt:effective.toISOString(),requestKey:randomUUID()}
  const current=await scheduleFrameCreatorCommissionV2(admin.id,newRuleInput,before)
  ruleIds.push(current.id)
  assert.equal((await scheduleFrameCreatorCommissionV2(admin.id,newRuleInput,effective)).id,current.id)
  assert.deepEqual([current.revenueBasisPoints,current.price30,current.price60,current.monthlyCapUnits],[1000,74,127,old.monthlyCapUnits])
  const oldInput={buyerId:oldBuyer.id,productId:product.id,durationDays:30 as const,requestKey:randomUUID(),expectedRuleVersion:old.version}
  const first=await purchaseFrame(oldInput,{db,clock:()=>before})
  await assert.rejects(purchaseFrame({...oldInput,buyerId:newBuyer.id,requestKey:randomUUID()},{db,clock:()=>effective}),/PRICE_RULE_CHANGED_RECONFIRM/)
  const second=await purchaseFrame({...oldInput,buyerId:newBuyer.id,requestKey:randomUUID(),expectedRuleVersion:current.version},{db,clock:()=>effective})
  const replay=await purchaseFrame(oldInput,{db,clock:()=>effective})
  assert.equal(replay.exchange.id,first.exchange.id)
  assert.equal(first.exchange.ruleId,old.id)
  assert.equal(second.exchange.ruleId,current.id)
  assert.equal(await db.pointLog.count({where:{userId:{in:[oldBuyer.id,newBuyer.id]},points:-74}}),2)
  const entries=await db.frameRevenueEntry.findMany({where:{exchangeId:{in:[first.exchange.id,second.exchange.id]}},orderBy:{earnedAt:'asc'},include:{Month:true}})
  assert.deepEqual(entries.map(row=>[row.theoreticalUnits,row.effectiveUnits,row.Month.month]),[[BigInt(1110),BigInt(1110),'2030-01'],[BigInt(7400),BigInt(7400),'2030-02']])
  assert.equal(entries[0].weekStart.getTime(),entries[1].weekStart.getTime())
  const payday = new Date(entries[0].weekStart.getTime()+7*86400000+10*60000)
  assert.equal(completedFrameRevenueWeek(payday).start.getTime(),entries[0].weekStart.getTime())
  const settled=await settleFrameCreator(creator.id,entries[0].weekStart,{db,clock:()=>payday})
  assert.equal(settled.run.paidPoints,8)
  assert.equal(settled.run.carryAfter,BigInt(510))
  const january=await readFrameCreatorRevenueActual(db,creator.id,'2030-01',payday)
  const february=await readFrameCreatorRevenueActual(db,creator.id,'2030-02',payday)
  assert.deepEqual([january.monthCommissionPaid,february.monthCommissionPaid,january.validWorks],['1','7',1])
  const {creatorFrameRevenue}=await import('../lib/frame-creator-revenue')
  const workView=await creatorFrameRevenue(creator.id,{month:'2030-01',productId:product.id},payday)
  assert.deepEqual(workView.products.map(p=>[p.name,p.sales,p.monthExchanges,p.monthCommission,p.lifetimeCommission]),
   [[frame.name,2,1,'1.110','8.510']])
  assert.equal(workView.entries.length,1)
  assert.equal(workView.entries[0].exchangeId,first.exchange.id)
  assert.equal((await creatorFrameRevenue(oldBuyer.id,{month:'2030-01',productId:product.id},payday)).entries.length,0)
  assert.equal(await db.pointLog.count({where:{userId:creator.id,points:8}}),1)
  const q=new URLSearchParams({kind:'commission',creator:String(creator.uid),productId:product.id,from:'2030-01-31',through:'2030-02-01',format:'csv'})
  const report=await readCreatorIncomeReport(db,creatorIncomeReportFilters(q,payday))
  assert.equal(report.count,2)
  assert.deepEqual(report.rows.map(row=>[row.month,row.basisPoints,row.paid,row.status]),[['2030-02',1000,'7','SETTLED'],['2030-01',150,'1','SETTLED']])
  assert.equal(report.rows.every(row=>row.pointLogId===settled.run.pointLogId),true)
  assert.match(creatorIncomeReportCsv(report.rows),/兑换订单ID/)
  assert.match(creatorIncomeReportCsv([{...report.rows[0],nickname:'=malicious()'}]),/"'=malicious\(\)"/)
  assert.throws(()=>creatorIncomeReportFilters(new URLSearchParams({from:'2030-02-30',through:'2030-03-01'}),payday),/INVALID_CREATOR_INCOME_DATES/)
  assert.equal((await db.frameSalaryEligibilityTracking.findUniqueOrThrow({where:{id:1}})).coveredFrom,null)
  assert.equal(await db.frameCreatorSalaryPolicy.count(),0)
  const coverage=await initializeFrameSalaryEligibility(db)
  assert.equal(coverage.initialized,true)
  fixtureCoverage=coverage.coveredFrom
  const naturalWeek=completedFrameRevenueWeek(payday).end
  const policy=await createFrameCreatorSalaryPolicy(admin.id,{enabled:true,payoutMinute:10,tier1Count:1,tier1Points:27,
   tier2Count:3,tier2Points:74,tier3Count:7,tier3Points:127,expectedVersion:0,effectiveWeekStart:naturalWeek.toISOString()},db,new Date(naturalWeek.getTime()-1))
  policyId=policy.id
  const salary=await settleFrameCreatorSalarySnapshot({creatorId:creator.id,weekStart:entries[0].weekStart,activationWeekStart:entries[0].weekStart,eligibleProjectCount:1},{db,clock:()=>payday})
  assert.equal(salary.run.paidPoints,27)
  const overview=await creatorRevenueOverview(db,payday,true)
  assert.equal(overview.active,true)
  assert.deepEqual([overview.creatorCount,overview.tiers[0].count,overview.expectedWeeklySalary,overview.actualWeeklySalary,overview.monthSalaryPaid,overview.monthCommissionPaid,overview.monthTotalPaid,overview.reconcileCount],
   [1,1,'27','27','27','7','34',0])
 }finally{
  if(policyId)await db.frameCreatorSalaryPolicy.delete({where:{id:policyId}})
  if(fixtureCoverage){
   await db.frameSalaryEligibilityEvent.deleteMany({where:{effectiveAt:fixtureCoverage}})
   await db.frameSalaryEligibilityTracking.updateMany({where:{id:1,coveredFrom:fixtureCoverage},data:{coveredFrom:null}})
  }
  if(ids.length){
   const products=await db.frameMarketProduct.findMany({where:{creatorId:{in:ids}},select:{id:true,avatarFrameId:true}})
   await db.frameRevenueEntry.deleteMany({where:{Month:{creatorId:{in:ids}}}})
   await db.frameMarketExchange.deleteMany({where:{buyerId:{in:ids}}})
   await db.frameRevenueSettlement.deleteMany({where:{creatorId:{in:ids}}})
   await db.frameCreatorWeeklySalary.deleteMany({where:{creatorId:{in:ids}}})
   await db.frameRevenueMonth.deleteMany({where:{creatorId:{in:ids}}})
   await db.frameRevenueAccount.deleteMany({where:{creatorId:{in:ids}}})
   await db.userAvatarFrame.deleteMany({where:{userId:{in:ids}}})
   await db.frameMarketProduct.deleteMany({where:{id:{in:products.map(p=>p.id)}}})
   await db.avatarFrame.deleteMany({where:{id:{in:products.map(p=>p.avatarFrameId)}}})
   await db.adminActionLog.deleteMany({where:{adminId:{in:ids}}})
   await db.frameSubmission.deleteMany({where:{creatorId:{in:ids}}})
   await db.frameMarketAsset.deleteMany({where:{ownerId:{in:ids}}})
   await db.studioProject.deleteMany({where:{userId:{in:ids}}})
   await db.notification.deleteMany({where:{recipientId:{in:ids}}})
   await db.pointLog.deleteMany({where:{userId:{in:ids}}})
   await db.frameMarketRule.deleteMany({where:{id:{in:ruleIds}}})
   await db.user.deleteMany({where:{id:{in:ids}}})
  }
  await db.$disconnect()
 }
})
