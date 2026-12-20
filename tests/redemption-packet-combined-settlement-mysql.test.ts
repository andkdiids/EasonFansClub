import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { PrismaClient } from '@prisma/client'

const url = process.env.REDEMPTION_QA_DATABASE_URL
if (url) {
  const parsed = new URL(url)
  assert.equal(parsed.hostname, '127.0.0.1', 'Refusing non-isolated MySQL')
  assert.ok(['/combined_packet_qa','/redemption_center_qa'].includes(parsed.pathname), 'Refusing a different database')
  process.env.DATABASE_URL = url
}

const db = url ? new PrismaClient({ datasources:{ db:{ url } } }) : null
const users: string[] = [], badges: string[] = []
after(async () => {
  if (!db) return
  await db.user.deleteMany({where:{id:{in:users}}})
  await db.badge.deleteMany({where:{id:{in:badges}}})
  await db.$disconnect()
})

test('real MySQL proves a new badge and exact base points, skips known ownership and rolls back a late failure', { skip:!db }, async () => {
  if (!db) throw new Error('Missing test DB')
  const { settleCombinedPacketRewards } = await import('../lib/redemption-packet-combined-settlement')
  const { lockShunItemUsers } = await import('../lib/shun-item-inventory')
  const ident = 'combo-'+randomUUID()
  const makeUser = async (suffix:string) => {
    const key=ident+suffix
    const row=await db.user.create({ data:{username:key, usernameNormalized:key, nickname:key, passwordHash:'synthetic-only', points:0, status:'ACTIVE'} })
    users.push(row.id)
    return row
  }
  const owner=await makeUser('-owner'), failed=await makeUser('-failed'), rolled=await makeUser('-rolled')
  const badge=await db.badge.create({data:{name:'QA badge',slug:ident,code:ident,description:'isolated',isActive:true,isEnabled:true}})
  badges.push(badge.id)
  const asset = {kind:'BADGE' as const,snapshot:{
    type:'BADGE' as const,badgeId:badge.id,badgeName:badge.name,badgeIconUrl:null,pointsAmount:0,
  }}
  const attempt = (userId:string, amount:number, fail=false, rollbackAfterGrants=false) => db.$transaction(async tx => {
    await lockShunItemUsers(tx,[userId])
    const result = await settleCombinedPacketRewards(tx,{
      userId,claimId:randomUUID(),name:'QA only',amount,now:new Date(),
      assets: fail ? [asset,{kind:'SHUN_ITEM',code:'EXTRA_ATTEMPT',quantity:1}] : [asset],
      shunVersion:async()=>{throw new Error('QA_LAST_ASSET_FAIL')},
    })
    if (rollbackAfterGrants) throw new Error('QA_RECEIPT_WRITE_FAIL')
    return result
  })
  const first=await attempt(owner.id,27)
  assert.equal(first.outcomes[0]?.status,'GRANTED')
  assert.ok(first.journal.pointLogId)
  const proof=first.journal.evidence[0]
  assert.equal(proof?.kind,'BADGE_SOURCE')
  const source=await db.userBadgeSource.findUniqueOrThrow({where:{id:proof.kind==='BADGE_SOURCE'?proof.id:''}})
  assert.equal(source.userId,owner.id)
  const point=await db.pointLog.findUniqueOrThrow({where:{id:first.journal.pointLogId}})
  assert.equal(point.points,27)
  assert.ok(point.businessKey?.startsWith('redemption:packet-'))
  await db.userBadge.update({where:{id:source.userBadgeId},data:{status:'GRAYED'}})
  const second=await attempt(owner.id,11)
  assert.equal(second.outcomes[0]?.status,'ALREADY_OWNED')
  assert.deepEqual(second.journal.evidence,[{kind:'EXISTING_BADGE',assetIndex:0,assetId:badge.id,id:source.userBadgeId}])
  assert.equal(await db.userBadgeSource.count({where:{userId:owner.id,badgeId:badge.id}}),1)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,38)
  await assert.rejects(attempt(failed.id,27,true),/QA_LAST_ASSET_FAIL/)
  assert.equal(await db.userBadgeSource.count({where:{userId:failed.id,badgeId:badge.id}}),0)
  assert.equal(await db.userBadge.count({where:{userId:failed.id,badgeId:badge.id}}),0)
  assert.equal(await db.pointLog.count({where:{userId:failed.id}}),0)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:failed.id}})).points,0)
  await assert.rejects(attempt(rolled.id,30,false,true),/QA_RECEIPT_WRITE_FAIL/)
  assert.equal(await db.userBadgeSource.count({where:{userId:rolled.id,badgeId:badge.id}}),0)
  assert.equal(await db.pointLog.count({where:{userId:rolled.id}}),0)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:rolled.id}})).points,0)
})


