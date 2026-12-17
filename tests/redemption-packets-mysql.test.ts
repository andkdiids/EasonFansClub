import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'

const url=process.env.REDEMPTION_QA_DATABASE_URL
if(url){
 const parsed=new URL(url)
 assert.ok(['127.0.0.1','localhost'].includes(parsed.hostname) && /(?:^|_)qa$/.test(parsed.pathname),'Refusing non-isolated MySQL')
 process.env.DATABASE_URL=url
 process.env.REDEMPTION_PACKET_SECRET='packet-ci-secret-not-for-serving'
}
const client=new PrismaClient(url?{datasources:{db:{url}}}:undefined)
let svc:typeof import('../lib/redemption-packets')
const users:string[]=[]
const packets:string[]=[]
async function user(){
 const key='packet-qa-'+randomUUID()
 const u=await client.user.create({data:{username:key,usernameNormalized:key,nickname:key,passwordHash:'qa-only',points:0,status:'ACTIVE'},select:{id:true,uid:true}})
 users.push(u.id)
 return u
}
before(async()=>{if(url)svc=await import('../lib/redemption-packets')})
after(async()=>{
 if(url){
  await client.redemptionPacketFailure.deleteMany({where:{packetId:{in:packets}}})
  await client.redemptionPacketClaim.deleteMany({where:{packetId:{in:packets}}})
  await client.redemptionPacketEligibleUser.deleteMany({where:{packetId:{in:packets}}})
  await client.redemptionPacketCode.deleteMany({where:{packetId:{in:packets}}})
  await client.redemptionPacket.deleteMany({where:{id:{in:packets}}})
  await client.pointLog.deleteMany({where:{userId:{in:users}}})
  await client.user.deleteMany({where:{id:{in:users}}})
 }
 await client.$disconnect()
})

test('real MySQL serializes packet claims, budgets, and same-key replays', {skip:!url}, async()=>{
 const operator=await user()
 const people=await Promise.all(Array.from({length:14},()=>user()))
 const password='新年A-'+randomUUID()
 const packet=await svc.createPacket(operator.id,{name:'QA',password,startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),totalSlots:8,publish:true,showClaims:true,reward:{type:'RANDOM_POINTS',budget:54,min:3,max:11}})
 packets.push(packet.id)
 assert.equal((await svc.lookupPacket(people[0].id,'  '+password+'  ')).remaining,8)
 await assert.rejects(svc.lookupPacket(people[0].id,password.replace('A','a')),/口令/)
 const attempts=people.map(u=>({u,key:randomUUID()}))
 const results=await Promise.allSettled(attempts.map(a=>svc.claimPacket(a.u.id,password,a.key)))
 const success=results.flatMap((r,i)=>r.status==='fulfilled'?[{...r.value,...attempts[i]}]:[])
 assert.equal(success.length,8)
 assert.equal(success.filter(row=>row.packetStatus==='SOLD_OUT').length,1)
 const details=await svc.readPacketClaimDetails(people[0].id,password,null)
 assert.equal(details.status,'SOLD_OUT')
 assert.equal(details.records.length,8)
 assert.ok(details.records.every(row=>typeof row.nickname==='string' && !('userId' in row) && !('requestKey' in row)))
 assert.equal(details.luckyWinner?.pointsAmount,Math.max(...success.map(row=>row.pointsAmount)))
 assert.equal(details.luckySlot,Math.min(...details.records.filter(row=>row.pointsAmount===details.luckyWinner?.pointsAmount).map(row=>row.slot)))
 assert.equal((await svc.readPacketClaimDetails(people[0].id,password,4)).records.length,3)
 assert.equal(success.reduce((sum,r)=>sum+r.pointsAmount,0),54)
 assert.ok(success.every(r=>r.pointsAmount>=3&&r.pointsAmount<=11))
 assert.equal((await client.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})).remainingBudget,0)
 const winner=success[0]
 const ownDetails=await svc.readOwnedPacketClaimDetails(winner.u.id,winner.id,null)
 assert.equal(ownDetails.name,'QA')
 assert.equal(ownDetails.records[0].isSelf,true)
 await assert.rejects(svc.readOwnedPacketClaimDetails(people.find(p=>p.id!==winner.u.id)!.id,winner.id,null),/领取记录不存在/)
 const repeated=await Promise.all(Array.from({length:3},()=>svc.claimPacket(winner.u.id,password,winner.key)))
 assert.ok(repeated.every(r=>r.id===winner.id&&r.pointsAmount===winner.pointsAmount))
 const logs=await client.pointLog.findMany({where:{userId:{in:people.map(u=>u.id)}},select:{points:true,businessKey:true,reason:true}})
 assert.equal(logs.length,8)
 assert.equal(logs.reduce((sum,l)=>sum+l.points,0),54)
 assert.ok(logs.every(l=>l.businessKey?.startsWith('redemption:packet-') && l.reason === '口令红包：QA'))
})

