import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer,createConnection } from 'node:net'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

test('actual production Next packet listener: exact owner ledger, legacy, enrolled cookie + stale generation, mobile Bearer', {timeout:150_000},async()=>{
  const url=process.env.PACKET_RUNTIME_TEST_DATABASE_URL
  assert.ok(url,'disposable test DB URL required')
  const parsed=new URL(url)
  assert.ok(parsed.protocol==='mysql:'&&parsed.hostname==='127.0.0.1'&&Number(parsed.port)>1024&&parsed.pathname==='/ecfc_packet_runtime_qa','refusing non-isolated DB')
  Object.assign(process.env,{DATABASE_URL:url,NODE_ENV:'production',JWT_SECRET:'packet-runtime-qa-browser-secret-20261223',
    MOBILE_ACCESS_TOKEN_SECRET:'packet-runtime-qa-mobile-secret-20261223',REDEMPTION_PACKET_SECRET:'packet-runtime-qa-claim-secret-20261223',
    WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1:'1',WEB_MULTI_ACCOUNT_V1:'1',TRUSTED_CLIENT_IP_SOURCE:'nginx'})
  const db=new PrismaClient({datasources:{db:{url}}})
  const {prisma}=await import('../lib/prisma')
  const {createPacket}=await import('../lib/redemption-packets')
  const {authCookieName,createSessionToken}=await import('../lib/auth')
  const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth')
  const {webAccountStore}=await import('../lib/web-account-runtime')
  const {webAccountCookieName}=await import('../lib/web-account-web-policy')
  const temporary=createServer()
  temporary.listen(0,'127.0.0.1');await once(temporary,'listening')
  const addr=temporary.address();assert.ok(addr&&typeof addr!=='string')
  const port=addr.port;await new Promise<void>(r=>temporary.close(()=>r()))
  const release='1'.repeat(40)
  const child=spawn(process.execPath,['--import','tsx','scripts/packet-http.ts'],{env:{...process.env,PACKET_HTTP_QA:'1',PACKET_HTTP_PORT:String(port),DEPLOY_SHA:release,NEXT_TELEMETRY_DISABLED:'1'},stdio:['ignore','pipe','pipe'],windowsHide:true})
  let log=''
  for(const stream of [child.stdout,child.stderr])stream.on('data',data=>{log=(log+data).slice(-4000)})
  const base='http://127.0.0.1:'+port,path='/api/redemption-codes/packets'
  const request=(body:unknown,headers:Record<string,string>={})=>fetch(base+path,{method:'POST',redirect:'manual',headers:{'Content-Type':'application/json',Origin:base,'X-ECFC-Client-IP':'198.51.100.42',...headers},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)})
  try{
    for(let i=0;i<120;i++){
      if(child.exitCode!==null)throw Error('packet child exited: '+log)
      const ready=await fetch(base+'/healthz',{signal:AbortSignal.timeout(1000)}).catch(()=>null)
      if(ready?.ok){assert.deepEqual(await ready.json(),{ok:true,service:'redemption-packet-http',release});break}
      if(i===119)throw Error('packet readiness failed: '+log)
      await new Promise(r=>setTimeout(r,250))
    }
    assert.equal((await fetch(base+'/api/health/live')).status,404)
    assert.equal((await fetch(base+path)).status,401)
    const make=async()=>{
      const name='packet-runtime-qa-'+randomUUID()
      return db.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'synthetic-only',points:0,status:'ACTIVE',Profile:{create:{displayName:name}}}})
    }
    const [operator,a,b]=await Promise.all([make(),make(),make()])
    const password='runtime-'+randomUUID()
    const packet=await createPacket(operator.id,{name:'Synthetic runtime packet',password,expiryMode:'UNTIL_SOLD_OUT',totalSlots:3,publish:true,reward:{type:'POINTS',points:17}})
    const common={password,packetId:packet.id}
    const token=await createSessionToken(a)
    const legacy={Cookie:authCookieName+'='+token}
    assert.equal((await request({...common,action:'LOOKUP'},legacy)).status,200)
    assert.equal((await request({...common,action:'LOOKUP'},{...legacy,Origin:'https://other.invalid','Sec-Fetch-Site':'cross-site'})).status,403)
    const login=(userId:string)=>({userId,authenticatedAt:new Date(),expiresAt:new Date(Date.now()+600000)})
    const group=await webAccountStore.establish(login(a.id),900)
    if(group.code!=='ESTABLISHED')throw Error('isolated group setup failed')
    const view={containerId:group.actor.containerId,generation:String(group.actor.generation)}
    const browser={Cookie:webAccountCookieName+'='+group.handle,'X-ECFC-Account-Container':view.containerId,'X-ECFC-Account-Generation':view.generation}
    assert.equal((await request({...common,action:'LOOKUP'},browser)).status,200)
    const claim={...common,action:'CLAIM',requestKey:randomUUID()}
    const response=await request(claim,browser);assert.equal(response.status,200,await response.clone().text())
    const receipt=await response.json();assert.equal(receipt.pointsAmount,17)
    const replay=await request(claim,browser);assert.equal(replay.status,200);assert.equal((await replay.json()).id,receipt.id)
    const switched=await webAccountStore.addOrReverify(group.handle,view,login(b.id),5)
    if(switched.code!=='SAVED')throw Error('isolated switch failed')
    assert.equal((await request(claim,browser)).status,409)
    const next={...browser,'X-ECFC-Account-Generation':String(switched.actor.generation)}
    const peek=await request({...common,action:'LOOKUP'},next);assert.equal(peek.status,200);assert.deepEqual((await peek.json()).mine,[])
    const mobileUser=await getMobileUserById(b.id);assert.ok(mobileUser)
    const mobile=await issueMobileSession(mobileUser)
    const mobileClaim=await request({...common,action:'CLAIM',requestKey:randomUUID()},{Authorization:'Bearer '+mobile.accessToken})
    assert.equal(mobileClaim.status,200,await mobileClaim.clone().text());assert.equal((await mobileClaim.json()).pointsAmount,17)
    const users=await db.user.findMany({where:{id:{in:[a.id,b.id]}},select:{points:true}})
    assert.deepEqual(users.map(x=>x.points).sort(),[17,17])
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId:packet.id}}),2)
    const ledger=await db.pointLog.findUniqueOrThrow({where:{businessKey:'redemption:packet-'+receipt.id}})
    assert.equal(ledger.after-ledger.before,17)
    // Authentic-looking but incomplete raw transport cannot enter the claim
    // path. The exact old Next clone could stay pending after this disconnect.
    const interrupted=Buffer.from(JSON.stringify({...common,action:'CLAIM',requestKey:randomUUID()}))
    const socket=createConnection({port,host:'127.0.0.1'})
    try{
      await once(socket,'connect')
      socket.write('POST '+path+' HTTP/1.1\r\nHost: 127.0.0.1:'+port+'\r\nOrigin: '+base+'\r\nAuthorization: Bearer '+mobile.accessToken+'\r\nContent-Type: application/json\r\nContent-Length: '+interrupted.length+'\r\n\r\n')
      socket.write(interrupted.subarray(0,interrupted.length-2))
      await new Promise(r=>setTimeout(r,80))
    }finally{socket.destroy();await once(socket,'close')}
    assert.equal((await request({...common,action:'LOOKUP'},next)).status,200)
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId:packet.id}}),2)
    assert.deepEqual((await db.user.findMany({where:{id:{in:[a.id,b.id]}},select:{points:true}})).map(x=>x.points).sort(),[17,17])
    const stopped=once(child,'exit');child.kill('SIGTERM');const [code,signal]=await stopped
    assert.equal(signal,null,log);assert.equal(code,0,log)
  }finally{
    if(child.exitCode===null){const exited=once(child,'exit');child.kill();await exited}
    await Promise.all([db.$disconnect(),prisma.$disconnect()])
  }
})