test('real MySQL validates the private slot position and rejects non-integer JSON values', { skip:!db }, async () => {
  if(!db) throw new Error('Missing test DB')
  const { readCombinedPacketSlot } = await import('../lib/redemption-packet-combined-plan')
  const packet = await db.redemptionPacket.create({ data:{
    digest:randomUUID(),name:'QA only',theme:'VERMILION',startsAt:new Date(),endsAt:new Date(Date.now()+60_000),
    totalSlots:2,totalBudget:74,remainingBudget:74,createdById:'synthetic-only',
    distribution:{create:{amounts:[[74,27,0],[47,47,1]]}},
  } })
  try {
    const read = (slot:number, balance:number) => db.$transaction(tx => readCombinedPacketSlot(tx,packet.id,slot,balance,2))
    assert.deepEqual(await read(1,74),{amount:27,ordinal:0})
    assert.deepEqual(await read(2,47),{amount:47,ordinal:1})
    await assert.rejects(read(2,74),/INVALID_COMBINED_PACKET_SLOT/)
    await db.redemptionPacketDistribution.update({where:{packetId:packet.id}, data:{amounts:[[74,'27',0],[47,47,1]]}})
    await assert.rejects(read(1,74),/INVALID_COMBINED_PACKET_SLOT/)
  } finally {
    await db.redemptionPacket.delete({where:{id:packet.id}})
  }
})