test('real MySQL preserves private ACL, configurable per-user cap and unspent budget', {skip:!url}, async()=>{
 const operator=await user(), allowed=await user(), denied=await user()
 const password='限量-'+randomUUID()
 const packet=await svc.createPacket(operator.id,{name:'QA private',password,startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),totalSlots:5,perUser:2,publish:true,publicClaim:false,eligibleUids:[allowed.uid],allowEarlyEnd:true,reward:{type:'POINTS',points:7}})
 packets.push(packet.id)
 await assert.rejects(svc.lookupPacket(denied.id,password),/资格/)
 await assert.rejects(svc.readPacketClaimDetails(denied.id,password,null),/资格/)
 await assert.rejects(svc.claimPacket(denied.id,password,randomUUID()),/资格/)
 const decisions=await Promise.allSettled(Array.from({length:4},()=>svc.claimPacket(allowed.id,password,randomUUID())))
 assert.equal(decisions.filter(d=>d.status==='fulfilled').length,2)
 await svc.transitionPacket(operator.id,packet.id,'END')
 const row=await client.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})
 const hidden=await svc.readPacketClaimDetails(allowed.id,password,null)
 assert.equal(hidden.showClaims,false)
 assert.deepEqual(hidden.records,[])
 assert.equal(hidden.luckyWinner,null)
 assert.equal(row.remainingBudget,21)
 assert.equal(row.claimedSlots,2)
 assert.equal((await svc.packetHistory(allowed.id)).length,2)
 assert.equal((await client.user.findUniqueOrThrow({where:{id:allowed.id}})).points,14)
 await client.user.update({where:{id:allowed.id},data:{nickname:'=1+1'}})
 const csv=await new Response(await svc.exportPacketRecords(operator.id,packet.id)).text()
 assert.ok(csv.includes('领取时间（UTC）'))
 assert.equal(csv.trim().split('\r\n').length,3)
 assert.ok(csv.includes(String.fromCharCode(34,39) + '=1+1' + String.fromCharCode(34)), 'export escapes formula-looking names')
})


test('disabled fixed reward cannot consume slots, failure counts dedupe, recovery restores same key', {skip:!url},async()=>{
 const operator=await user(), claimant=await user()
 const password='复核-'+randomUUID(), key=randomUUID()
 const badge=await client.badge.create({data:{name:'QA packet badge',slug:'packet-'+randomUUID(),code:'PACKET_'+randomUUID(),description:'isolated'}})
 try {
  const packet=await svc.createPacket(operator.id,{name:'actual badge & points',password,startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),totalSlots:1,publish:true,showClaims:true,reward:{type:'BADGE_AND_POINTS',badgeId:badge.id,points:5}})
  packets.push(packet.id)
  await client.badge.update({where:{id:badge.id},data:{isEnabled:false}})
  await assert.rejects(svc.claimPacket(claimant.id,password,key))
  await assert.rejects(svc.claimPacket(claimant.id,password,key))
  const before=await svc.adminPacketRecords(packet.id)
  assert.equal(before.failedCount,1)
  assert.equal(before.count,0)
  assert.equal(before.packet.remainingBudget,5)
  assert.equal((await client.user.findUniqueOrThrow({where:{id:claimant.id}})).points,0)
  await client.badge.update({where:{id:badge.id},data:{isEnabled:true}})
  const result=await svc.claimPacket(claimant.id,password,key)
  assert.equal(result.pointsAmount,5)
  assert.equal((await svc.adminPacketRecords(packet.id)).failedCount,0)
  assert.equal((await svc.lookupPacket(claimant.id,password)).recentClaims.length,1)
  assert.ok(await client.userBadge.findFirst({where:{userId:claimant.id,badgeId:badge.id}}))
 }finally{
  await client.userBadgeSource.deleteMany({where:{userId:claimant.id,badgeId:badge.id}})
  await client.userBadge.deleteMany({where:{userId:claimant.id,badgeId:badge.id}})
  await client.badge.delete({where:{id:badge.id}})
 }
})


