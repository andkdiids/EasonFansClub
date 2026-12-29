import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
const require=createRequire(import.meta.url)
const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{path:string;text:string}[]}>}
test('existing verified user enters account management and automatically establishes once without credentials', {skip:process.env.WEB_ACCOUNT_BROWSER_QA!=='1',timeout:30000},async()=>{
  const result=await esbuild.build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {AccountSwitcherPanel} from './components/AccountSwitcherPanel'
    createRoot(document.getElementById('root')).render(<AccountSwitcherPanel snapshot={{view:null,accounts:[],maxSlots:5}} ownerId="fixture-a" autoEstablish
       beforeChange={async()=>true} onIdentityChange={()=>window.confirmed=true}
       onUncertainOutcome={()=>window.failed=true} />)
  `},bundle:true,jsx:'automatic',platform:'browser',write:false,outdir:'account-panel-fixture',alias:{'@':process.cwd()},
  loader:{'.css':'local-css'},external:['/badge-foil/*','/fonts/*'],define:{'process.env.NODE_ENV':'"production"'},banner:{js:'var process={env:{}};'}})
  const browser=await chromium.launch()
  try{
    const page=await browser.newPage()
    const calls:unknown[]=[]
    const js=result.outputFiles.find(file=>file.path.endsWith('.js'))!
    await page.route('https://account-panel.fixture/**',async route=>{
      const path=new URL(route.request().url()).pathname
      if(path==='/api/auth/web-accounts'){
        calls.push(route.request().postDataJSON())
        await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,code:'ESTABLISHED',data:{view:{containerId:'fixture-group',generation:'1'}}})})
      }else if(path==='/fixture.js')await route.fulfill({contentType:'application/javascript',body:js.text})
      else await route.fulfill({contentType:'text/html',body:'<main id="root"></main><script src="/fixture.js"></script>'})
    })
    await page.goto('https://account-panel.fixture/settings/accounts')
    await page.waitForFunction('window.confirmed===true')
    assert.deepEqual(calls,[{action:'establish',expectedUserId:'fixture-a'}])
    assert.equal(await page.evaluate('window.failed===true'),false)
  }finally{await browser.close()}
})

test('foreground refresh keeps a pinned account snapshot on temporary failure and updates expiry reasons only from server', {skip:process.env.WEB_ACCOUNT_BROWSER_QA!=='1',timeout:30000},async()=>{
  const result=await esbuild.build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
    import React from 'react'
    import {createRoot} from 'react-dom/client'
    import {AccountSwitcherSettings} from './components/AccountSwitcherSettings'
    createRoot(document.getElementById('root')).render(<AccountSwitcherSettings ownerId="fixture-a" uid={1} view={{containerId:'fixture-group',generation:'1'}} />)
  `},bundle:true,jsx:'automatic',platform:'browser',write:false,outdir:'account-settings-refresh-fixture',alias:{'@':process.cwd()},
  loader:{'.css':'local-css'},external:['/badge-foil/*','/fonts/*'],define:{'process.env.NODE_ENV':'"production"'},banner:{js:'var process={env:{}};'}})
  let mode:'valid'|'security'|'unavailable'|'stale'='valid'
  const browser=await chromium.launch()
  try {
    const page=await browser.newPage()
    const js=result.outputFiles.find(file=>file.path.endsWith('.js'))!
    const views:string[]=[]
    await page.route('https://account-refresh.fixture/**',async route=>{
      const path=new URL(route.request().url()).pathname
      if(path==='/api/auth/web-accounts'){
        assert.equal(route.request().method(),'GET')
        const headers=route.request().headers()
        views.push(headers['x-ecfc-account-container']+':'+headers['x-ecfc-account-generation'])
        if(mode==='unavailable'||mode==='stale'){
          await route.fulfill({status:mode==='unavailable'?503:409,contentType:'application/json',body:JSON.stringify({ok:false,code:mode==='unavailable'?'IDENTITY_UNAVAILABLE':'STALE_ACCOUNT_VIEW'})})
          return
        }
        await route.fulfill({contentType:'application/json',body:JSON.stringify({ok:true,code:'OK',data:{view:{containerId:'fixture-group',generation:'1'},accounts:[
          {slotId:'fixture-a',uid:1,nickname:'Fixture Current',current:true,status:'VALID',avatarUrl:null,frame:null},
          {slotId:'fixture-b',uid:2,nickname:'Fixture Other',current:false,status:mode==='security'?'EXPIRED':'VALID',...(mode==='security'?{expiryReason:'SECURITY'}:{}),avatarUrl:null,frame:null},
        ],maxSlots:5}})})
      }else if(path==='/fixture.js')await route.fulfill({contentType:'application/javascript',body:js.text})
      else await route.fulfill({contentType:'text/html',body:'<main id="root"></main><script src="/fixture.js"></script>'})
    })
    await page.goto('https://account-refresh.fixture/settings/accounts')
    await page.getByText('Fixture Other',{exact:true}).waitFor()
    mode='security'
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await page.getByText('需重新驗證',{exact:true}).waitFor()
    assert.equal(await page.getByText('登入已過期',{exact:true}).count(),0)
    mode='unavailable'
    await page.evaluate(()=>window.dispatchEvent(new Event('online')))
    await page.getByText('暫時無法更新登入狀態，請稍後重試。',{exact:false}).waitFor()
    assert.equal(await page.getByText('Fixture Current',{exact:true}).count(),1)
    assert.equal(await page.getByText('需重新驗證',{exact:true}).count(),1)
    mode='valid'
    await page.getByRole('button',{name:'重試',exact:true}).click()
    await page.getByText('可切換',{exact:true}).waitFor()
    assert.equal(await page.getByText('需重新驗證',{exact:true}).count(),0)
    mode='stale'
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await page.getByText('Fixture Other',{exact:true}).waitFor({state:'detached'})
    assert.ok(views.length>=5)
    assert.ok(views.every(v=>v==='fixture-group:1'))
  } finally { await browser.close() }
})