test('isolated publication and concurrent claims conserve the pool and stay idempotent across retries and early ending', {skip:!db}, async()=>{
  if (!db) throw new Error('Missing test DB')
  Object.assign(process.env,{NODE_ENV:'test'})
  process.env.REDEMPTION_PACKET_COMBINED_DRAFTS='1'
  process.env.REDEMPTION_PACKET_COMBINED_QA='1'
  process.env.REDEMPTION_PACKET_SECRET='synthetic-packet-secret-local-only'
  const svc=await import('../lib/redemption-packets')
  const { combinedClaimProtocol }=await import('../lib/redemption-packet-combined-publish')
  const key='combined-flow-'+randomUUID()
  const sample=async (suffix:number)=>{
    const u=await db.user.create({data:{username:key+suffix,usernameNormalized:key+suffix,nickname:key+suffix,passwordHash:'qa-only',points:0,status:'ACTIVE'}})
    users.push(u.id)
    return u
  }
  const [operator,...claimants]=await Promise.all(Array.from({length:7},(_,i)=>sample(i)))
  const badge=await db.badge.create({data:{name:'QA '+key,slug:key,code:key,isActive:true,isEnabled:true}})
  badges.push(badge.id)
  const packetIds:string[]=[]
  const draft={name:'QA group',password:key,totalSlots:3,expiryMode:'UNTIL_SOLD_OUT',allowEarlyEnd:true,showClaims:true,
    reward:{type:'COMBINED_V1',budget:241,groups:[
      {key:'regular',name:'Regular',count:1,points:187,lucky:false,bonuses:[]},
      {key:'limited',name:'Limited',count:2,points:27,lucky:true,bonuses:[{type:'BADGE',badgeId:badge.id,ifOwned:'SKIP_ALREADY_OWNED'}]},
    ]}}
  try {
    const packet=await svc.createPacket(operator.id,draft)
    packetIds.push(packet.id)
    await assert.rejects(svc.lookupPacket(claimants[0].id,key))
    delete process.env.REDEMPTION_PACKET_COMBINED_QA
    await assert.rejects(svc.transitionPacket(operator.id,packet.id,'PUBLISH'))
    process.env.REDEMPTION_PACKET_COMBINED_QA='1'
    await svc.transitionPacket(operator.id,packet.id,'PUBLISH')
    const initial=await svc.lookupPacket(claimants[0].id,key)
    assert.equal(initial.remaining,3)
    assert.ok(!JSON.stringify(initial).includes('Limited'))
    await assert.rejects(svc.claimPacket(claimants[0].id,key,randomUUID(),undefined,packet.id))
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId:packet.id}}),0)
    const attempts=claimants.map(u=>({u,requestKey:randomUUID()}))
    const run=(a:typeof attempts[number])=>svc.claimPacket(a.u.id,key,a.requestKey,undefined,packet.id,combinedClaimProtocol)
    const results=await Promise.allSettled(attempts.map(run))
    const ok=results.flatMap((result,i)=>result.status==='fulfilled'?[{result:result.value,a:attempts[i]}]:[])
    assert.equal(ok.length,3)
    const claims=await db.redemptionPacketClaim.findMany({where:{packetId:packet.id}})
    assert.equal(claims.reduce((n,row)=>n+row.pointsAmount,0),241)
    assert.equal(claims.filter(row=>row.groupLucky===true&&row.pointsAmount===27).length,2)
    assert.equal(claims.filter(row=>row.groupLucky===false&&row.pointsAmount===187).length,1)
    assert.equal(await db.userBadgeSource.count({where:{badgeId:badge.id,sourceType:'REDEMPTION_CODE'}}),2)
    assert.equal((await db.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})).remainingBudget,0)
    const repeated=await Promise.all([run(ok[0].a),run(ok[0].a)])
    assert.ok(repeated.every(row=>row.id===ok[0].result.id&&row.pointsAmount===ok[0].result.pointsAmount))
    const winner = ok.find(entry=>entry.result.pointsAmount===27)!
    const {receipt: recovered}=await svc.readCombinedPacketAttempt(winner.a.u.id,key,packet.id,winner.a.requestKey,combinedClaimProtocol)
    assert.equal(recovered?.id,winner.result.id)
    assert.equal(recovered?.pointsAmount,27)
    assert.equal(recovered?.packetId,packet.id)
    assert.ok(ok.every(r=>r.result.packetId===packet.id))
    assert.equal((await svc.readCombinedPacketAttempt(attempts.find(a=>a.u.id!==winner.a.u.id)!.u.id,key,packet.id,winner.a.requestKey,combinedClaimProtocol)).receipt,null)
    const reused=await svc.createPacket(operator.id,draft)
    packetIds.push(reused.id)
    const recoveredAfterReuse=await svc.readCombinedPacketAttempt(winner.a.u.id,key,packet.id,winner.a.requestKey,combinedClaimProtocol)
    assert.equal(recoveredAfterReuse.receipt?.id,winner.result.id)
    await assert.rejects(svc.claimPacket(winner.a.u.id,key,winner.a.requestKey,undefined,packet.id,combinedClaimProtocol))
    const claimed=await db.redemptionPacketClaim.findUniqueOrThrow({where:{id:winner.result.id}})
    await db.redemptionPacketClaim.update({where:{id:claimed.id},data:{journal:{pointLogId:'unrelated',evidence:[]}}})
    assert.equal((await svc.readCombinedPacketAttempt(winner.a.u.id,key,packet.id,winner.a.requestKey,combinedClaimProtocol)).receipt,null)
    assert.equal(await db.pointLog.count({where:{userId:{in:claimants.map(u=>u.id)}}}),3)
    const other=ok.find(entry=>entry.result.id!==winner.result.id)!
    const details=await svc.readOwnedPacketClaimDetails(other.a.u.id,other.result.id,null)
    assert.equal(details.luckyWinner,null)
    assert.equal(details.records.filter(row=>'isLucky' in row && row.isLucky).length,2)
    const admin=await svc.adminPacketRecords(packet.id)
    assert.deepEqual(admin.groups?.map(group=>[group.key,group.claimed,group.remaining]),[['regular',1,0],['limited',2,0]])
    const csv=await new Response(await svc.exportPacketRecords(operator.id,packet.id)).text()
    assert.ok(csv.includes('手气王'))
    assert.ok(csv.includes('Limited'))
    assert.ok(!csv.includes('BADGE_SOURCE'))

    const earlyPassword=key+'-early'
    const early=await svc.createPacket(operator.id,{...draft,password:earlyPassword})
    packetIds.push(early.id)
    await svc.transitionPacket(operator.id,early.id,'PUBLISH')
    const [close,first]=await Promise.allSettled([
      svc.transitionPacket(operator.id,early.id,'END'),
      svc.claimPacket(claimants[0].id,earlyPassword,randomUUID(),undefined,early.id,combinedClaimProtocol),
    ])
    assert.equal(close.status,'fulfilled')
    await assert.rejects(svc.claimPacket(claimants[1].id,earlyPassword,randomUUID(),undefined,early.id,combinedClaimProtocol))
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId:early.id}}),first.status==='fulfilled'?1:0)
  } finally {
    await db.redemptionPacketFailure.deleteMany({where:{packetId:{in:packetIds}}})
    await db.redemptionPacketClaim.deleteMany({where:{packetId:{in:packetIds}}})
    await db.redemptionPacketCode.deleteMany({where:{packetId:{in:packetIds}}})
    await db.redemptionPacket.deleteMany({where:{id:{in:packetIds}}})
  }
})