test('packet avatar frame preserves configured snapshot; Shun bundle records every inventory entry', {skip:!url}, async()=>{
 const operator=await user(), claimant=await user()
 const password='头像-'+randomUUID()
 const frame=await client.avatarFrame.create({data:{name:'QA packet frame',imageUrl:'/qa-frame.png',defaultValidityType:'DAYS',defaultValidityDays:7,
   officialOffer:{rotation:'ALL',mode:'REDEMPTION_CODE',visible:false,enabled:true,eligibility:{},claims:{},conditions:[]}}})
 const base={startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),totalSlots:1,publish:true}
 try{
  const packet=await svc.createPacket(operator.id,{...base,name:'QA frame',password,reward:{type:'AVATAR_FRAME',frameId:frame.id}})
  packets.push(packet.id)
  await client.avatarFrame.update({where:{id:frame.id},data:{defaultValidityDays:30}})
  const receipt=await svc.claimPacket(claimant.id,password,randomUUID())
  const holding=await client.userAvatarFrame.findFirstOrThrow({where:{userId:claimant.id,avatarFrameId:frame.id}})
  assert.equal(holding.sourceType,'REDEMPTION_CODE')
  assert.equal(holding.expiresAt?.getTime(),holding.grantedAt.getTime()+7*86400000)
  assert.ok(JSON.stringify((await svc.adminPacketRecords(packet.id)).rows[0].journal).includes(receipt.id))
 }finally{
  await client.userAvatarFrame.deleteMany({where:{userId:claimant.id,avatarFrameId:frame.id}})
  await client.avatarFrame.delete({where:{id:frame.id}})
 }
 const config=await client.shunItemConfigVersion.create({data:{enabled:true,createdBy:operator.id,rules:{},definitions:{create:{
   code:'EXTRA_ATTEMPT',name:'QA shun',description:'fixture',icon:'icon',rarity:'NORMAL',enabled:true,weight:1,
 }}}})
 try{
  process.env.SHUN_ITEMS_ENABLED='true'
  const secret='道具-'+randomUUID()
  await assert.rejects(svc.createPacket(operator.id,{...base,name:'blocked exclusive',password:secret,reward:{type:'SHUN_ITEM',code:'GUESS_AFFECTION',quantity:1}}))
  const packet=await svc.createPacket(operator.id,{...base,name:'QA shun bundle',password:secret,reward:{type:'SHUN_ITEM',code:'EXTRA_ATTEMPT',quantity:2}})
  packets.push(packet.id)
  const key=randomUUID()
  const [one,two]=await Promise.all([svc.claimPacket(claimant.id,secret,key),svc.claimPacket(claimant.id,secret,key)])
  assert.equal(one.id,two.id)
  assert.equal((await client.shunItemInventory.findUniqueOrThrow({where:{userId_code:{userId:claimant.id,code:'EXTRA_ATTEMPT'}}})).available,2)
  const entries=await client.shunItemEntry.findMany({where:{userId:claimant.id,configVersion:config.version}})
  assert.equal(entries.length,2)
  const summary=(await svc.adminPacketRecords(packet.id)).rows[0].journal as {shunEntryIds:string[]}
  assert.deepEqual(summary.shunEntryIds.slice().sort(),entries.map(e=>e.id).sort())
 }finally{
  await client.shunItemEntry.deleteMany({where:{userId:claimant.id,configVersion:config.version}})
  await client.shunItemInventory.deleteMany({where:{userId:claimant.id}})
  await client.shunItemDefinition.deleteMany({where:{version:config.version}})
  await client.shunItemConfigVersion.delete({where:{version:config.version}})
 }
})

test('mixed badge packet crowns its actual badge slot and converts a duplicate to exactly 74, without touching ordinary draws', {skip:!url}, async()=>{
 const operator=await user()
 for(const alreadyOwned of [false,true]){
  const winner=await user(), other=await user(), third=await user()
  const key='packet-mixed-badge-'+randomUUID()
  const badge=await client.badge.create({data:{name:key,code:key,slug:key,isActive:true,isEnabled:true}})
  try{
   if(alreadyOwned){
    const {grantBadgeWithTransaction}=await import('../lib/badge-service')
    await client.$transaction(tx=>grantBadgeWithTransaction(tx,{userId:winner.id,badgeId:badge.id,sourceType:'REDEMPTION_CODE',grantKey:key,availabilityMode:'ADMIN_MANUAL'}))
   }
   const password='QA-mixed-'+randomUUID()
   const packet=await svc.createPacket(operator.id,{name:'QA mixed',password,startsAt:new Date(Date.now()-10000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),totalSlots:3,publish:true,showClaims:true,reward:{type:'MIXED_BADGE',badgeId:badge.id,budget:18,min:8,max:10}})
   packets.push(packet.id)
   const stored=await client.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})
   const generated=stored.fixedReward as {type:string;badgeSlot:number;min:number;max:number;badge:{type:'BADGE';badgeId:string;badgeName:string;badgeIconUrl:string|null;pointsAmount:number}}
   assert.ok(generated.badgeSlot>=1&&generated.badgeSlot<=3)
   // Force both ends only in the isolated fixture, so before/after budgets always run.
   const slot=alreadyOwned?3:1
   await client.redemptionPacket.update({where:{id:packet.id},data:{fixedReward:{...generated,badgeSlot:slot}}})
   assert.equal(stored.minimumPoints,0,'older binaries must not treat mixed as points-only')
   assert.equal(stored.totalBudget,92)
   assert.ok(!('fixedReward' in await svc.lookupPacket(winner.id,password)))
   assert.equal((await svc.readPacketClaimDetails(winner.id,password,null)).luckyWinner,null)
   const claimKey=randomUUID()
   const members=[other,third]
   members.splice(slot-1,0,winner)
   let winnerReceipt=''
   for(const member of members){
    if(member.id!==winner.id){const r=await svc.claimPacket(member.id,password,randomUUID());assert.ok(r.pointsAmount>=8&&r.pointsAmount<=10);continue}
    const replay=await Promise.all([svc.claimPacket(winner.id,password,claimKey),svc.claimPacket(winner.id,password,claimKey)])
    winnerReceipt=replay[0].id
    assert.equal(winnerReceipt,replay[1].id)
    assert.equal(replay[0].pointsAmount,alreadyOwned?74:0)
    const view=await svc.readPacketClaimDetails(winner.id,password,null)
    assert.equal(view.luckySlot,slot)
    assert.equal(view.luckyWinner?.nickname,(await client.user.findUniqueOrThrow({where:{id:winner.id}})).nickname)
    assert.ok(view.luckyWinner && 'badgeConverted' in view.luckyWinner && view.luckyWinner.badgeConverted===alreadyOwned)
   }
   assert.equal((await client.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})).remainingBudget,alreadyOwned?0:74)
   assert.equal(await client.userBadge.count({where:{badgeId:badge.id,userId:winner.id}}),1)
   assert.equal(await client.pointLog.count({where:{userId:winner.id,businessKey:'redemption:packet-'+winnerReceipt}}),alreadyOwned?1:0)
   assert.equal((await client.user.findUniqueOrThrow({where:{id:winner.id}})).points,alreadyOwned?74:0)
   const result=await svc.readPacketClaimDetails(other.id,password,null)
   assert.equal(result.luckySlot,slot,'badge recipient ranks above points winners')
   assert.equal(result.records.filter(row=>'badgeName' in row).length,1)
   const ranked=await svc.readPacketClaimDetails(other.id,password,null,null)
   assert.equal(ranked.records[1].slot,slot)
   assert.equal(ranked.records[1].badgeName,badge.name)
   assert.equal(ranked.records[1].badgeConverted,alreadyOwned)
  }finally{
   await client.badge.delete({where:{id:badge.id}})
  }
 }
})

