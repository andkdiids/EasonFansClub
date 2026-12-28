import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { boundedPacketDatabaseUrl,createPacketHttpServer,packetHttpPath } from '../lib/redemption-packet-http'
import { getWebAccountRequestActor,withWebAccountIngress } from '../lib/web-account-ingress'
import { webAccountCookieName } from '../lib/web-account-web-policy'

test('dedicated Prisma URL caps only pool parameters and retains TLS',()=>{
  const url=new URL(boundedPacketDatabaseUrl('mysql://qa:only@127.0.0.1:3306/qa?sslaccept=strict&sslcert=cert&connection_limit=30&pool_timeout=60'))
  assert.equal(url.searchParams.get('sslaccept'),'strict')
  assert.equal(url.searchParams.get('sslcert'),'cert')
  assert.equal(url.searchParams.get('connection_limit'),'4')
  assert.equal(url.searchParams.get('pool_timeout'),'2')
  assert.equal(url.searchParams.get('connect_timeout'),'3')
  assert.throws(()=>boundedPacketDatabaseUrl('postgres://u:p@localhost/db'))
})
test('loopback packet ingress preserves pinned identity and admission limit',async()=>{
  const first={userId:'a',containerId:'group',generation:1,slotId:'a'}, second={...first,userId:'b',generation:2,slotId:'b'}
  let current=first, held=false, active=0
  let release!:()=>void
  let entered!:()=>void
  const gate=new Promise<void>(r=>{release=r}), allEntered=new Promise<void>(r=>{entered=r})
  const dispatch=withWebAccountIngress(async(req,res)=>{
    const actor=getWebAccountRequestActor()
    if(req.url?.includes('slow')){
      active++; if(active===12)entered()
      await gate;active--
    }
    res.end(actor?.userId??'ordinary')
  },async handle=>handle==='isolated'?current:null,()=>true)
  const runtime=createPacketHttpServer(dispatch,'1'.repeat(40),()=>held)
  runtime.listen(0,'127.0.0.1')
  await once(runtime,'listening')
  const addr=runtime.address();assert.ok(addr&&typeof addr!=='string')
  const base='http://127.0.0.1:'+addr.port
  const send=(generation:number,path=packetHttpPath)=>fetch(base+path,{headers:{cookie:webAccountCookieName+'=isolated','x-ecfc-account-container':'group','x-ecfc-account-generation':String(generation)}})
  try{
    const health=await fetch(base+'/healthz')
    assert.deepEqual(await health.json(),{ok:true,service:'redemption-packet-http',release:'1'.repeat(40)})
    assert.equal((await fetch(base+'/api/admin/redemption-codes/packets')).status,404)
    assert.equal((await fetch(base+packetHttpPath,{method:'PUT'})).status,405)
    assert.equal((await fetch(base+packetHttpPath,{method:'POST',body:'x'.repeat(8193)})).status,413)
    assert.equal(await (await send(1)).text(),'a')
    const inflight=Array.from({length:12},()=>send(1,packetHttpPath+'?slow=1'))
    await allEntered
    const busy=await send(1)
    assert.equal(busy.status,503);assert.equal((await busy.json()).code,'PACKET_BUSY')
    current=second;release()
    assert.deepEqual(await Promise.all(inflight.map(async p=>(await p).text())),Array(12).fill('a'))
    assert.equal((await send(1)).status,409)
    assert.equal(await (await send(2)).text(),'b')
    held=true
    assert.equal((await send(2)).status,503)
  }finally{release();runtime.closeAllConnections();await new Promise<void>(r=>runtime.close(()=>r()))}
})
test('deployment drains before DB migration and keeps packet runtime off until explicit enable',()=>{
  const s=readFileSync('scripts/deploy-production-git.sh','utf8')
  assert.ok(s.indexOf('packet_http_stop || die')<s.indexOf('database_migration_started=true'))
  assert.ok(readFileSync('scripts/deploy-safety.sh','utf8').includes('PACKET_HTTP_RELEASE_SHA_MATCH='))
  const gateway=readFileSync('deploy/nginx/ecfc-packet-http-location.conf.example','utf8')
  assert.match(gateway,/location = \/api\/redemption-codes\/packets/)
  assert.match(gateway,/proxy_next_upstream off;/)
  assert.match(gateway,/proxy_pass_request_headers off;/)
  assert.match(gateway,/proxy_set_header X-ECFC-Account-Generation/)
  const server=readFileSync('server.ts','utf8')
  assert.ok(server.indexOf("if(process.env.REDEMPTION_PACKET_HTTP_RUNTIME==='1')")<server.indexOf('const stopGlobalPointsGrantWorker'))
})