test('real MySQL posts frame and item journals and preserves base points after prior official frame redemption', {skip:!db}, async()=>{
  if (!db) throw new Error('Missing test DB')
  const {settleCombinedPacketRewards}=await import('../lib/redemption-packet-combined-settlement')
  const {lockShunItemUsers}=await import('../lib/shun-item-inventory')
  const key='frame-shun-'+randomUUID()
  const owner=await db.user.create({data:{username:key,usernameNormalized:key,nickname:key,passwordHash:'qa-only',points:0,status:'ACTIVE'}})
  users.push(owner.id)
  const frame=await db.avatarFrame.create({data:{name:key,imageUrl:'/fixture-frame.png',defaultValidityType:'DAYS',defaultValidityDays:7,
    officialOffer:{rotation:'ALL',mode:'REDEMPTION_CODE',visible:false,enabled:true,eligibility:{},claims:{},conditions:[]}}})
  const version=await db.shunItemConfigVersion.create({data:{enabled:true,createdBy:owner.id,rules:{},definitions:{create:{
    code:'EXTRA_ATTEMPT',name:'QA item',description:'fixture',icon:'icon',rarity:'NORMAL',enabled:true,weight:1,
  }}}})
  const frameAsset={kind:'AVATAR_FRAME' as const,snapshot:{type:'AVATAR_FRAME' as const,badgeId:null,badgeName:null,badgeIconUrl:null,pointsAmount:0,
    avatarFrame:{id:frame.id,name:frame.name,imageUrl:frame.imageUrl,validity:'DAYS' as const,days:7,endsAt:null}}}
  const attempt=(includeItem:boolean)=>db.$transaction(async tx=>{
    await lockShunItemUsers(tx,[owner.id])
    return settleCombinedPacketRewards(tx,{userId:owner.id,claimId:randomUUID(),name:'QA only',now:new Date(),amount:27,
      shunVersion:async()=>version.version,assets:includeItem?[{kind:'SHUN_ITEM',code:'EXTRA_ATTEMPT',quantity:2},frameAsset]:[frameAsset],
    })
  })
  try {
    const first=await attempt(true)
    assert.deepEqual(first.outcomes.map(row=>[row.kind,row.status]),[['SHUN_ITEM','GRANTED'],['AVATAR_FRAME','GRANTED']])
    assert.equal((await db.shunItemInventory.findUniqueOrThrow({where:{userId_code:{userId:owner.id,code:'EXTRA_ATTEMPT'}}})).available,2)
    const inventory=await db.shunItemEntry.findMany({where:{userId:owner.id,configVersion:version.version}})
    const journal=first.journal.evidence.find(e=>e.kind==='SHUN_ITEMS')
    assert.equal(journal?.assetIndex,0)
    assert.deepEqual(new Set(journal?.ids),new Set(inventory.map(row=>row.id)))
    const awarded=await db.userAvatarFrame.findFirstOrThrow({where:{userId:owner.id,avatarFrameId:frame.id}})
    assert.equal(awarded.expiresAt?.getTime(),awarded.grantedAt.getTime()+7*86400000)
    await db.userAvatarFrame.update({where:{id:awarded.id},data:{expiresAt:new Date(Date.now()-1)}})
    assert.equal((await attempt(false)).outcomes[0].status,'ALREADY_REDEEMED')
    assert.equal(await db.userAvatarFrame.count({where:{userId:owner.id,avatarFrameId:frame.id}}),1)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,54)
  } finally {
    await db.shunItemEntry.deleteMany({where:{userId:owner.id,configVersion:version.version}})
    await db.shunItemInventory.deleteMany({where:{userId:owner.id}})
    await db.shunItemDefinition.deleteMany({where:{version:version.version}})
    await db.shunItemConfigVersion.delete({where:{version:version.version}})
    await db.userAvatarFrame.deleteMany({where:{userId:owner.id,avatarFrameId:frame.id}})
    await db.avatarFrame.delete({where:{id:frame.id}})
  }
})


