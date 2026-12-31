import assert from 'node:assert/strict'
import test from 'node:test'
import { once } from 'node:events'
import { createConnection } from 'node:net'
import { Agent, request as httpRequest } from 'node:http'
import { getCloneableBody } from 'next/dist/server/body-streams'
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

// Use the actual installed Next middleware clone, not a substitute stream.
test('incomplete packet body on disconnected transport never reaches business dispatch',async()=>{
  let entered=0
  const runtime=createPacketHttpServer(async(_req,res)=>{entered++;res.end('unexpected')},'5'.repeat(40),()=>false)
  runtime.listen(0,'127.0.0.1');await once(runtime,'listening')
  const addr=runtime.address();assert.ok(addr&&typeof addr!=='string')
  const client=createConnection({port:addr.port,host:'127.0.0.1'})
  try{
    await once(client,'connect')
    client.write('POST '+packetHttpPath+' HTTP/1.1\r\nHost: localhost\r\nContent-Length: 20\r\nContent-Type: application/json\r\n\r\n{"x":')
    const deadline=Date.now()+1000
    while(runtime.drainDiagnostics().activeDispatches!==1&&Date.now()<deadline)await new Promise(r=>setTimeout(r,5))
    assert.equal(runtime.drainDiagnostics().activeDispatches,1)
    client.destroy();await once(client,'close')
    assert.equal(await runtime.drain(1000),true)
    assert.equal(entered,0);assert.equal(runtime.drainDiagnostics().activeDispatches,0)
  }finally{client.destroy();runtime.closeAllConnections()}
})

test('complete POST body stays readable by actual Next clone after transport closes, while dispatch still owns admission',async()=>{
  let entered!:()=>void,release!:()=>void
  const inside=new Promise<void>(r=>{entered=r}),gate=new Promise<void>(r=>{release=r})
  const data=Buffer.from('{"text":"synthetic-测试"}')
  let verified=false
  const runtime=createPacketHttpServer(async(req,res)=>{
    entered();await gate
    const clone=getCloneableBody(req)
    const first:Buffer[]=[];for await(const chunk of clone.cloneBodyStream())first.push(Buffer.from(chunk))
    await clone.finalize()
    const second:Buffer[]=[];for await(const chunk of req)second.push(Buffer.from(chunk))
    assert.deepEqual(Buffer.concat(first),data);assert.deepEqual(Buffer.concat(second),data)
    assert.equal(req.method,'POST');assert.equal(req.url,packetHttpPath)
    assert.equal(req.headers.authorization,'Bearer synthetic-token')
    assert.equal(req.headers.cookie,'synthetic=only');assert.ok(res.destroyed)
    verified=true
  },'6'.repeat(40),()=>false)
  runtime.listen(0,'127.0.0.1');await once(runtime,'listening')
  const addr=runtime.address();assert.ok(addr&&typeof addr!=='string')
  const ctrl=new AbortController()
  const pending=fetch('http://127.0.0.1:'+addr.port+packetHttpPath,{method:'POST',body:data,headers:{authorization:'Bearer synthetic-token',cookie:'synthetic=only'},signal:ctrl.signal}).catch(()=>null)
  try{
    await inside;ctrl.abort();await pending
    const stopping=runtime.drain(2000)
    const deadline=Date.now()+1000
    while(runtime.drainDiagnostics().disconnectedButActive!==1&&Date.now()<deadline)await new Promise(r=>setTimeout(r,5))
    assert.equal(runtime.drainDiagnostics().activeDispatches,1)
    assert.equal(runtime.drainDiagnostics().disconnectedButActive,1)
    release();assert.equal(await stopping,true);assert.equal(verified,true)
  }finally{release();runtime.closeAllConnections()}
})

test('complete packet requests reuse the live keep-alive socket and preserve raw headers and exact byte contents',async()=>{
  const ports:number[]=[]
  const runtime=createPacketHttpServer(async(req,res)=>{
    const clone=getCloneableBody(req);const chunks:Buffer[]=[]
    for await(const chunk of clone.cloneBodyStream())chunks.push(Buffer.from(chunk))
    await clone.finalize()
    ports.push(req.socket.remotePort??0)
    const replay:Buffer[]=[];for await(const chunk of req)replay.push(Buffer.from(chunk))
    assert.deepEqual(Buffer.concat(replay),Buffer.concat(chunks))
    assert.ok(req.rawHeaders.includes('synthetic-identity'))
    res.end(Buffer.concat(replay))
  },'7'.repeat(40),()=>false)
  runtime.listen(0,'127.0.0.1');await once(runtime,'listening')
  const addr=runtime.address();assert.ok(addr&&typeof addr!=='string')
  const agent=new Agent({keepAlive:true,maxSockets:1})
  const send=(data:Buffer)=>new Promise<Buffer>((resolve,reject)=>{
    const call=httpRequest({host:'127.0.0.1',port:addr.port,path:packetHttpPath,method:'POST',agent,headers:{'Content-Length':data.length,'X-Test-Identity':'synthetic-identity'}},res=>{
      const out:Buffer[]=[];res.on('data',chunk=>out.push(Buffer.from(chunk)));res.on('end',()=>{if(res.statusCode!==200)reject(Error('HTTP '+res.statusCode));else resolve(Buffer.concat(out))});res.on('error',reject)
    });call.on('error',reject);call.end(data)
  })
  try{
    const one=Buffer.from('{"text":"测试"}'),two=Buffer.alloc(0)
    assert.deepEqual(await send(one),one);assert.deepEqual(await send(two),two)
    assert.equal(ports.length,2);assert.ok(ports[0]);assert.equal(ports[1],ports[0])
  }finally{agent.destroy();runtime.closeAllConnections();await new Promise<void>(r=>runtime.close(()=>r()))}
})
// An open but stalled sender is also bounded before the business handler.
test('incomplete open packet body times out without dispatch', {timeout:12000}, async()=>{
  let entered=0
  const runtime=createPacketHttpServer(async(_req,res)=>{entered++;res.end('unexpected')},'8'.repeat(40),()=>false)
  runtime.listen(0,'127.0.0.1');await once(runtime,'listening')
  const addr=runtime.address();assert.ok(addr&&typeof addr!=='string')
  const client=createConnection({port:addr.port,host:'127.0.0.1'})
  try{
    await once(client,'connect')
    const closed=once(client,'close')
    client.write('POST '+packetHttpPath+' HTTP/1.1\r\nHost: localhost\r\nContent-Length: 20\r\n\r\n{"x":')
    const deadline=Date.now()+1000
    while(runtime.drainDiagnostics().activeDispatches!==1&&Date.now()<deadline)await new Promise(r=>setTimeout(r,5))
    assert.equal(runtime.drainDiagnostics().activeDispatches,1)
    await closed
    assert.equal(await runtime.drain(1000),true);assert.equal(entered,0)
  }finally{client.destroy();runtime.closeAllConnections()}
})