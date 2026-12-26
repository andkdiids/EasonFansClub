import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { withWebAccountIngress, getWebAccountRequestActor } from '../lib/web-account-ingress'
import { webAccountCookieName } from '../lib/web-account-web-policy'
import { pinWebAccountMediaURL, readWebAccountMediaReadView, stripWebAccountMediaReadView, isWebAccountProtectedMediaPath } from '../lib/web-account-media-view'
import { createStaticBadgeHandler } from '../lib/badge-static-handler'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

const key='badges/fixture/public.png'
const path='/api/badge-static?key='+encodeURIComponent(key)
const view={view:{containerId:'group-fixture',generation:'1'},legacyView:null}
const legacy={view:null,legacyView:{ownerId:'fixture-legacy',sessionVersion:'a'.repeat(64)}}

test('static badge native media pins exact GET path and preserves original publication key',()=>{
  for (const scope of [view,legacy]) {
    const pinned=pinWebAccountMediaURL(path,'https://ecfc.fans',scope)
    assert.notEqual(pinned,path)
    const read=readWebAccountMediaReadView(pinned)
    assert.deepEqual(read.view,scope.view)
    assert.deepEqual(read.legacyView,scope.legacyView)
    assert.equal(stripWebAccountMediaReadView(pinned),path)
    assert.equal(pinWebAccountMediaURL(pinned,'https://ecfc.fans',scope),pinned)
  }
  assert.equal(isWebAccountProtectedMediaPath('/api/badge-static/other'),false)
  assert.equal(isWebAccountProtectedMediaPath('/api/badges'),false)
  assert.equal(pinWebAccountMediaURL('https://evil.invalid'+path,'https://ecfc.fans',view),'https://evil.invalid'+path)
})

async function fixture(bundle?:string){
  const source=await sharp({create:{width:16,height:16,channels:4,background:{r:8,g:82,b:99,alpha:1}}}).png().toBuffer()
  let generation=1
  let artworkReads=0
  const requests: {path:string;actor:string|undefined}[]=[]
  const handler=createStaticBadgeHandler({
    caller:()=> 'fixture', loadPublished:async()=>new Set([key]),
    fetchPublished:async requested=>{assert.equal(requested,key);artworkReads++;return new Response(Uint8Array.from(source))},
  })
  const ingress=withWebAccountIngress(async(req,res)=>{
    const target=req.url??''
    requests.push({path:target,actor:getWebAccountRequestActor()?.userId})
    const result=await handler(new Request('http://fixture'+target))
    res.writeHead(result.status,Object.fromEntries(result.headers))
    res.end(Buffer.from(await result.arrayBuffer()))
  },async cookie=>cookie==='fixture-handle'?{userId:'fixture-'+generation,slotId:'slot-'+generation,containerId:'group-fixture',generation}:null,()=>true)
  const server=createServer((req,res)=>{
    if(req.url==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><div id="root"></div><script src="/bundle.js"></script>');return}
    if(req.url==='/bundle.js'){res.setHeader('Content-Type','application/javascript');res.end(bundle??'');return}
    // Synthetic cookie is injected only inside this private fixture; no production credentials or data.
    req.headers.cookie=webAccountCookieName+'=fixture-handle'
    void ingress(req,res)
  })
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const address=server.address()
  assert.ok(address&&typeof address!=='string')
  return {origin:'http://127.0.0.1:'+address.port,requests, switchAccount:()=>{generation=2}, reads:()=>artworkReads,
    close:()=>{server.closeAllConnections();return new Promise<void>(resolve=>server.close(()=>resolve()))}}
}

test('real HTTP ingress strips badge assertion only for current actor, rejects stale and unpublished',async()=>{
  const f=await fixture()
  try{
    const pinned=pinWebAccountMediaURL(path,f.origin,view)
    assert.equal((await fetch(f.origin+path)).status,409)
    const ok=await fetch(f.origin+pinned)
    assert.equal(ok.status,200)
    assert.equal(ok.headers.get('content-type'),'image/webp')
    assert.equal((await sharp(Buffer.from(await ok.arrayBuffer())).metadata()).width,16)
    assert.deepEqual(f.requests,[{path,actor:'fixture-1'}])
    assert.equal((await fetch(f.origin+pinned,{method:'POST'})).status,409)
    const unpublished=pinWebAccountMediaURL('/api/badge-static?key=badges%2Ffixture%2Fsecret.png',f.origin,view)
    assert.equal((await fetch(f.origin+unpublished)).status,404)
    assert.equal(f.reads(),1)
    f.switchAccount()
    assert.equal((await fetch(f.origin+pinned)).status,409)
    const fresh=pinWebAccountMediaURL(path,f.origin,{view:{containerId:'group-fixture',generation:'2'},legacyView:null})
    assert.equal((await fetch(f.origin+fresh)).status,200)
    assert.equal(f.requests.at(-1)?.actor,'fixture-2')
  } finally{await f.close()}
})

test('friend list and private chat summary badges load through real account-fenced HTTP in Chromium and WebKit', {
  skip:process.env.BADGE_STATIC_BROWSER_QA!=='1',timeout:60000,
},async()=>{
  const code=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import {UserDisplayName} from './components/UserDisplayName'
    import {WebAccountMediaProvider} from './components/WebAccountMedia'
    const badge={id:'b',name:'Public artwork',imageUrl:'https://media.ecfc.fans/media/badges/fixture/public.png',effectType:'NONE',position:0}
    createRoot(document.getElementById('root')).render(<WebAccountMediaProvider origin={location.origin} documentView={${JSON.stringify(view)}}><main><section id="friends"><UserDisplayName name="Friend" badges={[badge]} badgePresentation="summary" compact/></section><header id="chat"><UserDisplayName name="Friend" badges={[badge]} badgePresentation="summary" compact/></header></main></WebAccountMediaProvider>)
  `)
  const f=await fixture(code.js)
  try{
    for(const engine of [chromium,webkit]){
      const browser=await engine.launch()
      try{
        const page=await browser.newPage({viewport:{width:390,height:844}})
        const response=page.waitForResponse(resp=>resp.url().includes('/api/badge-static?'))
        await page.goto(f.origin+'/')
        assert.equal((await response).status(),200)
        await page.waitForFunction(()=>[...document.querySelectorAll<HTMLImageElement>('img')].length===2&&[...document.querySelectorAll<HTMLImageElement>('img')].every(img=>img.complete&&img.naturalWidth>0))
        assert.equal(await page.locator('.user-badge-placeholder').count(),0)
        assert.equal(await page.locator('.badge-visual').count(),2)
        for(const src of await page.locator('img').evaluateAll(imgs=>imgs.map(img=>img.getAttribute('src')!))){
          assert.deepEqual(readWebAccountMediaReadView(src).view,view.view)
          assert.equal(stripWebAccountMediaReadView(src),path)
        }
      }finally{await browser.close()}
    }
    assert.equal(f.reads(),1,'same immutable artwork shares decoder cache')
  }finally{await f.close()}
})
