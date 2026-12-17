import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Module from 'node:module'
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { PrismaClient } from '@prisma/client'

const url=process.env.FRAME_MARKET_DATABASE_URL
if(!url)throw new Error('FRAME_MARKET_DATABASE_URL must explicitly identify an isolated QA database')
const parsed=new URL(url)
if(!['127.0.0.1','localhost','mysql'].includes(parsed.hostname)||!/(qa|test)/i.test(parsed.pathname))throw new Error('REFUSING_NON_ISOLATED_DATABASE')
process.env.DATABASE_URL=url
function qaDDL(sql:string) {
  if(!/^(CREATE|DROP) TRIGGER qa_frame_/.test(sql))throw new Error('UNSAFE_QA_DDL')
  execFileSync(process.env.MYSQL_BINARY||'mysql',['--no-defaults','--protocol=TCP','--host='+parsed.hostname,'--port='+(parsed.port||'3306'),'--user='+decodeURIComponent(parsed.username),'--database='+parsed.pathname.slice(1),'--connect-timeout=5'],{input:'DELIMITER $$\n'+sql+'$$\nDELIMITER ;\n',env:{...process.env,MYSQL_PWD:decodeURIComponent(parsed.password)},stdio:['pipe','pipe','pipe']})
}
const db=new PrismaClient({datasourceUrl:url})
const now=new Date('2026-12-07T04:00:00Z'),suffix=randomUUID()

