import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { WebSocketServer } from 'next/dist/compiled/ws'
import { createWebAccountHandle } from '../lib/web-account-session-fence'
import { webAccountCookieName } from '../lib/web-account-web-policy'
import { webAccountCookieValues } from '../lib/web-account-ingress'
import { webAccountDocumentBootstrap } from '../lib/web-account-document-bootstrap'
import { admitWebAccountSocketMessage, attachWebAccountSocketFence, authorizeWebAccountSocketLease, readWebAccountSocketProtocol, revokeWebAccountSockets, sendWebAccountSocketFrame } from '../lib/web-account-socket-fence'
import type { WebAccountActor } from '../lib/web-account-store'

const handle=createWebAccountHandle().handle
const original={containerId:'group-a',slotId:'slot-a',userId:'user-a',generation:1}
const replacement={containerId:'group-a',slotId:'slot-b',userId:'user-b',generation:2}
const other={containerId:'group-other',slotId:'other-slot',userId:'user-a',generation:1}
const protocol='ecfc-account-view-v1.group-a.1'
const tick=()=>new Promise<void>(done=>setImmediate(done))

function fakeSocket() {
  const frames:string[]=[]
  const closures:number[]=[]
  return {readyState:1,frames,closures,send:(data:string)=>{frames.push(data)}, close:(code=1000)=>{closures.push(code)}}
}
test('WebSocket asserts only the cookie-resolved immutable browser view; missing and foreign views fail closed', async()=>{
  const resolver=async(value:string)=>value===handle?original:null
  assert.deepEqual(readWebAccountSocketProtocol(protocol),{containerId:'group-a',generation:1})
  for(const value of [undefined,protocol+',other','ecfc-account-view-v1.group-a.0','ecfc-account-view-v1.group-a.2','ecfc-account-view-v1.group-other.1']) {
    assert.equal(await authorizeWebAccountSocketLease(handle,value,resolver),null)
  }
  assert.equal(await authorizeWebAccountSocketLease(createWebAccountHandle().handle,protocol,resolver),null)
  assert.deepEqual((await authorizeWebAccountSocketLease(handle,protocol,resolver))?.actor,original)
})
test('durable switch revokes the old browser generation including pending outgoing and incoming frames, but not other browsers', async()=>{
  let active:WebAccountActor|null=original
  let resolvePending:(actor:WebAccountActor|null)=>void=()=>assert.fail('resolver missing')
  const old=fakeSocket(), independent=fakeSocket(), legacy=fakeSocket()
  const oldBinding=attachWebAccountSocketFence(old,{handle,actor:original},()=>new Promise(done=>{resolvePending=done}))
  const otherBinding=attachWebAccountSocketFence(independent,{handle,actor:other},async()=>other)
  try {
    assert.ok(sendWebAccountSocketFrame(old,'old private frame'))
    const inbound=admitWebAccountSocketMessage(old)
    await tick()
    active=replacement
    revokeWebAccountSockets(original.containerId,replacement.generation)
    resolvePending(original)
    assert.equal(await inbound,false)
    await tick()
    assert.deepEqual(old.frames,[])
    assert.deepEqual(old.closures,[4409])
    assert.equal(sendWebAccountSocketFrame(old,'late hub callback'),false)
    const next=fakeSocket()
    const binding=attachWebAccountSocketFence(next,{handle,actor:replacement},async()=>active)
    try {
      assert.equal(await admitWebAccountSocketMessage(next),true)
      assert.ok(sendWebAccountSocketFrame(next,'new private frame'))
      assert.ok(sendWebAccountSocketFrame(independent,'another browser'))
      assert.ok(sendWebAccountSocketFrame(legacy,'legacy or native'))
      await tick()
      assert.deepEqual(next.frames,['new private frame'])
      assert.deepEqual(independent.frames,['another browser'])
      assert.deepEqual(legacy.frames,['legacy or native'])
      active=null // password reset/revocation in another process, no notification
      assert.ok(sendWebAccountSocketFrame(next,'must not leak after revocation'))
      await tick()
      assert.deepEqual(next.frames,['new private frame'])
      assert.deepEqual(next.closures,[4409])
    } finally {binding.dispose()}
  } finally {oldBinding.dispose();otherBinding.dispose()}
})
test('temporary authorization outage retires only the affected socket and never emits private data', async()=>{
  const socket=fakeSocket()
  const binding=attachWebAccountSocketFence(socket,{handle,actor:original},async()=>{throw Error('fixture network failure')})
  try {
    assert.ok(sendWebAccountSocketFrame(socket,'private'))
    assert.equal(await admitWebAccountSocketMessage(socket),false)
    await tick()
    assert.deepEqual(socket.frames,[])
    assert.deepEqual(socket.closures,[1011])
  } finally {binding.dispose()}
})

