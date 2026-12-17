import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer } from 'node:net'
import { createServer as createHttpServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { SignJWT } from 'jose'

const localUrl=process.env.PACKET_FENCE_QA_DATABASE_URL
test('authenticated packet process restart resumes one durable draw; only deliberate next can rotate', {skip:!localUrl,timeout:180_000},async t=>{
  const url=new URL(localUrl!)
  assert.equal(url.protocol,'mysql:')
  assert.equal(url.hostname,'127.0.0.1')
  assert.equal(url.pathname,'/packet_fence_qa')
  assert.equal(url.search,'')
  assert.equal(process.env.PACKET_FENCE_QA_ACK,'disposable-local-database')
  const secret=randomUUID()+randomUUID()
  process.env.DATABASE_URL=localUrl
  process.env.JWT_SECRET=secret
  process.env.REDEMPTION_PACKET_SECRET=secret
  const {createPacket}=await import('../lib/redemption-packets')
  const {packetViewerScope}=await import('../lib/redemption-packet-receipt')
  const db=new PrismaClient({datasources:{db:{url:localUrl}}})
  t.after(()=>db.$disconnect())
  const createUser=async()=> {
    const name='fence-qa-'+randomUUID()
    return db.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'qa-only',points:0,status:'ACTIVE'}})
  }
  const owner=await createUser(), another=await createUser()
  await db.profile.createMany({data:[owner,another].map(user=>({userId:user.id,displayName:user.username}))})
  const cookie=async (id:string)=>'eason_fans_session='+await new SignJWT({id,role:'USER',sessionIssuedAtMs:Date.now()})
    .setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('3m').sign(new TextEncoder().encode(secret))
  const c1=await cookie(owner.id), c2=await cookie(owner.id), outsider=await cookie(another.id)
  async function stop(child:ChildProcess) {
    if(child.exitCode!==null || child.signalCode!==null)return
    const exit=once(child,'exit')
    child.kill()
    await exit
  }
  async function start(flag:string) {
    const socket=createServer()
    socket.listen(0,'127.0.0.1')
    await once(socket,'listening')
    const address=socket.address()
    assert.ok(address && typeof address!=='string')
    await new Promise<void>(resolve=>socket.close(()=>resolve()))
    const port=address.port
    const child=spawn(process.execPath,['scripts/packet-http.mjs'],{env:{...process.env,
      NODE_ENV:'production',PACKET_HTTP_ISOLATED_BUILD:'1',PACKET_HTTP_PORT:String(port),
      REDEMPTION_PACKET_DURABLE_ATTEMPTS:flag,NEXT_TELEMETRY_DISABLED:'1',
    },stdio:['ignore','pipe','pipe']})
    t.after(()=>stop(child))
    let logs=''
    child.stdout?.on('data',buf=>{logs+=buf})
    child.stderr?.on('data',buf=>{logs+=buf})
    const base='http://127.0.0.1:'+port
    for(let i=0;i<140;i++){
      if(child.exitCode!==null) assert.fail('Packet process exited: '+logs)
      const result=await fetch(base+'/healthz',{signal:AbortSignal.timeout(1000)}).catch(()=>null)
      if(result?.ok) return {child,base}
      await sleep(300)
    }
    assert.fail(logs)
  }
  const packetEndpoint='/api/redemption-codes/packets'
  async function api(base:string, auth:string, opt:{query?:URLSearchParams;body?:Record<string,unknown>}={}) {
    const response=await fetch(base+packetEndpoint+(opt.query?'?'+opt.query:''),{
      headers:{Cookie:auth,'Content-Type':'application/json'},
      ...(opt.body?{method:'POST',body:JSON.stringify(opt.body)}:{}),signal:AbortSignal.timeout(20_000),
    })
    return {status:response.status,data:await response.json(), cache:response.headers.get('cache-control')}
  }
  const password='fence-'+randomUUID()
  const packet=await createPacket(owner.id,{name:'QA durable points',password,totalSlots:5,perUser:3,publish:true,expiryMode:'UNTIL_SOLD_OUT',reward:{type:'POINTS',points:17}})
  const stored=await db.redemptionPacket.findUniqueOrThrow({where:{id:packet.id}})
  const where={packetId:packet.id,userId:owner.id}
  const firstKey=randomUUID(), replacementKey=randomUUID()
  const discover=(base:string,auth:string,id=owner.id)=>api(base,auth,{query:new URLSearchParams({attemptPacketId:packet.id,viewerScope:packetViewerScope(id)})})
  const claim=(base:string,auth:string,key:string,previousReceiptId?:string)=>api(base,auth,{body:{
    action:'CLAIM',password,packetId:packet.id,requestKey:key,viewerScope:packetViewerScope(owner.id),
    receiptProtocol:2,...(previousReceiptId?{previousReceiptId}:{}),
  }})

  const first=await start('1')
  // Make grant unavailable after durable reservation, before any wallet entry.
  await db.redemptionPacket.update({where:{id:packet.id},data:{fixedReward:Prisma.JsonNull}})
  const empty=await discover(first.base,c1)
  assert.equal(empty.status,200,JSON.stringify(empty.data))
  assert.equal(empty.data.state,'NONE')
  assert.equal((await claim(first.base,c1,firstKey)).status,409)
  const pending=await discover(first.base,c1)
  assert.match(pending.cache??'',/no-store/)
  assert.deepEqual(pending.data,{state:'PENDING',packetId:packet.id,requestKey:firstKey})
  assert.equal((await discover(first.base,outsider,another.id)).data.state,'NONE')
  assert.equal((await discover(first.base,outsider)).status,404)
  assert.equal(await db.redemptionPacketClaim.count({where}),0)
  assert.equal(await db.pointLog.count({where:{userId:owner.id}}),0)
  await stop(first.child)
  await db.redemptionPacket.update({where:{id:packet.id},data:{fixedReward:stored.fixedReward as Prisma.InputJsonValue}})
  let second=await start('1')
  assert.deepEqual((await discover(second.base,c2)).data,pending.data)
  const upstream = second.base
  // The browser-side socket never receives headers or body. The actual Next
  // response is observed only by this disposable loopback proxy after commit.
  const lost = createHttpServer(async (request, response) => {
    try {
      assert.equal(request.method,'POST')
      assert.equal(request.url,packetEndpoint)
      const chunks: Uint8Array[] = []
      for await (const chunk of request) chunks.push(chunk)
      const body=JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const observed=await api(upstream,c1,{body})
      assert.equal(observed.status,200)
      assert.equal(observed.data.state,'CONFIRMED')
      assert.equal(observed.data.requestKey,firstKey)
      assert.equal(observed.data.pointsAmount,17)
      const saved=await db.redemptionPacketClaim.findUniqueOrThrow({where:{id:observed.data.id}})
      assert.equal(saved.requestKey,firstKey)
      assert.equal(saved.userId,owner.id)
      const ledger=await db.pointLog.findUniqueOrThrow({where:{businessKey:'redemption:packet-'+saved.id}})
      assert.equal(ledger.userId,owner.id)
      assert.equal(ledger.points,17)
      assert.equal(ledger.after-ledger.before,17)
      assert.deepEqual(await db.redemptionPacket.findUniqueOrThrow({where:{id:packet.id},select:{claimedSlots:true,remainingBudget:true}}),
        {claimedSlots:1,remainingBudget:stored.remainingBudget-17})
      lost.emit('qa-committed',saved.id)
      response.destroy()
    } catch (error) {
      lost.emit('qa-failed',error)
      response.destroy()
    }
  })
  t.after(() => { lost.closeAllConnections(); if (lost.listening) lost.close() })
  lost.listen(0,'127.0.0.1')
  await once(lost,'listening')
  const proxy=lost.address()
  assert.ok(proxy && typeof proxy!=='string')
  const observedId=new Promise<string>((resolve,reject)=>{
    lost.once('qa-committed',resolve)
    lost.once('qa-failed',reject)
  })
  const [committedId]=await Promise.all([
    observedId,
    assert.rejects(claim('http://127.0.0.1:'+proxy.port,c1,firstKey),/fetch failed/),
  ])
  await stop(second.child)
  second=await start('1')
  const recovered=await discover(second.base,c2)
  assert.equal(recovered.data.state,'CONFIRMED')
  assert.equal(recovered.data.id,committedId)
  assert.equal(recovered.data.requestKey,firstKey)
  assert.equal(recovered.data.pointsAmount,17)
  const [a,b]=await Promise.all([
    claim(second.base,c2,replacementKey),
    claim(second.base,c1,randomUUID()),
  ])
  for(const reply of [a,b]) {
    assert.equal(reply.status,200,JSON.stringify(reply.data))
    assert.equal(reply.data.state,'CONFIRMED')
    assert.equal(reply.data.requestKey,firstKey)
    assert.equal(reply.data.pointsAmount,17)
  }
  assert.equal(a.data.id,b.data.id)
  assert.equal(await db.redemptionPacketClaim.count({where}),1)
  const legacyLate=await api(second.base,c2,{body:{action:'CLAIM',password,packetId:packet.id,requestKey:randomUUID()}})
  assert.equal(legacyLate.status,409,JSON.stringify(legacyLate.data))
  assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,17)
  const openAgain=await claim(second.base,c2,randomUUID())
  assert.equal(openAgain.data.id,a.data.id)
  const [n1,n2]=await Promise.all([claim(second.base,c1,randomUUID(),a.data.id),claim(second.base,c2,randomUUID(),a.data.id)])
  assert.equal(n1.data.state,'CONFIRMED',JSON.stringify(n1.data))
  assert.equal(n1.data.id,n2.data.id)
  assert.notEqual(n1.data.id,a.data.id)
  assert.equal((await claim(second.base,c1,firstKey)).data.id,a.data.id)
  assert.equal((await discover(second.base,c2)).data.id,n1.data.id)
  assert.equal(await db.redemptionPacketClaim.count({where}),2)
  assert.equal(await db.pointLog.count({where:{userId:owner.id,points:17}}),2)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,34)
  await stop(second.child)
  const off=await start('0')
  assert.equal((await discover(off.base,c1)).status,404)
  assert.equal((await claim(off.base,c1,randomUUID(),n1.data.id)).status,503)
  const legacyPassword='fence-off-'+randomUUID()
  const legacy=await createPacket(owner.id,{name:'QA flag off',password:legacyPassword,totalSlots:1,publish:true,expiryMode:'UNTIL_SOLD_OUT',reward:{type:'POINTS',points:8}})
  const legacyClaim=await api(off.base,c1,{body:{action:'CLAIM',password:legacyPassword,packetId:legacy.id,requestKey:randomUUID()}})
  assert.equal(legacyClaim.status,200,JSON.stringify(legacyClaim.data))
  assert.equal(legacyClaim.data.pointsAmount,8)
  assert.equal(await db.redemptionPacketAttempt.count({where:{packetId:legacy.id}}),0)
})
