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
