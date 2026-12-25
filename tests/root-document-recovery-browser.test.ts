import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { DocumentRouteRecovery } from '../components/InlineRouteRecovery'
const localRequire=createRequire(import.meta.url)
const app=`
import React from 'react'
import { createRoot } from 'react-dom/client'
import RootError from './app/error'
const root=createRoot(document.getElementById('root'))
const error=Object.assign(new Error('isolated transient read failure'),{digest:location.search.includes('mode=transient')?'1234567890':'invalid-private-text'})
const failure=()=>root.render(<RootError error={error} reset={()=>{throw Error('React-only reset must not be called')}} />)
if(document.body.dataset.chunk==='old')fetch('/_next/static/old.js').then(res=>{if(!res.ok)failure()})
else if(document.body.dataset.failed==='yes')failure()
else root.render(<main>same-owner fixture data</main>)
`
for(const [name,engine] of [['chromium',chromium],['webkit',webkit]] as const){
  test('root recovery reloads a fresh same-origin document without changing session: '+name,{skip:process.env.ROOT_DOCUMENT_RECOVERY_BROWSER!=='1',timeout:60000},async t=>{
    const esbuild=createRequire(localRequire.resolve('tsx/package.json'))('esbuild') as {build(o:Record<string,unknown>):Promise<{outputFiles:{text:string}[]}>}
    const bundle=(await esbuild.build({stdin:{contents:app,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,platform:'browser',jsx:'automatic',tsconfig:'tsconfig.json'})).outputFiles[0].text
    const counts=new Map<string,number>();const cookies:string[]=[]
    const server=createServer((req,res)=>{
      const url=new URL(req.url||'/', 'http://127.0.0.1')
      if(url.pathname==='/fixture.js'){res.writeHead(200,{'content-type':'application/javascript'});res.end(bundle);return}
      if(url.pathname==='/_next/static/old.js'){res.writeHead(404);res.end('missing previous release chunk');return}
      if(url.pathname!=='/'&&url.pathname!=='/nested'&&url.pathname!=='/community'){res.writeHead(404);res.end();return}
      const mode=url.searchParams.get('mode')||'';const count=(counts.get(mode)||0)+1;counts.set(mode,count)
      cookies.push(req.headers.cookie||'')
      const failed=mode==='persistent'||(mode==='transient'&&count===1)
      const old=mode==='chunk'&&count===1
      res.writeHead(failed?503:200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'})
      if(mode==='nojs'){res.end(count===1?'<!doctype html><meta charset="utf-8">'+renderToStaticMarkup(createElement(DocumentRouteRecovery)):'<!doctype html><main>same-owner fixture data</main>');return}
      res.end('<!doctype html><meta charset="utf-8"><body data-failed="'+(failed?'yes':'no')+'" data-chunk="'+(old?'old':'new')+'"><div id="root"></div><script defer src="/fixture.js"></script></body>')
    })
    await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
    const address=server.address();assert.ok(address&&typeof address!=='string')
    const origin='http://127.0.0.1:'+address.port
    const browser=await engine.launch();t.after(()=>browser.close())
    const context=await browser.newContext(name==='webkit'?{viewport:{width:390,height:844},isMobile:true,hasTouch:true}:{})
    await context.addCookies([{name:'fixture-session',value:'same-owner',url:origin,httpOnly:true,sameSite:'Lax'}])
    const page=await context.newPage()
    for(const mode of ['transient','chunk','persistent']){
      const url=origin+'/community?mode='+mode+'#preserved'
      await page.goto(url);const retry=page.getByRole('link',{name:'重试'});await retry.waitFor()
      const reference=page.getByTestId('route-error-reference');await reference.waitFor()
      if(mode==='transient')assert.match(await reference.innerText(),/E-1234567890/)
      else assert.match(await reference.innerText(),/community \d{4}-\d{2}-\d{2}T/)
      assert.doesNotMatch(await reference.innerText(),/invalid-private-text|isolated transient read failure/)
      assert.equal(counts.get(mode),1)
      const navigation=page.waitForNavigation({waitUntil:'domcontentloaded'})
      await retry.click();await navigation
      assert.equal(page.url(),url);assert.equal(counts.get(mode),2)
      if(mode==='persistent'){await retry.waitFor();await page.waitForTimeout(200);assert.equal(counts.get(mode),2)}
      else await page.getByText('same-owner fixture data').waitFor()
    }
    const nojs=await browser.newContext({javaScriptEnabled:false})
    await nojs.addCookies([{name:'fixture-session',value:'same-owner',url:origin,httpOnly:true,sameSite:'Lax'}])
    const native=await nojs.newPage();const nativeUrl=origin+'/nested?mode=nojs&keep=1'
    await native.goto(nativeUrl);const nativeNav=native.waitForNavigation({waitUntil:'domcontentloaded'});await native.getByRole('link',{name:'重试'}).click();await nativeNav
    assert.equal(native.url(),nativeUrl);assert.equal(counts.get('nojs'),2);await native.getByText('same-owner fixture data').waitFor()
    assert.ok(cookies.every(cookie=>cookie==='fixture-session=same-owner'))
    assert.equal((await context.cookies()).find(cookie=>cookie.name==='fixture-session')?.value,'same-owner')
  })
}
