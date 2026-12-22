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