test('real MySQL avatar market financial transactions and recovery',async t=>{
 const {purchaseFrame}=await import('../lib/avatar-frame-market')
 const {settleFrameCreator}=await import('../lib/avatar-frame-settlement')
 const ids:string[]=[]
 const user=async(name:string,points=10000)=>{const u=await db.user.create({data:{username:`qa-${suffix}-${name}`,usernameNormalized:`qa-${suffix}-${name}`,nickname:name,passwordHash:'isolated-fixture',points,Profile:{create:{displayName:name}}}});ids.push(u.id);return u}
 const creator=await user('creator',0),buyer=await user('buyer')
 const rule=await db.frameMarketRule.create({data:{version:Math.floor(Date.now()/1000),enabled:true,effectiveAt:new Date(0),capEffectiveMonth:'2000-01',createdById:'isolated-test'}})
 const product=async(name:string,owner=creator)=>{
  const project=await db.studioProject.create({data:{userId:owner.id,toolSlug:'avatar-frame',title:name,data:{tool:'avatar-frame',version:1},visibility:'PRIVATE'}})
  const asset=await db.frameMarketAsset.create({data:{ownerId:owner.id,storageKey:`qa/${suffix}/${name}.png`,sha256:'0'.repeat(64),purpose:'FINAL',width:1024,height:1024,bytes:1024}})
  const submission=await db.frameSubmission.create({data:{projectId:project.id,creatorId:owner.id,version:1,finalAssetId:asset.id,name,description:'隔离账务夹具',copyrightDeclaration:'隔离测试',document:{tool:'avatar-frame',version:1},sourceAssetIds:[],status:'APPROVED'}})
  const frame=await db.avatarFrame.create({data:{name,imageUrl:'https://example.invalid/qa.png',avatarScale:0.8}})
  return db.frameMarketProduct.create({data:{projectId:project.id,avatarFrameId:frame.id,creatorId:owner.id,activeSubmissionId:submission.id}})
 }

 const snapshot=async()=>{
  const users=await db.user.findMany({where:{id:{in:ids}},select:{id:true,points:true}})
  const ledgers=await db.pointLog.findMany({where:{userId:{in:ids}}})
  const receipts=await db.frameMarketExchange.findMany({where:{buyerId:{in:ids}}})
  const earnings=await db.frameRevenueEntry.findMany({where:{Exchange:{buyerId:{in:ids}}}})
  const months=await db.frameRevenueMonth.findMany({where:{creatorId:{in:ids}}})
  const rights=await db.userAvatarFrame.findMany({where:{userId:{in:ids}}})
  const accounts=await db.frameRevenueAccount.findMany({where:{creatorId:{in:ids}}})
  const settlements=await db.frameRevenueSettlement.findMany({where:{creatorId:{in:ids}}})
  const notifications=await db.notification.findMany({where:{recipientId:{in:ids}},select:{id:true,recipientId:true,key:true,type:true}})
  return {users,ledgers,receipts,earnings,months,rights,accounts,settlements,notifications}
 }
 const evidence=process.env.FRAME_MARKET_EVIDENCE_PATH||'artifacts/beethoven-market/mysql-matrix.jsonl'
 mkdirSync(dirname(evidence),{recursive:true})
 const scenario=(name:string,action:()=>Promise<void>)=>t.test(name,async()=>{
  const before=await snapshot()
  try{
   await action()
   const after=await snapshot()
   for(const m of after.months){assert.equal(after.earnings.filter(e=>e.monthId===m.id).reduce((sum,e)=>sum+e.effectiveUnits,BigInt(0)),m.effectiveUnits);assert.ok(m.effectiveUnits<=m.capUnits)}
   for(const r of after.receipts){assert.equal(after.ledgers.find(l=>l.id===r.pointLogId)?.points,-r.amount);assert.equal(after.earnings.filter(e=>e.exchangeId===r.id).length,1)}
   appendFileSync(evidence,JSON.stringify({runId:suffix,name,result:'PASS',before,after},(_,v)=>typeof v==='bigint'?String(v):v)+'\n')
  }catch(error){appendFileSync(evidence,JSON.stringify({runId:suffix,name,result:'FAIL',before,after:await snapshot()},(_,v)=>typeof v==='bigint'?String(v):v)+'\n');throw error}
 })
 const p=await product('first-'+suffix)
 const requestKey=randomUUID()
 try{
  await scenario('74 fee debit, V1 ownership, exact pending income and same-key replay',async()=>{
    const first=await purchaseFrame({buyerId:buyer.id,productId:p.id,durationDays:30,requestKey},{db,clock:()=>now})
    assert.equal(first.exchange.amount,74);assert.equal(first.exchange.expiresAt.getTime(),now.getTime()+30*86400000)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:buyer.id}})).points,9926)
    assert.equal((await db.frameRevenueEntry.findUniqueOrThrow({where:{exchangeId:first.exchange.id}})).effectiveUnits,BigInt(1110))
    const replay=await purchaseFrame({buyerId:buyer.id,productId:p.id,durationDays:30,requestKey},{db,clock:()=>new Date(now.getTime()+86400000)})
    assert.equal(replay.duplicate,true);assert.equal(replay.exchange.id,first.exchange.id)
    await assert.rejects(purchaseFrame({buyerId:buyer.id,productId:p.id,durationDays:60,requestKey},{db,clock:()=>now}),/IDEMPOTENCY_CONFLICT/)
  })
  await scenario('unequip only the frame the buyer actually confirmed',async()=>{
    const {unequipAvatarFrame}=await import('../lib/avatar-frame-service')
    const owned=await db.userAvatarFrame.findFirstOrThrow({where:{userId:buyer.id,avatarFrameId:p.avatarFrameId}})
    await db.user.update({where:{id:buyer.id},data:{equippedAvatarFrameId:owned.id}})
    assert.equal(await unequipAvatarFrame(buyer.id,'stale-record'),false)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:buyer.id}})).equippedAvatarFrameId,owned.id)
    assert.equal(await unequipAvatarFrame(buyer.id,owned.id),true)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:buyer.id}})).equippedAvatarFrameId,null)
    assert.equal((await db.userAvatarFrame.findUniqueOrThrow({where:{id:owned.id}})).status,'ACTIVE')
  })
  await scenario('new keys and competing durations do not bypass active rights',async()=>{
    const outcomes=await Promise.allSettled([30,60].map(days=>purchaseFrame({buyerId:buyer.id,productId:p.id,durationDays:days as 30|60,requestKey:randomUUID()},{db,clock:()=>now})))
    assert.ok(outcomes.every(r=>r.status==='rejected'))
    assert.equal(await db.frameMarketExchange.count({where:{buyerId:buyer.id,productId:p.id}}),1)
    assert.equal(await db.pointLog.count({where:{userId:buyer.id,action:{in:['AVATAR_FRAME_PURCHASE','AVATAR_FRAME_RENEWAL']}}}),1)
  })
  await scenario('exact 72h renewal extends old expiry and immediately closes window',async()=>{
    const first=await db.frameMarketExchange.findFirstOrThrow({where:{buyerId:buyer.id,productId:p.id}})
    const boundary=new Date(first.expiresAt.getTime()-72*3600000)
    const renewed=await purchaseFrame({buyerId:buyer.id,productId:p.id,durationDays:60,requestKey:randomUUID()},{db,clock:()=>boundary})
    assert.equal(renewed.exchange.amount,127);assert.equal(renewed.exchange.expiresAt.getTime(),first.expiresAt.getTime()+60*86400000)
    assert.equal(await db.userAvatarFrame.count({where:{userId:buyer.id,avatarFrameId:p.avatarFrameId}}),1)
    await assert.rejects(purchaseFrame({buyerId:buyer.id,productId:p.id,durationDays:30,requestKey:randomUUID()},{db,clock:()=>boundary}),/RENEWAL_TOO_EARLY/)
  })
  await scenario('shared creator cap survives concurrent different products and buyers',async()=>{
    const a=await product('cap-a-'+suffix),b=await product('cap-b-'+suffix),x=await user('cap-x'),y=await user('cap-y')
    // Reach the boundary through a real funded purchase under an explicit QA price version;
    // do not fabricate a monthly aggregate that has no matching transaction/ledger/earnings.
    const historical=await product('prior-'+suffix),funded=await user('prior-funded',200000)
    await db.frameMarketRule.create({data:{version:rule.version+1,enabled:true,effectiveAt:new Date('2026-12-01T00:00:00Z'),capEffectiveMonth:'2000-01',createdById:'isolated-test',price30:124826}})
    await purchaseFrame({buyerId:funded.id,productId:historical.id,durationDays:30,requestKey:randomUUID()},{db,clock:()=>new Date('2026-12-01T01:00:00Z')})
    await db.frameMarketRule.create({data:{version:rule.version+2,enabled:true,effectiveAt:new Date('2026-12-02T00:00:00Z'),capEffectiveMonth:'2000-01',createdById:'isolated-test'}})
    assert.equal((await db.frameRevenueMonth.findUniqueOrThrow({where:{creatorId_month:{creatorId:creator.id,month:'2026-12'}}})).effectiveUnits,BigInt(1873500))
    const outcomes=await Promise.all([purchaseFrame({buyerId:x.id,productId:a.id,durationDays:30,requestKey:randomUUID()},{db,clock:()=>now}),purchaseFrame({buyerId:y.id,productId:b.id,durationDays:60,requestKey:randomUUID()},{db,clock:()=>now})])
    const entries=await db.frameRevenueEntry.findMany({where:{exchangeId:{in:outcomes.map(r=>r.exchange.id)}}})
    assert.equal(entries.reduce((s,e)=>s+e.effectiveUnits,BigInt(0)),BigInt(500))
    assert.equal((await db.frameRevenueMonth.findUniqueOrThrow({where:{creatorId_month:{creatorId:creator.id,month:'2026-12'}}})).effectiveUnits,BigInt(1874000))
    assert.equal((await db.user.findUniqueOrThrow({where:{id:x.id}})).points,9926)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:y.id}})).points,9873)
  })
  await scenario('weekly actual ledger credit and notification are idempotent across concurrent workers',async()=>{
    // Purchases above include December 7 and a later renewal; settle only the first closed week.
    const week=new Date('2026-12-06T16:00:00Z'),at=new Date('2026-12-13T16:10:00Z')
    await settleFrameCreator(creator.id,new Date('2026-11-29T16:00:00Z'),{db,clock:()=>at})
    const results=await Promise.all([settleFrameCreator(creator.id,week,{db,clock:()=>at}),settleFrameCreator(creator.id,week,{db,clock:()=>at})])
    assert.equal(results[0].run.id,results[1].run.id)
    assert.equal(results[0].run.paidPoints,2)
    const account=await db.frameRevenueAccount.findUniqueOrThrow({where:{creatorId:creator.id}})
    assert.equal(account.carryUnits,BigInt(0))
    assert.equal((await db.user.findUniqueOrThrow({where:{id:creator.id}})).points,1874)
    assert.equal(await db.pointLog.count({where:{userId:creator.id,action:'AVATAR_FRAME_CREATOR_SETTLEMENT'}}),2)
    assert.equal(await db.notification.count({where:{recipientId:creator.id,key:`avatar-frame-settlement:${results[0].run.id}`}}),1)
  })

  await scenario('database failure after debit rolls back all rights, ledgers, revenue and counts',async()=>{
    const fresh=await user('rollback'),item=await product('rollback-'+suffix),key=randomUUID(),trigger='qa_frame_revenue_failure'
    qaDDL(`CREATE TRIGGER ${trigger} BEFORE INSERT ON FrameRevenueEntry FOR EACH ROW BEGIN IF EXISTS(SELECT 1 FROM FrameMarketExchange x WHERE x.id=NEW.exchangeId AND x.buyerId='${fresh.id}') THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='QA_REVENUE_WRITE_FAILURE'; END IF; END`)
    try{await assert.rejects(purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:key},{db,clock:()=>now}),/QA_REVENUE_WRITE_FAILURE/)}finally{qaDDL(`DROP TRIGGER ${trigger}`)}
    assert.equal((await db.user.findUniqueOrThrow({where:{id:fresh.id}})).points,10000)
    assert.equal(await db.pointLog.count({where:{userId:fresh.id}}),0)
    assert.equal(await db.userAvatarFrame.count({where:{userId:fresh.id}}),0)
    assert.equal(await db.frameMarketExchange.count({where:{buyerId:fresh.id}}),0)
    assert.equal((await db.frameMarketProduct.findUniqueOrThrow({where:{id:item.id}})).saleCount,0)
    const retried=await purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:key},{db,clock:()=>now})
    assert.equal(retried.exchange.amount,74)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:fresh.id}})).points,9926)
  })
  await scenario('cross-month cap is independent without a reset task',async()=>{
    const fresh=await user('new-month'),item=await product('new-month-'+suffix)
    const sale=await purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:randomUUID()},{db,clock:()=>new Date('2027-01-01T00:00:00Z')})
    assert.equal((await db.frameRevenueEntry.findUniqueOrThrow({where:{exchangeId:sale.exchange.id}})).effectiveUnits,BigInt(1110))
    assert.equal((await db.frameRevenueMonth.findUniqueOrThrow({where:{creatorId_month:{creatorId:creator.id,month:'2026-12'}}})).effectiveUnits,BigInt(1874000))
  })
  await scenario('notification failure rolls settlement back and the same period safely recovers',async()=>{
    const author=await user('notify-author',0),fresh=await user('notify-buyer'),item=await product('notify-'+suffix,author)
    const sale=await purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:randomUUID()},{db,clock:()=>now})
    const week=new Date('2026-12-06T16:00:00Z'),at=new Date('2026-12-13T16:10:00Z'),trigger='qa_frame_notification_failure'
    qaDDL(`CREATE TRIGGER ${trigger} BEFORE INSERT ON Notification FOR EACH ROW BEGIN IF NEW.recipientId='${author.id}' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='QA_NOTIFICATION_WRITE_FAILURE'; END IF; END`)
    try{await assert.rejects(settleFrameCreator(author.id,week,{db,clock:()=>at}),/QA_NOTIFICATION_WRITE_FAILURE/)}finally{qaDDL(`DROP TRIGGER ${trigger}`)}
    assert.equal((await db.user.findUniqueOrThrow({where:{id:author.id}})).points,0)
    assert.equal(await db.pointLog.count({where:{userId:author.id}}),0)
    assert.equal((await db.frameRevenueEntry.findUniqueOrThrow({where:{exchangeId:sale.exchange.id}})).settlementId,null)
    const recovered=await settleFrameCreator(author.id,week,{db,clock:()=>at})
    assert.equal(recovered.run.paidPoints,1)
    assert.equal((await db.frameRevenueAccount.findUniqueOrThrow({where:{creatorId:author.id}})).carryUnits,BigInt(110))
    assert.equal(await db.notification.count({where:{recipientId:author.id,key:'avatar-frame-settlement:'+recovered.run.id}}),1)
  })
  await scenario('expired repurchase is not a renewal and retains the single V1 right',async()=>{
    const fresh=await user('expired'),item=await product('expired-'+suffix),key=randomUUID()
    const first=await purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:key},{db,clock:()=>now})
    const at=new Date(first.exchange.expiresAt.getTime()+1)
    const second=await purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:randomUUID()},{db,clock:()=>at})
    assert.equal(second.exchange.renewal,false);assert.equal(second.exchange.expiresAt.getTime(),at.getTime()+30*86400000)
    const right=await db.userAvatarFrame.findUniqueOrThrow({where:{id:second.exchange.ownershipId}})
    assert.equal(right.sourceType,'MARKET');assert.equal(second.exchange.ownershipId,first.exchange.ownershipId)
    assert.equal((await db.frameMarketProduct.findUniqueOrThrow({where:{id:item.id}})).renewalCount,0)
  })
  await scenario('orphaned debit business key cannot mint a second entitlement or revenue',async()=>{
    const fresh=await user('orphan'),item=await product('orphan-'+suffix),key=randomUUID(),before=(await db.user.findUniqueOrThrow({where:{id:fresh.id}})).points
    await db.$transaction(async tx=>{const {consumeRegistrationFee}=await import('../lib/registration-fee');await consumeRegistrationFee(tx,{userId:fresh.id,amount:74,action:'AVATAR_FRAME_PURCHASE',reason:'isolated corruption recovery fixture',businessKey:`avatar-frame-purchase:${fresh.id}:${key}`,now})})
    await assert.rejects(purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:key},{db,clock:()=>now}),/PURCHASE_LEDGER_RECONCILIATION_REQUIRED/)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:fresh.id}})).points,before-74)
    assert.equal(await db.frameMarketExchange.count({where:{buyerId:fresh.id}}),0)
    assert.equal(await db.userAvatarFrame.count({where:{userId:fresh.id}}),0)
    assert.equal((await db.frameMarketProduct.findUniqueOrThrow({where:{id:item.id}})).saleCount,0)
  })
  await scenario('collection renewal uses the effective configured window and closes after extension',async()=>{
    const fresh=await user('configured-window'),item=await product('window-'+suffix)
    const first=await purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:randomUUID()},{db,clock:()=>now})
    const at=new Date(first.exchange.expiresAt.getTime()-80*3600000)
    await db.frameMarketRule.create({data:{version:rule.version+3,enabled:true,effectiveAt:new Date(at.getTime()-1000),capEffectiveMonth:'2000-01',createdById:'isolated-test',renewalHours:96}})
    const {getAvatarFrameCollection}=await import('../lib/avatar-frame-service')
    const before=await getAvatarFrameCollection(fresh.id,at)
    assert.equal(before.items.find(row=>row.frameId===item.avatarFrameId)?.market?.canRenew,true)
    await purchaseFrame({buyerId:fresh.id,productId:item.id,durationDays:30,requestKey:randomUUID()},{db,clock:()=>at})
    const after=await getAvatarFrameCollection(fresh.id,at)
    assert.equal(after.items.find(row=>row.frameId===item.avatarFrameId)?.market?.canRenew,false)
    assert.equal(after.items.length,1)
  })
  await scenario('admin delist and placement edit preserve held entitlement, receipt and approved original', async () => {
    const owner = await user('replacement-owner', 0), holder = await user('replacement-holder'), shopper = await user('replacement-shopper')
    const item = await product('admin-replacement-' + suffix, owner)
    const first = await purchaseFrame({ buyerId: holder.id, productId: item.id, durationDays: 30, requestKey: randomUUID() }, { db, clock: () => now })
    const before = await db.frameSubmission.findUniqueOrThrow({ where: { id: item.activeSubmissionId }, include: { FinalAsset: true } })
    const previousReceipt = await db.frameMarketExchange.findUniqueOrThrow({ where: { id: first.exchange.id } })
    const previousRight = await db.userAvatarFrame.findUniqueOrThrow({ where: { id: first.exchange.ownershipId } })
    const loader = Module as unknown as { _load: (name: string, ...rest: unknown[]) => unknown }
    const previous = loader._load
    let permitted = false
    loader._load = function (name, ...rest) {
      if (name === '@/lib/prisma') return { prisma: db }
      if (name === '@/lib/security') return { rejectInvalidRequestOrigin: () => null, requireAdmin: async (permission: string) => {
        assert.equal(permission, 'avatar_frame_manage')
        return permitted ? { user: { id: buyer.id } } : { response: new Response(null, { status: 403 }) }
      } }
      if (name === '@/lib/tencent-cos') return { getCosUrl: (key: string) => 'https://example.invalid/' + key,
        deleteFromCos: () => assert.fail('published and submitted history must not be removed') }
      return previous.call(this, name, ...rest)
    }
    const { PATCH, DELETE } = await import('../app/api/admin/avatar-frames/[frameId]/route').finally(() => { loader._load = previous })
    const params = { params: Promise.resolve({ frameId: item.avatarFrameId }) }
    const send = (method: 'PATCH' | 'DELETE', data: object) => (method === 'PATCH' ? PATCH : DELETE)(
      new Request('https://example.invalid/admin', { method, body: JSON.stringify(data) }), params)
    assert.equal((await send('PATCH', { marketListed: false })).status, 403)
    permitted = true
    assert.equal((await send('PATCH', { marketListed: false })).status, 200)
    const staleCheckout = { buyerId: shopper.id, productId: item.id, durationDays: 30 as const, requestKey: randomUUID() }
    await assert.rejects(purchaseFrame(staleCheckout, { db, clock: () => now }), /PRODUCT_UNAVAILABLE/)
    const storageKey = 'avatar-frames/2026-12/' + randomUUID() + '.png'
    assert.equal((await send('PATCH', { storageKey, imageUrl: 'https://example.invalid/' + storageKey })).status, 409)
    assert.equal((await send('PATCH', { frameScale: 1.2 })).status, 200)
    assert.equal((await send('DELETE', { confirm: true })).status, 409)
    assert.deepEqual(await db.frameSubmission.findUniqueOrThrow({ where: { id: item.activeSubmissionId }, include: { FinalAsset: true } }), before)
    assert.deepEqual(await db.frameMarketExchange.findUniqueOrThrow({ where: { id: first.exchange.id } }), previousReceipt)
    assert.deepEqual(await db.userAvatarFrame.findUniqueOrThrow({ where: { id: previousRight.id } }), previousRight)
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: shopper.id } })).points, shopper.points)
    const rendered = await db.avatarFrame.findUniqueOrThrow({ where: { id: item.avatarFrameId } })
    assert.equal(rendered.frameScale, 1.2)
    assert.equal(rendered.status, 'ACTIVE')
  })
 }finally{await db.$disconnect()}
})