test('personalized claim list pins self and lucky winner, then unblocked mutual friends, without duplicate pages', {skip:!url}, async()=>{
 const operator=await user()
 const people=await Promise.all(Array.from({length:24},()=>user()))
 const password='QA-personal-'+randomUUID()
 const packet=await svc.createPacket(operator.id,{name:'QA personal',password,startsAt:new Date(Date.now()-10000).toISOString(),endsAt:new Date(Date.now()+3600000).toISOString(),totalSlots:24,publish:true,showClaims:true,reward:{type:'RANDOM_POINTS',budget:96,min:2,max:6}})
 packets.push(packet.id)
 const rounds=await Promise.allSettled(people.map(person=>svc.claimPacket(person.id,password,randomUUID())))
 const failures=rounds.flatMap(result=>result.status==='rejected'?[result.reason]:[])
 assert.deepEqual(failures,[], 'all queued claims must settle before isolated cleanup')
 const data=await client.redemptionPacketClaim.findMany({where:{packetId:packet.id},orderBy:[{pointsAmount:'desc'},{slot:'asc'}]})
 const [winner,viewer,friend,blocked]=data
 await client.friendFollow.createMany({data:[{followerId:viewer.userId,followedId:friend.userId},{followerId:friend.userId,followedId:viewer.userId},{followerId:viewer.userId,followedId:blocked.userId},{followerId:blocked.userId,followedId:viewer.userId}]})
 await client.block.create({data:{blockerId:blocked.userId,blockedId:viewer.userId}})
 const first=await svc.readPacketClaimDetails(viewer.userId,password,null,null)
 assert.equal(first.records.length,20)
 assert.deepEqual(first.records.slice(0,3).map(x=>x.slot),[viewer.slot,winner.slot,friend.slot])
 assert.equal(first.records[0].isSelf,true)
 assert.equal(first.records[2].isFriend,true)
 assert.equal(first.luckySlot,winner.slot)
 assert.ok(first.nextCursor)
 assert.ok(first.records.every(r=>!('userId' in r) && !('priorityKey' in r)))
 await assert.rejects(svc.readPacketClaimDetails(friend.userId,password,null,first.nextCursor),/重新打开/)
 await assert.rejects(svc.readPacketClaimDetails(viewer.userId,password,null,first.nextCursor+'1'),/重新打开/)
 const second=await svc.readPacketClaimDetails(viewer.userId,password,null,first.nextCursor)
 const all=[...first.records,...second.records]
 assert.equal(second.records.length,4)
 assert.equal(new Set(all.map(x=>x.slot)).size,24)
 assert.equal(all.find(x=>x.slot===blocked.slot)?.isFriend,false)
 const same=await svc.readPacketClaimDetails(winner.userId,password,null,null)
 assert.equal(same.records[0].slot,winner.slot)
 assert.equal(same.records.filter(x=>x.slot===winner.slot).length,1)
 assert.equal(same.records[0].isSelf,true)
})