test('graceful drain waits for an abandoned request to finish the original dispatch',async()=>{
  let entered!:()=>void,release!:()=>void
  const inside=new Promise<void>(r=>{entered=r}),gate=new Promise<void>(r=>{release=r})
  const runtime=createPacketHttpServer(async(_req,res)=>{entered();await gate;res.end('settled')},'2'.repeat(40),()=>false)
  runtime.listen(0,'127.0.0.1');await once(runtime,'listening')
  const addr=runtime.address();assert.ok(addr&&typeof addr!=='string')
  const controller=new AbortController()
  const call=fetch('http://127.0.0.1:'+addr.port+packetHttpPath,{method:'POST',body:'{}',signal:controller.signal}).catch(()=>null)
  try{
    await inside
    controller.abort();await call
    let drained=false
    const stopping=runtime.drain(3000).then(result=>{drained=result;return result})
    // The client has abandoned its response but its dispatch remains active.
    await new Promise(r=>setTimeout(r,50))
    assert.equal(drained,false)
    const snapshot=runtime.drainDiagnostics()
    assert.equal(snapshot.activeDispatches,1)
    assert.equal(snapshot.disconnectedButActive,1)
    assert.equal(snapshot.draining,true)
    release();assert.equal(await stopping,true)
    assert.equal(runtime.drainDiagnostics().activeDispatches,0)
  }finally{release();runtime.closeAllConnections()}
})
test('drain timeout is an explicit failure while dispatch is unresolved',async()=>{
  let entered!:()=>void,release!:()=>void
  const inside=new Promise<void>(r=>{entered=r}),gate=new Promise<void>(r=>{release=r})
  const runtime=createPacketHttpServer(async(_req,res)=>{entered();await gate;res.end()},'3'.repeat(40),()=>false)
  runtime.listen(0,'127.0.0.1');await once(runtime,'listening')
  const addr=runtime.address();assert.ok(addr&&typeof addr!=='string')
  const c=new AbortController()
  const call=fetch('http://127.0.0.1:'+addr.port+packetHttpPath,{method:'POST',body:'{}',signal:c.signal}).catch(()=>null)
  try{
    await inside;c.abort();await call
    assert.equal(await runtime.drain(20),false)
    const snapshot=runtime.drainDiagnostics()
    assert.equal(snapshot.activeDispatches,1)
    assert.equal(snapshot.disconnectedButActive,1)
    assert.ok(snapshot.oldestDispatchMs>=0)
  }finally{release();runtime.closeAllConnections()}
})

test('finished HTTP response cannot release an unresolved dispatch during drain',async()=>{
  let entered!:()=>void,release!:()=>void
  const inside=new Promise<void>(r=>{entered=r}),gate=new Promise<void>(r=>{release=r})
  const runtime=createPacketHttpServer(async(_req,res)=>{res.end('receipt');entered();await gate},'4'.repeat(40),()=>false)
  runtime.listen(0,'127.0.0.1');await once(runtime,'listening')
  const addr=runtime.address();assert.ok(addr&&typeof addr!=='string')
  try{
    const receipt=await fetch('http://127.0.0.1:'+addr.port+packetHttpPath,{method:'POST',body:'private-payload'})
    assert.equal(await receipt.text(),'receipt')
    await inside
    let finished=false
    const stopping=runtime.drain(3000).then(result=>{finished=result;return result})
    await new Promise(r=>setTimeout(r,50))
    const snapshot=runtime.drainDiagnostics()
    assert.equal(finished,false)
    assert.equal(snapshot.activeDispatches,1)
    assert.equal(snapshot.finishedResponseButActive,1)
    assert.equal(snapshot.disconnectedButActive,0)
    assert.doesNotMatch(JSON.stringify(snapshot),/private-payload|127\.0\.0\.1|\/api\//)
    release()
    assert.equal(await stopping,true)
    assert.equal(runtime.drainDiagnostics().activeDispatches,0)
  }finally{release();runtime.closeAllConnections()}
})

test('the production systemd template retains the measured bounded runtime and restart envelope',()=>{
  const unit=readFileSync('deploy/systemd/ecfc-packet-http.service.example','utf8')
  for(const setting of ['Environment=NODE_OPTIONS=--max-old-space-size=640','MemoryHigh=768M','MemoryMax=1G','CPUQuota=100%','TasksMax=128','Restart=on-failure','RestartSec=10','StartLimitIntervalSec=180','StartLimitBurst=3','LimitCORE=0']){
    assert.ok(unit.split(/\r?\n/).includes(setting),setting)
  }
  assert.equal(new URL(boundedPacketDatabaseUrl('mysql://qa@127.0.0.1:3306/qa')).searchParams.get('connection_limit'),'4')
})