test('two devices cannot silently claim extra shares when a second or first response is lost', {skip:!db},async()=>{
  if(!db) throw new Error('Missing test DB')
  Object.assign(process.env,{NODE_ENV:'test',REDEMPTION_PACKET_COMBINED_DRAFTS:'1',REDEMPTION_PACKET_COMBINED_QA:'1',REDEMPTION_PACKET_SECRET:'synthetic-packet-secret-local-only'})
  const svc=await import('../lib/redemption-packets')
  const {combinedClaimProtocol}=await import('../lib/redemption-packet-combined-publish')
  const key='combined-fence-'+randomUUID()
  const user=await db.user.create({data:{username:key,usernameNormalized:key,nickname:key,passwordHash:'qa-only',points:0,status:'ACTIVE'}})
  users.push(user.id)
  const packet=await svc.createPacket(user.id,{name:'QA fence',password:key,expiryMode:'UNTIL_SOLD_OUT',totalSlots:5,perUser:4,
    reward:{type:'COMBINED_V1',budget:135,groups:[{key:'ordinary',name:'Ordinary',count:5,points:27,lucky:false,bonuses:[]}]}})
  try{
    await svc.transitionPacket(user.id,packet.id,'PUBLISH')
    const claim=(previous?:string,requestKey=randomUUID())=>svc.claimPacket(user.id,key,requestKey,undefined,packet.id,combinedClaimProtocol,previous)
    const [first,firstDuplicate]=await Promise.all([claim(),claim()])
    assert.equal(first.id,firstDuplicate.id)
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId:packet.id}}),1)
    const [second,secondDuplicate]=await Promise.all([claim(first.id),claim(first.id)])
    assert.equal(second.id,secondDuplicate.id)
    assert.notEqual(second.id,first.id)
    const recovered=await claim()
    assert.equal(recovered.id,second.id)
    const third=await claim(second.id)
    assert.notEqual(third.id,second.id)
    assert.equal((await claim(first.id)).id,third.id)
    delete process.env.REDEMPTION_PACKET_COMBINED_QA
    await assert.rejects(claim(third.id))
    const reopened=await svc.lookupPacket(user.id,key)
    assert.equal(reopened.mine[0].id,third.id)
    assert.equal(reopened.mine[0].status,'GRANTED')
    assert.equal(reopened.mine[0].pointsAmount,27)
    assert.equal(reopened.mine.length,3)
    assert.equal((await svc.readOwnedPacketClaimDetails(user.id,third.id,null)).id,packet.id)
    const snap=await db.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})
    assert.equal(snap.claimedSlots,3)
    assert.equal(snap.remainingBudget,54)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:user.id}})).points,81)
  }finally{
    await db.redemptionPacketFailure.deleteMany({where:{packetId:packet.id}})
    await db.redemptionPacketClaim.deleteMany({where:{packetId:packet.id}})
    await db.redemptionPacket.delete({where:{id:packet.id}})
  }
})