test('new no-expiry mode and presentation edits preserve the original financial snapshot', {skip:!url}, async()=>{
 const operator=await user(), viewer=await user()
 const password='presentation-'+randomUUID()
 const packet=await svc.createPacket(operator.id,{name:'原祝福',password,expiryMode:'UNTIL_SOLD_OUT',totalSlots:2,publish:true,blessing:'旧祝福',reward:{type:'RANDOM_POINTS',budget:18,min:8,max:10}})
 packets.push(packet.id)
 assert.equal(packet.endsAt,null)
 const first=await svc.claimPacket(viewer.id,password,randomUUID())
 await svc.editPacketPresentation(operator.id,packet.id,{name:'新红包',blessing:'新祝福',description:'说明',theme:'CHAMPAGNE',totalSlots:999,reward:{type:'POINTS',points:999},password:'not-applied'})
 const row=await client.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})
 const detail=await svc.readOwnedPacketClaimDetails(viewer.id,first.id,null)
 assert.equal(detail.blessing,'新祝福')
 assert.equal(detail.theme,'CHAMPAGNE')
 assert.equal(detail.endsAt,null)
 assert.equal(row.totalSlots,2)
 assert.equal(row.totalBudget,18)
 assert.equal(row.claimedSlots,1)
 assert.equal(row.remainingBudget,18-first.pointsAmount)
 await assert.rejects(svc.lookupPacket(viewer.id,'not-applied'),/口令/)
})

test('rolling back to the older draw then upgrading reshuffles only the still-funded shares', {skip:!url}, async()=>{
 const operator=await user(), first=await user(), second=await user(), third=await user()
 const password='rollback-'+randomUUID()
 const packet=await svc.createPacket(operator.id,{name:'QA rollback',password,expiryMode:'UNTIL_SOLD_OUT',totalSlots:3,publish:true,reward:{type:'RANDOM_POINTS',budget:12,min:1,max:10}})
 packets.push(packet.id)
 // Exercise the actual rollback-compatible draw of the older path, without
 // replacing its success records, balances, or historical ledger entries.
 await client.redemptionPacket.update({where:{id:packet.id},data:{fixedReward:Prisma.DbNull}})
 const firstKey=randomUUID()
 const firstGrant=await svc.claimPacket(first.id,password,firstKey)
 const otherFirst=firstGrant.pointsAmount===1?2:1
 const otherThird=11-otherFirst
 await client.redemptionPacketDistribution.update({where:{packetId:packet.id},data:{amounts:[[12,otherFirst],[12-otherFirst,1],[11-otherFirst,otherThird]]}})
 await client.redemptionPacket.update({where:{id:packet.id},data:{fixedReward:{type:'RANDOM_POINTS',distributionVersion:1}}})
 const [two,three]=await Promise.all([svc.claimPacket(second.id,password,randomUUID()),svc.claimPacket(third.id,password,randomUUID())])
 const row=await client.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})
 assert.equal(row.remainingBudget,0)
 assert.equal(row.claimedSlots,3)
 assert.equal((row.fixedReward as {distributionStart?:number}).distributionStart,1)
 assert.equal(two.pointsAmount+three.pointsAmount+firstGrant.pointsAmount,12)
 assert.deepEqual((await svc.claimPacket(first.id,password,firstKey)).pointsAmount,firstGrant.pointsAmount)
 const ledger=await client.pointLog.findMany({where:{userId:{in:[first.id,second.id,third.id]},businessKey:{startsWith:'redemption:packet-'}}})
 assert.equal(ledger.length,3)
 assert.equal(ledger.reduce((sum,log)=>sum+log.points,0),12)
})

test('P0 early end serializes against claims and keeps previously granted amounts and budget', {skip:!url}, async()=>{
 const operator=await user()
 const [first,racer,late]=await Promise.all([user(),user(),user()])
 const password='early-end-'+randomUUID()
 const packet=await svc.createPacket(operator.id,{name:'early end QA',password,expiryMode:'UNTIL_SOLD_OUT',totalSlots:5,publish:true,reward:{type:'POINTS',points:8}})
 packets.push(packet.id)
 const requestKey=randomUUID()
 const receipt=await svc.claimPacket(first.id,password,requestKey)
 assert.equal(receipt.pointsAmount,8)
 const operations=await Promise.allSettled([svc.claimPacket(racer.id,password,randomUUID()),svc.transitionPacket(operator.id,packet.id,'END')])
 const closing=operations[1]
 assert.ok(closing.status==='fulfilled',String(closing.status==='rejected'?closing.reason:''))
 const ended=closing.value
 assert.equal(ended.status,'ENDED_EARLY')
 assert.equal(ended.canEnd,false)
 assert.equal(ended.grantedBudget,operations[0].status==='fulfilled'?16:8)
 assert.equal(ended.remainingBudget+ended.grantedBudget,40)
 assert.equal((await svc.transitionPacket(operator.id,packet.id,'END')).status,'ENDED_EARLY')
 await assert.rejects(svc.claimPacket(late.id,password,randomUUID()),/红包已经结束/)
 assert.equal((await svc.lookupPacket(late.id,password)).status,'ENDED')
 assert.equal((await svc.claimPacket(first.id,password,requestKey)).id,receipt.id)
 assert.equal((await client.user.findUniqueOrThrow({where:{id:first.id}})).points,8)
 assert.equal((await client.user.findUniqueOrThrow({where:{id:late.id}})).points,0)
 const details=await svc.adminPacketRecords(packet.id)
 assert.equal(details.count,ended.claimedSlots)
 assert.equal(details.rows.reduce((sum,claim)=>sum+claim.pointsAmount,0),ended.grantedBudget)
 assert.equal(details.packet.remainingSlots,5-ended.claimedSlots)
})