test('real Chromium WebSocket uses the fixed view subprotocol and closes on identity retirement', {skip:process.env.WEB_ACCOUNT_BROWSER_QA!=='1',timeout:30000},async()=>{
  let active:WebAccountActor|null=original
  let observed=''
  const server=createServer((_req,res)=>{res.setHeader('Content-Type','text/html');res.setHeader('Set-Cookie',webAccountCookieName+'='+handle+'; Path=/; Secure; HttpOnly; SameSite=Lax');res.end('<head><script>'+webAccountDocumentBootstrap({containerId:'group-a',generation:'1'})+'</script></head><body>fixture</body>')})
  const wss=new WebSocketServer({noServer:true})
  const resolver=async(value:string)=>value===handle?active:null
  server.on('upgrade',(req,socket,head)=>{
    observed=req.headers['sec-websocket-protocol'] as string
    const cookies=webAccountCookieValues(req.headers.cookie)
    void authorizeWebAccountSocketLease(cookies.length===1?cookies[0]:'',req.headers['sec-websocket-protocol'],resolver).then(lease=>{
      if(!lease){socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');return}
      assert.equal(req.url,'/ws')
      wss.handleUpgrade(req,socket,head,ws=>{
        const binding=attachWebAccountSocketFence(ws,lease,resolver)
        ws.on('close',binding.dispose)
        ws.on('message',data=>{void admitWebAccountSocketMessage(ws).then(ok=>{if(ok)sendWebAccountSocketFrame(ws,'echo:'+String(data))})})
        sendWebAccountSocketFrame(ws,'actor:'+lease.actor.userId)
      })
    })
  })
  server.listen(0,'127.0.0.1');await once(server,'listening')
  const address=server.address();assert.ok(address&&typeof address!=='string')
  const browser=await chromium.launch()
  try{
    const addressUrl='http://localhost:'+address.port+'/'
    const context=await browser.newContext()
    const page=await context.newPage()
    await page.goto(addressUrl)
    await page.evaluate(`window.fixtureFrames=[]; window.fixtureWs=new WebSocket('ws://'+location.host+'/ws');window.fixtureWs.onmessage=e=>window.fixtureFrames.push(e.data)`)
    await page.waitForFunction('window.fixtureFrames.includes("actor:user-a")')
    assert.equal(observed,protocol)
    assert.equal(await page.evaluate(()=>document.cookie.includes('ecfc-web-accounts')),false)
    await page.evaluate('window.fixtureWs.send("original")')
    await page.waitForFunction('window.fixtureFrames.includes("echo:original")')
    active=replacement
    revokeWebAccountSockets(original.containerId,replacement.generation)
    await page.waitForFunction('window.fixtureWs.readyState===WebSocket.CLOSED')
    await page.evaluate('window.dispatchEvent(new Event("ecfc:account-view-invalidated"))')
    assert.equal(await page.evaluate(`(()=>{try{new WebSocket('ws://'+location.host+'/ws');return false}catch{return true}})()`),true)
    assert.deepEqual(await page.evaluate('window.fixtureFrames'),['actor:user-a','echo:original'])
  }finally{
    await browser.close()
    for(const ws of wss.clients)ws.terminate()
    wss.close()
    server.closeAllConnections()
    await new Promise<void>(done=>server.close(()=>done()))
  }
})
