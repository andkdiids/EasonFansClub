import assert from 'node:assert/strict'
import test from 'node:test'
import React, {createElement} from 'react'
import {renderToString} from 'react-dom/server'
import {createRequire} from 'node:module'
import {chromium} from 'playwright'
import {AccountMediaImage,AccountMediaVideo,AccountMediaAudio,AccountMediaLink,WebAccountMediaProvider} from '../components/WebAccountMedia'
import { pinWebAccountMediaURL,readWebAccountMediaReadView,stripWebAccountMediaReadView,isWebAccountProtectedMediaPath } from '../lib/web-account-media-view'
const require=createRequire(import.meta.url)
const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{text:string}[]}>}
const origin='https://media-account.fixture'
const documentView={view:{containerId:'group-a',generation:'3'},legacyView:null}
const legacy={view:null,legacyView:{ownerId:'old-user',sessionVersion:'a'.repeat(64)}}
const frameAsset='/api/studio/frame-assets/frame-asset-qa'
const original='/api/entertainment/guess-song/sessions/fixture/audio?questionId=A%20B&requestKey=Z%2B1&x=1&x=2'
test('native media assertion admits only audited read routes and preserves exact original query encoding',()=>{
  const pinned=pinWebAccountMediaURL(original,origin,documentView)
  assert.equal(stripWebAccountMediaReadView(pinned),original)
  assert.deepEqual(readWebAccountMediaReadView(pinned).view,documentView.view)
  assert.equal(pinWebAccountMediaURL(pinned,origin,documentView),pinned)
  assert.throws(()=>pinWebAccountMediaURL(pinned,origin,{view:{...documentView.view,generation:'4'},legacyView:null}))
  const old=pinWebAccountMediaURL(original,origin,legacy)
  assert.deepEqual(readWebAccountMediaReadView(old).legacyView,legacy.legacyView)
  assert.equal(stripWebAccountMediaReadView(old),original)
  assert.equal(readWebAccountMediaReadView(old+'&ecfcAccountView=group-a&ecfcAccountGeneration=3').legacyView,null)
  const framePin=pinWebAccountMediaURL(frameAsset,origin,documentView)
  assert.equal(framePin,frameAsset+'?ecfcAccountView=group-a&ecfcAccountGeneration=3')
  assert.deepEqual(readWebAccountMediaReadView(framePin).view,documentView.view)
  assert.equal(stripWebAccountMediaReadView(framePin),frameAsset)
  const frameOld=pinWebAccountMediaURL(frameAsset,origin,legacy)
  assert.deepEqual(readWebAccountMediaReadView(frameOld).legacyView,legacy.legacyView)
  assert.equal(stripWebAccountMediaReadView(frameOld),frameAsset)
  assert.throws(()=>pinWebAccountMediaURL(framePin,origin,{view:{...documentView.view,generation:'4'},legacyView:null}))
  assert.equal(pinWebAccountMediaURL('https://external.example'+frameAsset,origin,documentView),'https://external.example'+frameAsset)
  for(const path of ['/api/studio/frame-assets','/api/studio/frame-assets/frame-asset-qa/delete','/api/media/live-photo/fixture/convert','/api/uploads/content-image','/api/admin/entertainment/guess-song/questions/fixture/audio','/api/activities/a/form-submissions/b','/api/me'])assert.equal(isWebAccountProtectedMediaPath(path),false)
  assert.equal(pinWebAccountMediaURL('https://external.example'+original,origin,documentView),'https://external.example'+original)
  assert.equal(pinWebAccountMediaURL('https://ecfc.fans/api/media/live-photo/fixture/cover','https://www.ecfc.fans',documentView),'/api/media/live-photo/fixture/cover?ecfcAccountView=group-a&ecfcAccountGeneration=3')
  assert.equal(pinWebAccountMediaURL('/images/placeholder.png',origin,documentView),'/images/placeholder.png')
})
function markup(){
  const prior=Object.getOwnPropertyDescriptor(globalThis,'React')
  Object.defineProperty(globalThis,'React',{value:React,configurable:true})
  try{return renderToString(createElement(WebAccountMediaProvider,{origin,documentView},createElement(React.Fragment,null,
    createElement(AccountMediaImage,{id:'cover',src:'/api/media/live-photo/fixture/cover'}),
    createElement(AccountMediaImage,{id:'frame',src:frameAsset}),
    createElement(AccountMediaLink,{id:'frame-original',href:frameAsset},'original frame'),
    createElement(AccountMediaVideo,{id:'video',src:'/api/media/post-video/fixture/video',poster:'/api/media/post-video/fixture/cover',preload:'metadata'}),
    createElement(AccountMediaAudio,{id:'audio',src:original,preload:'metadata'}),
    createElement(AccountMediaLink,{id:'original',href:'/api/activities/a/assets/b/preview?variant=card'},'view'),
    createElement(AccountMediaImage,{id:'public',src:'/public.png'}))))}
  finally{if(prior)Object.defineProperty(globalThis,'React',prior);else Reflect.deleteProperty(globalThis,'React')}
}
test('SSR generates the fixed account media URL before browser first paint, not after a hydration retry',()=>{
  const html=markup()
  assert.match(html,/\/api\/media\/live-photo\/fixture\/cover\?ecfcAccountView=group-a&amp;ecfcAccountGeneration=3/)
  assert.match(html,/poster="\/api\/media\/post-video\/fixture\/cover\?ecfcAccountView=group-a&amp;ecfcAccountGeneration=3/)
  assert.ok(html.includes(frameAsset+'?ecfcAccountView=group-a&amp;ecfcAccountGeneration=3'))
  assert.match(html,/id="frame-original" href="\/api\/studio\/frame-assets\/frame-asset-qa\?ecfcAccountView=group-a&amp;ecfcAccountGeneration=3"/)
  assert.match(html,/src="\/public.png"/)
})
test('real Chromium first-paint and hydration native media resources remain pinned, public resources stay unchanged',{skip:process.env.WEB_ACCOUNT_BROWSER_QA!=='1',timeout:30000},async()=>{
  const entry=`
  import React from 'react'
  import {hydrateRoot} from 'react-dom/client'
  import {AccountMediaImage,AccountMediaVideo,AccountMediaAudio,AccountMediaLink,WebAccountMediaProvider} from './components/WebAccountMedia'
  hydrateRoot(document.getElementById('root'),<WebAccountMediaProvider origin=${JSON.stringify(origin)} documentView={${JSON.stringify(documentView)}}>
    <AccountMediaImage id="cover" src="/api/media/live-photo/fixture/cover"/>
    <AccountMediaImage id="frame" src={${JSON.stringify(frameAsset)}}/>
    <AccountMediaLink id="frame-original" href={${JSON.stringify(frameAsset)}}>original frame</AccountMediaLink>
    <AccountMediaVideo id="video" src="/api/media/post-video/fixture/video" poster="/api/media/post-video/fixture/cover" preload="metadata"/>
    <AccountMediaAudio id="audio" src=${JSON.stringify(original)} preload="metadata"/>
    <AccountMediaLink id="original" href="/api/activities/a/assets/b/preview?variant=card">view</AccountMediaLink>
    <AccountMediaImage id="public" src="/public.png"/>
  </WebAccountMediaProvider>);window.hydrated=true
  `
  const built=await esbuild.build({stdin:{contents:entry,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"development"'}})
  const browser=await chromium.launch()
  try{
    const page=await browser.newPage()
    const seen:string[]=[]
    const errors:string[]=[]
    page.on('console',msg=>{if(msg.type()==='error'&&msg.text().includes('hydration'))errors.push(msg.text())})
    await page.route(origin+'/**',async route=>{
      const url=new URL(route.request().url())
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<div id="root">'+markup()+'</div><script src="/bundle.js"></script>'})
      if(url.pathname==='/bundle.js')return route.fulfill({contentType:'application/javascript',body:built.outputFiles[0].text})
      seen.push(url.pathname+url.search)
      return route.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aQp8AAAAASUVORK5CYII=','base64')})
    })
    await page.goto(origin+'/')
    await page.waitForFunction('window.hydrated===true')
    await page.waitForFunction(()=>document.querySelector<HTMLImageElement>('#cover')?.complete)
    const cover=await page.locator('#cover').getAttribute('src')
    assert.equal(cover,'/api/media/live-photo/fixture/cover?ecfcAccountView=group-a&ecfcAccountGeneration=3')
    assert.ok(seen.includes(cover!))
    await page.waitForFunction(()=>{const img=document.querySelector<HTMLImageElement>('#frame');return img?.complete&&img.naturalWidth>0})
    const frameSrc=frameAsset+'?ecfcAccountView=group-a&ecfcAccountGeneration=3'
    assert.equal(await page.locator('#frame').getAttribute('src'),frameSrc)
    assert.equal(await page.locator('#frame-original').getAttribute('href'),frameSrc)
    assert.ok(seen.includes(frameSrc))
    assert.ok(seen.includes('/public.png'))
    for(const value of seen.filter(v=>v.startsWith('/api/')))assert.deepEqual(readWebAccountMediaReadView(value).view,documentView.view)
    assert.equal(errors.length,0)
  }finally{await browser.close()}
})