test('ACTIVE combination details match the published lucky group even when legacy flags disagree', {skip:!db}, async()=>{
  if (!db) throw new Error('Missing test DB')
  Object.assign(process.env,{NODE_ENV:'test'})
  process.env.REDEMPTION_PACKET_COMBINED_DRAFTS='1'
  process.env.REDEMPTION_PACKET_COMBINED_QA='1'
  process.env.REDEMPTION_PACKET_SECRET='synthetic-packet-secret-local-only'
  const svc=await import('../lib/redemption-packets')
  const {combinedClaimProtocol}=await import('../lib/redemption-packet-combined-publish')
  const key='active-combo-rank-'+randomUUID()
  const [admin,owner,winner,friend]=await Promise.all(Array.from({length:4},async(_,i)=>{
    const user=await db.user.create({data:{username:key+i,usernameNormalized:key+i,nickname:key+i,passwordHash:'qa-only',points:0,status:'ACTIVE'}})
    users.push(user.id)
    return user
  }))
  const badge=await db.badge.create({data:{name:'QA '+key,slug:key,code:key,isActive:true,isEnabled:true}})
  badges.push(badge.id)
  const packet=await svc.createPacket(admin.id,{name:'QA Active',password:key,totalSlots:4,expiryMode:'UNTIL_SOLD_OUT',allowEarlyEnd:true,showClaims:true,publicClaim:true,
    reward:{type:'COMBINED_V1',budget:170,groups:[
      {key:'regular',name:'Regular',count:3,points:50,lucky:false,bonuses:[]},
      {key:'special',name:'Special',count:1,points:20,lucky:true,bonuses:[{type:'BADGE',badgeId:badge.id,ifOwned:'SKIP_ALREADY_OWNED'}]},
    ]}})
  try{
    await svc.transitionPacket(admin.id,packet.id,'PUBLISH')
    // Fix only this throwaway fixture's order, then settle through the actual claim path.
    await db.redemptionPacketDistribution.update({where:{packetId:packet.id},data:{amounts:[[170,50,0],[120,20,1],[100,50,0],[50,50,0]]}})
    const claim=(id:string)=>svc.claimPacket(id,key,randomUUID(),undefined,packet.id,combinedClaimProtocol)
    const owned=await claim(owner.id)
    const before=await svc.readPacketClaimDetails(owner.id,key,null,null)
    assert.equal(before.status,'ACTIVE')
    assert.equal(before.records.some(row=>'isLucky' in row && row.isLucky),false)
    const won=await claim(winner.id), regular=await claim(friend.id)
    assert.equal(await db.userBadgeSource.count({where:{userId:winner.id,badgeId:badge.id}}),1)
    const follow=async(id:string)=>db.friendFollow.createMany({data:[{followerId:owner.id,followedId:id},{followerId:id,followedId:owner.id}]})
    await follow(friend.id)
    await db.redemptionPacketClaim.update({where:{id:regular.id},data:{groupLucky:true}})
    for(const groupLucky of [null,false]){
      await db.redemptionPacketClaim.update({where:{id:won.id},data:{groupLucky}})
      for(const details of [await svc.readPacketClaimDetails(owner.id,key,null,null),await svc.readOwnedPacketClaimDetails(owner.id,owned.id,null)]){
        assert.equal(details.status,'ACTIVE')
        assert.equal(details.remaining,1)
        assert.deepEqual(details.records.map(row=>row.slot),[1,2,3])
        assert.deepEqual(details.records.map(row=>'isLucky' in row && row.isLucky),[false,true,false])
        assert.ok(details.records.every(row=>!('rewardGroupKey' in row) && !('groupLucky' in row) && !('detailLucky' in row)))
      }
      if(groupLucky===null) await follow(winner.id)
    }
    const winnerView=await svc.readOwnedPacketClaimDetails(winner.id,won.id,null)
    assert.equal(winnerView.records[0]?.slot,2)
    assert.equal(winnerView.records.filter(row=>row.slot===2).length,1)
    assert.ok('isLucky' in winnerView.records[0] && winnerView.records[0].isLucky)
    const legacy=await svc.readPacketClaimDetails(owner.id,key,null)
    assert.deepEqual(legacy.records.map(row=>['isLucky' in row && row.isLucky,row.slot]),[[false,3],[true,2],[false,1]])
    const adminCounts=await svc.adminPacketRecords(packet.id)
    assert.equal(adminCounts.groups?.find(group=>group.lucky)?.claimed,1)
  } finally {
    await db.redemptionPacketClaim.deleteMany({where:{packetId:packet.id}})
    await db.redemptionPacketFailure.deleteMany({where:{packetId:packet.id}})
    await db.redemptionPacketCode.deleteMany({where:{packetId:packet.id}})
    await db.redemptionPacket.delete({where:{id:packet.id}})
  }
})