test('P0 previews do not reveal actual pools and both randomized modes persist exact budgets', {skip:!url}, async()=>{
 const operator=await user()
 const base={type:'RANDOM_POINTS',min:1,max:63}
 assert.throws(()=>svc.previewPacketAllocation({...base,allocationMode:'UNIFORM',totalSlots:1_000,budget:38_462}),/区间等概率/)
 for(const [allocationMode,totalSlots,budget] of [['UNIFORM',13,416],['VARIED',31,392]] as const){
  const fields={...base,allocationMode,budget}
  const sample=svc.previewPacketAllocation({...fields,totalSlots})
  assert.equal(sample.sampleSlots,totalSlots)
  assert.equal(sample.buckets.reduce((count,bucket)=>count+bucket.count,0),totalSlots)
  assert.ok(!('amounts' in sample) && !('order' in sample))
  const password='allocation-'+randomUUID()
  const packet=await svc.createPacket(operator.id,{name:'allocation QA',password,expiryMode:'UNTIL_SOLD_OUT',totalSlots,publish:true,reward:fields})
  packets.push(packet.id)
  const saved=await client.redemptionPacket.findUniqueOrThrow({where:{id:packet.id},include:{distribution:true}})
  const amounts=saved.distribution?.amounts as number[][]
  assert.equal(amounts.length,totalSlots)
  let remaining=budget
  for(const [before,amount] of amounts){
   assert.equal(before,remaining)
   assert.ok(Number.isInteger(amount)&&amount>=1&&amount<=63)
   remaining-=amount
  }
  assert.equal(remaining,0)
  assert.equal((saved.fixedReward as {allocationMode:string}).allocationMode,allocationMode)
  const publicData=await svc.lookupPacket(operator.id,password)
  assert.ok(!('distribution' in publicData) && !('allocationMode' in publicData) && !('amounts' in publicData))
 }
})

test('P0 new varied mode remains exact under a simultaneous wave', {skip:!url}, async()=>{
 const operator=await user()
 const people=await Promise.all(Array.from({length:24},()=>user()))
 const password='varied-wave-'+randomUUID()
 const packet=await svc.createPacket(operator.id,{name:'varied wave QA',password,expiryMode:'UNTIL_SOLD_OUT',totalSlots:12,publish:true,reward:{type:'RANDOM_POINTS',allocationMode:'VARIED',budget:250,min:1,max:63}})
 packets.push(packet.id)
 const keys=people.map(()=>randomUUID())
 const outcomes=await Promise.allSettled(people.map((person,index)=>svc.claimPacket(person.id,password,keys[index])))
 const winners=outcomes.flatMap((row,index)=>row.status==='fulfilled'?[{index,value:row.value}]:[])
 assert.equal(winners.length,12)
 assert.equal(outcomes.filter(row=>row.status==='rejected' && /抢完/.test(String(row.reason))).length,12)
 assert.equal(winners.reduce((sum,row)=>sum+row.value.pointsAmount,0),250)
 const replay=await svc.claimPacket(people[winners[0].index].id,password,keys[winners[0].index])
 assert.equal(replay.id,winners[0].value.id)
 assert.equal(await client.redemptionPacketClaim.count({where:{packetId:packet.id}}),12)
 assert.equal((await client.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})).remainingBudget,0)
})

test('reuses terminal passwords atomically without switching stale claims or old history', {skip:!url}, async()=>{
 const operator=await user(), recipient=await user()
 const password='QA reuse '+randomUUID()
 const cfg={name:'first packet',password,expiryMode:'UNTIL_SOLD_OUT',allowEarlyEnd:true,totalSlots:4,publish:true,reward:{type:'POINTS',points:11}}
 const original=await svc.createPacket(operator.id,cfg); packets.push(original.id)
 await assert.rejects(svc.createPacket(operator.id,cfg),/未结束/)
 const oldKey=randomUUID()
 const receipt=await svc.claimPacket(recipient.id,password,oldKey,undefined,original.id)
 await svc.transitionPacket(operator.id,original.id,'END')
 const created=await Promise.allSettled([svc.createPacket(operator.id,{...cfg,name:'current A'}),svc.createPacket(operator.id,{...cfg,name:'current B'})])
 const next=created.filter(row=>row.status==='fulfilled')
 for(const row of next) packets.push(row.value.id)
 assert.equal(next.length,1)
 const current=next[0].value
 assert.equal((await svc.lookupPacket(recipient.id,password)).id,current.id)
 await assert.rejects(svc.claimPacket(recipient.id,password,oldKey,undefined,original.id),/新红包/)
 await assert.rejects(svc.claimPacket(recipient.id,password,oldKey),/新红包/)
 await assert.rejects(svc.readPacketClaimDetails(recipient.id,password,null,undefined,original.id),/新红包/)
 assert.equal((await svc.readOwnedPacketClaimDetails(recipient.id,receipt.id,null)).id,original.id)
 const key=randomUUID()
 const grant=await svc.claimPacket(recipient.id,password,key,undefined,current.id)
 assert.notEqual(grant.id,receipt.id)
 assert.equal((await svc.claimPacket(recipient.id,password,key,undefined,current.id)).id,grant.id)
 assert.equal((await client.user.findUniqueOrThrow({where:{id:recipient.id},select:{points:true}})).points,22)
 assert.equal(await client.redemptionPacketClaim.count({where:{packetId:original.id}}),1)
 assert.equal(await client.redemptionPacketClaim.count({where:{packetId:current.id}}),1)
})

