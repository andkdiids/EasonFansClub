import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const raw=process.env.PACKET_COMBINED_LOAD_URL
if(raw){
  const url=new URL(raw)
  assert.ok(url.hostname==='127.0.0.1'&&['/combined_packet_qa','/redemption_center_qa'].includes(url.pathname),'Refusing any non-disposable local database')
  Object.assign(process.env,{DATABASE_URL:raw,NODE_ENV:'test',REDEMPTION_PACKET_COMBINED_DRAFTS:'1',
    REDEMPTION_PACKET_COMBINED_QA:'1',REDEMPTION_PACKET_SECRET:'fixture-packets-not-for-serving'})
}
test('matched ordinary-versus-combined claim timing with equal successful work', {skip:!raw,timeout:120_000},async()=>{
  if(!raw) throw new Error('Missing QA database')
  const db=new PrismaClient({datasources:{db:{url:raw}}})
  const svc=await import('../lib/redemption-packets')
  const {combinedClaimProtocol}=await import('../lib/redemption-packet-combined-publish')
  const stamp='combined-load-'+randomUUID()
  const ids:string[]=[],users:string[]=[],badges:string[]=[]
  const supply=100, fee=27, waves=10
  function p95(samples:number[]){return [...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*.95)-1]}
  try{
    const operator=await db.user.create({data:{username:stamp,usernameNormalized:stamp,nickname:stamp,passwordHash:'qa-only',points:0,status:'ACTIVE'}})
    users.push(operator.id)
    const badge=await db.badge.create({data:{name:stamp,slug:stamp,code:stamp,isActive:true,isEnabled:true}})
    badges.push(badge.id)
    for(const [round,order] of [[1,['ordinary','combined']],[2,['combined','ordinary']]] as const){
      for(const kind of order){
        const prefix=stamp+'-'+round+'-'+kind
        const names=Array.from({length:supply},(_,i)=>prefix+i)
        await db.user.createMany({data:names.map(name=>{
          return {username:name,usernameNormalized:name,nickname:name,passwordHash:'qa-only',points:0,status:'ACTIVE' as const}
        })})
        const rows=await db.user.findMany({where:{username:{in:names}},select:{id:true}})
        users.push(...rows.map(user=>user.id))
        const base={name:'Isolated load',password:prefix,expiryMode:'UNTIL_SOLD_OUT',totalSlots:supply,publish:kind==='ordinary'}
        const reward=kind==='ordinary'?{type:'RANDOM_POINTS',budget:supply*fee,min:fee,max:fee,allocationMode:'VARIED'}:{
          type:'COMBINED_V1',budget:supply*fee,random:{min:fee,max:fee,mode:'VARIED'},groups:[
            {key:'regular',name:'Regular',count:supply-1,points:'RANDOM',lucky:false,bonuses:[]},
            {key:'special',name:'Special',count:1,points:'RANDOM',lucky:true,bonuses:[{type:'BADGE',badgeId:badge.id,ifOwned:'SKIP_ALREADY_OWNED'}]},
          ]}
        const packet=await svc.createPacket(operator.id,{...base,reward})
        ids.push(packet.id)
        if(kind==='combined') await svc.transitionPacket(operator.id,packet.id,'PUBLISH')
        const timing:number[]=[]
        const waveWidth=supply/waves
        const start=performance.now()
        for(let index=0;index<rows.length;index+=waveWidth){
          const batch=rows.slice(index,index+waveWidth)
          const results=await Promise.all(batch.map(async user=>{
            const began=performance.now()
            const receipt=await svc.claimPacket(user.id,prefix,randomUUID(),undefined,packet.id,kind==='combined'?combinedClaimProtocol:undefined)
            timing.push(performance.now()-began)
            return receipt
          }))
          assert.ok(results.every(row=>row.pointsAmount===fee))
        }
        const wall=performance.now()-start
        const confirmed=await db.redemptionPacketClaim.count({where:{packetId:packet.id,status:'GRANTED'}})
        const logs=await db.pointLog.aggregate({where:{userId:{in:rows.map(r=>r.id)}},_count:{_all:true},_sum:{points:true}})
        assert.equal(confirmed,supply)
        assert.equal(logs._count._all,supply)
        assert.equal(logs._sum.points,supply*fee)
        const terminal=await db.redemptionPacket.findUniqueOrThrow({where:{id:packet.id},select:{remainingBudget:true,claimedSlots:true}})
        assert.equal(terminal.remainingBudget,0)
        assert.equal(terminal.claimedSlots,supply)
        console.info(JSON.stringify({round,kind,confirmed,points:logs._sum.points,p95Ms:Math.round(p95(timing)*10)/10,
          commitsPerSecond:Math.round(supply/wall*10000)/10}))
      }
    }
  }finally{
    await db.redemptionPacketFailure.deleteMany({where:{packetId:{in:ids}}})
    await db.redemptionPacketClaim.deleteMany({where:{packetId:{in:ids}}})
    await db.redemptionPacket.deleteMany({where:{id:{in:ids}}})
    await db.user.deleteMany({where:{id:{in:users}}})
    await db.badge.deleteMany({where:{id:{in:badges}}})
    await db.$disconnect()
  }
})
