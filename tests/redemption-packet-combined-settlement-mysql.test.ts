import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, test } from 'node:test'
import { PrismaClient } from '@prisma/client'

const url = process.env.REDEMPTION_QA_DATABASE_URL
if (url) {
  const parsed = new URL(url)
  assert.equal(parsed.hostname, '127.0.0.1', 'Refusing non-isolated MySQL')
  assert.equal(parsed.pathname, '/combined_packet_qa', 'Refusing a different database')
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