test('actual packet API isolates the account pilot, keeps legacy output and reconciles the exact receipt', {skip:!url}, async()=> {
 const owner=await user(), observer=await user(), key=randomUUID()
 const password='packet-cohort-'+randomUUID()
 const packet=await svc.createPacket(owner.id,{name:'QA pilot only',password,totalSlots:2,publish:true,publicClaim:false,eligibleUids:[owner.uid,observer.uid],expiryMode:'UNTIL_SOLD_OUT',reward:{type:'POINTS',points:17}})
 packets.push(packet.id)
 process.env.MOBILE_ACCESS_TOKEN_SECRET='isolated-packet-pilot-'+randomUUID()
 const {createMobileAccessToken}=await import('../lib/mobile-auth')
 const {packetViewerScope}=await import('../lib/redemption-packet-receipt')
 const {GET,POST}=await import('../app/api/redemption-codes/packets/route')
 const tokens=new Map<string,string>()
 for(const u of [owner,observer]){
  await client.profile.create({ data:{userId:u.id,displayName:'QA packet pilot'} })
  const sid=randomUUID()
  await client.mobileAuthSession.create({data:{id:sid,userId:u.id,refreshTokenHash:randomUUID(),expiresAt:new Date(Date.now()+3_600_000)}})
  tokens.set(u.id,await createMobileAccessToken(u.id,sid))
 }
 const endpoint='http://localhost/api/redemption-codes/packets'
 const ip=new Map([[owner.id,'198.51.100.31'],[observer.id,'198.51.100.32']])
 const originalMode=process.env.REDEMPTION_PACKET_RECEIPT_PILOT
 const originalCohort=process.env.REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS
 const originalIpSource=process.env.TRUSTED_CLIENT_IP_SOURCE
 process.env.TRUSTED_CLIENT_IP_SOURCE='nginx'
 const send=(uid:string,body?:Record<string,unknown>,query?:Record<string,string>,origin='http://localhost')=>{
  const target=endpoint+(query?'?'+new URLSearchParams(query):'')
  const request=new Request(target,{method:body?'POST':'GET',headers:{authorization:'Bearer '+tokens.get(uid),'content-type':'application/json','X-ECFC-Client-IP':ip.get(uid)!,origin},...(body?{body:JSON.stringify(body)}:{})})
  return body?POST(request):GET(request)
 }
 const ownerScope=packetViewerScope(owner.id)
 const claim={action:'CLAIM',password,packetId:packet.id,requestKey:key}
 const pilot={...claim,receiptProtocol:1,viewerScope:ownerScope}
 try {
  delete process.env.REDEMPTION_PACKET_RECEIPT_PILOT
  process.env.REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS=owner.id
  assert.equal((await send(owner.id,pilot)).status,409)
  process.env.REDEMPTION_PACKET_RECEIPT_PILOT='1'
  assert.equal((await send(observer.id,pilot)).status,409)
  assert.equal((await send(owner.id,{...pilot,viewerScope:'wrong'})).status,409)
  assert.equal((await send(owner.id,pilot,undefined,'https://untrusted.invalid')).status,403)
  assert.equal(await client.redemptionPacketClaim.count({where:{packetId:packet.id}}),0)
  const query={packetId:packet.id,requestKey:key,receiptProtocol:'1',viewerScope:ownerScope}
  assert.deepEqual(await (await send(owner.id,undefined,query)).json(),{state:'UNKNOWN'})
  const response=await send(owner.id,pilot)
  assert.equal(response.status,200)
  assert.match(response.headers.get('cache-control')??'',/no-store/)
  const confirmed=await response.json()
  assert.equal(confirmed.state,'CONFIRMED')
  assert.equal(confirmed.pointsAmount,17)
  assert.equal((await (await send(owner.id,undefined,query)).json()).id,confirmed.id)
  assert.equal((await (await send(owner.id,pilot)).json()).id,confirmed.id)
  assert.equal((await send(observer.id,undefined,{...query,viewerScope:packetViewerScope(observer.id)})).status,409)
  process.env.REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS=owner.id+','+observer.id
  assert.deepEqual(await (await send(observer.id,undefined,{...query,viewerScope:packetViewerScope(observer.id)})).json(),{state:'UNKNOWN'})
  assert.deepEqual(await (await send(observer.id,undefined,{proofId:confirmed.id,receiptProtocol:'1',viewerScope:packetViewerScope(observer.id)})).json(),{state:'UNKNOWN'})
  process.env.REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS=owner.id
  const looked=await (await send(owner.id,{action:'LOOKUP',password,receiptProtocol:1,viewerScope:ownerScope})).json()
  assert.deepEqual(looked.mine,[{id:confirmed.id}])
  assert.deepEqual(looked.recentClaims,[])
  const history=await (await send(owner.id,undefined,{receiptProtocol:'1',viewerScope:ownerScope})).json()
  assert.deepEqual(Object.keys(history.records[0]).sort(),['createdAt','id','packet'])
  const legacy=await (await send(observer.id,{...claim,requestKey:randomUUID()})).json()
  assert.equal(legacy.pointsAmount,17)
  assert.equal('state' in legacy,false)
  const where={businessKey:'redemption:packet-'+confirmed.id}
  const row=await client.pointLog.findUniqueOrThrow({where})
  assert.equal(row.after-row.before,17)
  assert.equal(await client.pointLog.count({where}),1)
  try {
   await client.pointLog.update({where,data:{after:row.after+1}})
   assert.deepEqual(await (await send(owner.id,undefined,query)).json(),{state:'UNKNOWN'})
   assert.equal((await send(owner.id,undefined,{receiptId:confirmed.id,receiptProtocol:'1',viewerScope:ownerScope})).status,409)
  } finally { await client.pointLog.update({where,data:{after:row.after}}) }
  // Simulate two devices for the same owner, each with its own request key.
  const racePassword='packet-cross-device-'+randomUUID()
  const race=await svc.createPacket(owner.id,{name:'QA two devices',password:racePassword,totalSlots:2,perUser:1,publish:true,publicClaim:false,eligibleUids:[owner.uid],expiryMode:'UNTIL_SOLD_OUT',reward:{type:'POINTS',points:17}})
  packets.push(race.id)
  const beforeBalance=(await client.user.findUniqueOrThrow({where:{id:owner.id},select:{points:true}})).points
  const keys=[randomUUID(),randomUUID()]
  const races=await Promise.all(keys.map(requestKey=>send(owner.id,{...pilot,password:racePassword,packetId:race.id,requestKey})))
  assert.deepEqual(races.map(item=>item.status).sort(),[200,409])
  const winner=races.findIndex(item=>item.status===200)
  const raceReceipt=await races[winner].json()
  assert.equal(raceReceipt.state,'CONFIRMED')
  assert.equal(raceReceipt.requestKey,keys[winner])
  assert.equal(raceReceipt.pointsAmount,17)
  const missed=await (await send(owner.id,undefined,{...query,packetId:race.id,requestKey:keys[1-winner]})).json()
  assert.deepEqual(missed,{state:'UNKNOWN'})
  const raceLookup=await (await send(owner.id,{action:'LOOKUP',password:racePassword,receiptProtocol:1,viewerScope:ownerScope})).json()
  assert.deepEqual(raceLookup.mine,[{id:raceReceipt.id}])
  const known=await (await send(owner.id,undefined,{proofId:raceReceipt.id,receiptProtocol:'1',viewerScope:ownerScope})).json()
  assert.equal(known.id,raceReceipt.id)
  assert.equal(known.state,'CONFIRMED')
  assert.equal(known.pointsAmount,17)
  assert.equal(await client.redemptionPacketClaim.count({where:{packetId:race.id,userId:owner.id}}),1)
  const raceLedger=await client.pointLog.findUniqueOrThrow({where:{businessKey:'redemption:packet-'+raceReceipt.id}})
  assert.equal(raceLedger.userId,owner.id)
  assert.equal(raceLedger.before,beforeBalance)
  assert.equal(raceLedger.after,beforeBalance+17)
  assert.equal((await client.user.findUniqueOrThrow({where:{id:owner.id},select:{points:true}})).points,beforeBalance+17)
  const inventory=await client.redemptionPacket.findUniqueOrThrow({where:{id:race.id},select:{claimedSlots:true,remainingBudget:true}})
  assert.deepEqual(inventory,{claimedSlots:1,remainingBudget:17})
  delete process.env.REDEMPTION_PACKET_RECEIPT_PILOT
  assert.equal((await send(owner.id,pilot)).status,409)
  assert.equal(await client.redemptionPacketClaim.count({where:{packetId:packet.id}}),2)
 } finally {
  for(const [name,value] of [['REDEMPTION_PACKET_RECEIPT_PILOT',originalMode],['REDEMPTION_PACKET_RECEIPT_PILOT_ACCOUNTS',originalCohort],['TRUSTED_CLIENT_IP_SOURCE',originalIpSource]] as const){
   if(value===undefined) delete process.env[name]
   else process.env[name]=value
  }
 }
})
