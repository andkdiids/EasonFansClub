import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { webAccountDocumentBootstrap, legacyAccountDocumentBootstrap } from '@/lib/web-account-document-bootstrap'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

const hash='a'.repeat(64),post='fixture-share-video'
const routePath='/api/posts/'+post+'/share-card', cardPath=routePath+'?video-card='+hash
const cover='/api/media/post-video/33445566-1122-4333-9444-554433221100/cover'
test('real ShareButton guarded video card preview uses the document view, preserves sealed PNG, denies stale and retries', {skip:process.env.WEB_VIDEO_SHARE_CARD_BROWSER_QA!=='1',timeout:90000}, async()=>{
 const png=await sharp({create:{width:1080,height:890,channels:3,background:'#9a4261'}}).png().toBuffer()
 const bundle=await buildFixtureBundle(`
 import {createRoot} from 'react-dom/client'
 import {ShareButton} from './components/share/ShareButton'
 const data={type:'post',contentId:'${post}',title:'Fixture video',description:'Selected synthetic image',image:'${cover}',url:'https://ecfc.fans/posts/${post}',author:'Fixture',authorAvatar:null,date:null,meta:[]}
 createRoot(document.getElementById('root')).render(<ShareButton data={data} label="Share video" />)
 `)
 const engines=[{name:'chromium',engine:chromium,mobile:false},{name:'webkit',engine:webkit,mobile:true}].filter(row=>process.env.WEB_VIDEO_SHARE_CARD_BROWSER_ENGINE?row.name===process.env.WEB_VIDEO_SHARE_CARD_BROWSER_ENGINE:true)
 for (const {engine,mobile} of engines){
  const browser=await engine.launch()
  try{
   for(const view of ['legacy','enrolled'] as const){
    const host=mobile?'ecfc.fans':'www.ecfc.fans'
    const origin='https://'+host
    const context=await browser.newContext({viewport:mobile?{width:390,height:844}:{width:1280,height:850},...(mobile?{isMobile:true,hasTouch:true}:{}),acceptDownloads:true})
    let cardRequests=0, denied=0, growth=0, stale=true, dimensions=0
    const headersMatch=(headers:Record<string,string>)=>view==='legacy'?headers['x-ecfc-account-legacy-owner']==='fixture-owner'&&headers['x-ecfc-account-legacy-session']==='b'.repeat(64):headers['x-ecfc-account-container']==='fixture-container'&&headers['x-ecfc-account-generation']==='1'
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.origin!==origin){await route.abort();return}
      if(url.pathname==='/'){await route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>'});return}
      if(url.pathname===routePath){
       if(url.search==='?video-card='+hash){cardRequests++;assert.ok(headersMatch(route.request().headers()),'image fetch must carry captured document account view');if(stale){denied++;return route.fulfill({status:409,json:{code:'STALE_ACCOUNT_VIEW'}})}dimensions++;return route.fulfill({contentType:'image/png',body:png})}
       assert.ok(!url.search&&headersMatch(route.request().headers()))
       return route.fulfill({json:{url:'https://ecfc.fans'+cardPath,hash,mimeType:'image/png',width:1080,height:890}})
      }
      if(url.pathname==='/api/growth/actions/share'){growth++;return route.fulfill({json:{awardedAmount:0}})}
      return route.fulfill({status:404})
    })
    const page=await context.newPage()
    await page.goto(origin+'/')
    await page.addScriptTag({content:view==='legacy'?legacyAccountDocumentBootstrap({ownerId:'fixture-owner',sessionVersion:'b'.repeat(64)}):webAccountDocumentBootstrap({containerId:'fixture-container',generation:'1'})})
    await page.addScriptTag({content:bundle.js})
    await page.getByRole('button',{name:'Share video'}).click()
    await page.locator('.post-share-footer-action').first().click()
    await page.getByText('分享卡片生成失败').waitFor()
    assert.equal(await page.locator('[data-share-card-image]').count(),0);assert.equal(growth,0);assert.equal(denied,1)
    stale=false
    await page.getByRole('button',{name:'重新生成'}).click()
    const image=page.locator('[data-share-card-image]')
    await image.waitFor()
    await page.waitForFunction(()=>{const image=document.querySelector('[data-share-card-image]') as HTMLImageElement|null;return image?.naturalWidth===1080})
    const proof=await image.evaluate(el=>{const image=el as HTMLImageElement;return {src:image.src,width:image.naturalWidth,height:image.naturalHeight}})
    assert.equal(proof.width,1080);assert.equal(proof.height,890)
    assert.equal(proof.src,'data:image/png;base64,'+png.toString('base64'))
    assert.equal(cardRequests,2);assert.equal(dimensions,1);assert.equal(growth,0)
    if(!mobile){const download=page.waitForEvent('download');await page.locator('[data-share-card-save]').click();assert.ok((await download).suggestedFilename().endsWith('.png'));await page.waitForTimeout(100);assert.equal(growth,1)}
    await context.close()
   }
  }finally{await browser.close()}
 }
})
