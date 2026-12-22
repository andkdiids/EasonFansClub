import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'

const require = createRequire(import.meta.url)
const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as { build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> }
const source = `
  import { webAccountDocumentDraftGuard as guard } from './lib/web-account-draft-guard';
  import { listenForOtherDocumentDrafts, prepareOtherDocumentDrafts } from './lib/web-account-cross-tab-draft';
  let status = 'clean', saves = 0;
  guard.add({ownerId:'fixture', status:()=>status, fingerprint:()=>status,
    save:async()=>{await new Promise(r=>setTimeout(r,50));saves++;status='clean';return true;},
    discard:()=>{throw Error('remote discard forbidden')}});
  listenForOtherDocumentDrafts('fixture');
  window.fixture={set:(s)=>{status=s},saves:()=>saves,prepare:()=>prepareOtherDocumentDrafts(250,3000)};
`
for (const fallback of [false, true]) {
  test('actual two-tab draft preflight ' + (fallback ? 'storage fallback' : 'BroadcastChannel'), { skip: process.env.WEB_ACCOUNT_BROWSER_QA !== '1', timeout: 30000 }, async () => {
    const result = await esbuild.build({ stdin: { contents: source, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, platform: 'browser', format: 'iife' })
    const browser = await chromium.launch()
    try {
      const context = await browser.newContext()
      if (fallback) await context.addInitScript('Object.defineProperty(window,"BroadcastChannel",{value:undefined,configurable:true})')
      await context.route('https://web-account-draft.fixture/**', route => route.fulfill({ contentType:'text/html', body:'<script>'+result.outputFiles[0].text+'</script>' }))
      const first = await context.newPage()
      const second = await context.newPage()
      await first.goto('https://web-account-draft.fixture/one')
      await second.goto('https://web-account-draft.fixture/two')
      await second.evaluate('window.fixture.set("unsaved")')
      assert.equal(await first.evaluate('window.fixture.prepare()'), true)
      assert.equal(await second.evaluate('window.fixture.saves()'), 1)
      await second.evaluate('window.fixture.set("busy")')
      assert.equal(await first.evaluate('window.fixture.prepare()'), false)
      assert.equal(await second.evaluate('window.fixture.saves()'), 1)
      assert.equal(await first.evaluate('localStorage.length'), 0)
    } finally { await browser.close() }
  })
}

test('retired Chromium document preserves the original owner draft, retries storage failure, and never calls cloud save',{skip:process.env.WEB_ACCOUNT_BROWSER_QA!=='1',timeout:30000},async()=>{
 const source=`
 import React,{useEffect} from 'react'
 import {createRoot} from 'react-dom/client'
 import {WebAccountDocumentBoundary} from './components/WebAccountDocumentBoundary'
 import {webAccountDocumentDraftGuard as guard} from './lib/web-account-draft-guard'
 function OldEditor(){
   useEffect(()=>{
     let status='unsaved',fail=true
     const payload='original unsaved contents'
     const remove=guard.add({ownerId:'fixture-a',status:()=>status,fingerprint:()=>payload,
       save:async()=>{await fetch('/api/cloud-save',{method:'POST'});return false},
       discard:()=>{throw Error('retired content cannot be discarded')},
       recoverLocal:async()=>{if(fail)return false;localStorage.setItem('fixture-a:recovery',payload);if(localStorage.getItem('fixture-a:recovery')!==payload)return false;status='clean';return true}})
     window.fixtureOld={allow:()=>{fail=false}}
     return remove
   },[])
   return <p id="private-old">Original private editor</p>
 }
 createRoot(document.getElementById('root')).render(<WebAccountDocumentBoundary ownerId="fixture-a" view={{containerId:'fixture-group',generation:'1'}}><OldEditor/></WebAccountDocumentBoundary>)
 `
 const result=await esbuild.build({stdin:{contents:source,resolveDir:process.cwd(),loader:'tsx'},alias:{'@':process.cwd()},bundle:true,write:false,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},format:'iife'})
 const browser=await chromium.launch()
 try{
  const context=await browser.newContext()
  let changed=false,cloudWrites=0
  await context.route('https://web-account-draft.fixture/**',async route=>{
   const pathname=new URL(route.request().url()).pathname
   if(pathname==='/api/auth/web-accounts'){
     if(route.request().method()==='HEAD')return route.fulfill({status:changed?409:204})
     return route.fulfill({json:{ok:true,code:'UNCHANGED'}})
   }
   if(pathname==='/api/cloud-save'){cloudWrites++;return route.fulfill({status:409})}
   if(pathname==='/settings/accounts')return route.fulfill({contentType:'text/html',body:'<h1>New verified account</h1>'})
   return route.fulfill({contentType:'text/html',body:'<div id="root"></div><script>'+result.outputFiles[0].text+'</script>'})
  })
  const page=await context.newPage()
  await page.goto('https://web-account-draft.fixture/old-editor')
  await page.waitForFunction(()=>!!(window as unknown as {fixtureOld?:unknown}).fixtureOld)
  await page.locator('#private-old').waitFor()
  changed=true;await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  const retry=page.getByRole('button',{name:'保存原账号本机草稿并继续'})
  await retry.waitFor();assert.equal(await page.locator('#private-old').isVisible(),false)
  assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-a:recovery')),null)
  await page.evaluate('window.fixtureOld.allow()')
  await retry.click()
  await page.getByText('New verified account').waitFor()
  assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-a:recovery')),'original unsaved contents')
  assert.equal(await page.evaluate(()=>localStorage.getItem('fixture-b:recovery')),null)
  assert.equal(cloudWrites,0)
 }finally{await browser.close()}
})
