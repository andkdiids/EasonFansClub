import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit, type Page } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const enabled=process.env.POST_IMAGE_IDENTITY_QA==='1'
const baseline=process.env.POST_IMAGE_IDENTITY_BEFORE==='1'
const entry=`
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { PostMediaCarousel } from './components/PostMediaCarousel'
import { ImageViewer } from './components/ImageViewer'
import { OverlayScrollBoundaries } from './components/layout/OverlayScrollBoundaries'
import { WebAccountMediaProvider } from './components/WebAccountMedia'
import { ReviewCenter } from './app/admin/review/ReviewCenter'
const items=[
{id:'p1',url:'/img/p1.png',width:320,height:240},
{id:'p2',url:'/img/p2.png',width:320,height:240},
{id:'p3',url:'/img/p3.gif',width:320,height:240},
{id:'p4',url:'/api/media/live-photo/qalive/cover',videoUrl:'/api/media/live-photo/qalive/video',width:320,height:240},
]
const gallery=items.slice(0,2).map(item=>({id:item.id,src:item.url,previewSrc:item.url,alt:item.id}))
const brokenGallery=[gallery[0],{...gallery[1],originalUrl:'/img/fault.png'}]
const slowGallery=[gallery[0],{...gallery[1],originalUrl:'/img/p2-slow.png'}]
function ChangingGallery(){const [rows,setRows]=useState(gallery);window.__replaceGallery=()=>setRows([gallery[1]]);return <ImageViewer src={rows[0].src} alt='Changing fixture' gallery={rows}/>}
const owner=new URLSearchParams(location.search).get('owner')||'qa-owner'
window.__errors=0
createRoot(document.getElementById('root')).render(<WebAccountMediaProvider origin="https://ecfc.fans" documentView={{view:null,legacyView:{ownerId:owner,sessionVersion:'a'.repeat(64)}}}><OverlayScrollBoundaries/>{location.pathname==="/admin/review"?<ReviewCenter initialType="post"/>:<><article className="post-detail-article"><PostMediaCarousel items={items} autoPlayLivePhoto={false}/></article><section id="grid">{gallery.map((item,index)=><ImageViewer key={item.id} src={item.src} previewSrc={item.previewSrc} alt={item.id} gallery={gallery} initialIndex={index}/>)}</section><div id="fault"><ImageViewer src={gallery[0].src} alt="Fault fixture" gallery={brokenGallery} onError={()=>window.__errors++}/></div><div id="slow"><ImageViewer src={gallery[0].src} alt="Slow fixture" gallery={slowGallery}/></div><div id="changing"><ChangingGallery/></div><div id="explicit"><ImageViewer src={gallery[0].src} alt="Explicit auto" gallery={gallery} autoPlay/></div></>}</WebAccountMediaProvider>)
`
const colors=[[220,20,30],[20,40,220],[20,190,40],[160,30,180]]
const full='[data-image-viewer-image]'
const modal='[role="dialog"][aria-modal="true"]'
const outer='.post-media-carousel-image'
const scrollStub=`
const native=Element.prototype.scrollTo
Element.prototype.scrollTo=function(options){if(options&&typeof options==='object'&&typeof options.left==='number'){this.scrollLeft=options.left;return}return native.apply(this,arguments)}
`
async function pixel(page:Page,selector:string,index=0) {
  const loc=page.locator(selector).nth(index)
  await loc.waitFor({state:'attached'})
  await loc.evaluate((img:HTMLImageElement)=>img.decode())
  return loc.evaluate((img:HTMLImageElement)=>{
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=1
    const ctx=canvas.getContext('2d')!
    ctx.drawImage(img,0,0,1,1)
    return Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3)
  })
}
async function next(page:Page) { await page.locator(modal).getByRole('button',{name:'下一张图片'}).first().click() }
async function previous(page:Page) { await page.locator(modal).getByRole('button',{name:'上一张图片'}).first().click() }
async function waitSource(page:Page,fragment:string) {
  await page.waitForFunction(fragment=>document.querySelector<HTMLImageElement>('[data-image-viewer-image]')?.src.includes(fragment),fragment)
}
async function swipe(page:Page,direction:1|-1) {
  await page.locator('[data-image-viewer-viewport]').evaluate((el,dir)=>{
    const x=el.getBoundingClientRect().width/2
    const y=el.getBoundingClientRect().height/2
    for(const [name,dx] of [['pointerdown',0],['pointermove',dir*90],['pointerup',dir*150]] as const){
      el.dispatchEvent(new PointerEvent(name,{pointerId:77,pointerType:'touch',button:0,clientX:x+dx,clientY:y,bubbles:true,cancelable:true}))
    }
  },direction)
}
test('post image identity, manual fullscreen, original pixel and account-bound live cover',{skip:!enabled,timeout:130_000},async()=>{
  const [css,bundle]=await Promise.all([productionCss(),buildFixtureBundle(entry)])
  const bytes=await Promise.all(colors.map(async ([r,g,b],i)=>{
    const image=sharp({create:{width:320,height:240,channels:3,background:{r,g,b}}})
    return i===2?image.gif().toBuffer():image.png().toBuffer()
  }))
  for(const engine of baseline?[chromium]:[chromium,webkit]){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width:engine===chromium?390:1280,height:820},deviceScaleFactor:1})
      try{
        // All requests are fulfilled by this isolated browser fixture or
        // aborted. The canonical origin exercises existing account pinning.
        await context.route('**/*',route=>route.abort())
        await context.route(/^https:\/\/ecfc\.fans\/(?:admin\/review)?(?:\?.*)?$/,route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>'+css+'\n'+bundle.css+'</style></head><body><div id=root></div></body></html>'}))
        let releaseSlow!:()=>void
        const slowGate=new Promise<void>(resolve=>{releaseSlow=resolve})
        await context.route('**/img/**',async route=>{
          const path=new URL(route.request().url()).pathname
          if(path.includes('fault'))return route.fulfill({status:404,body:'not found'})
          if(path.includes('slow')) await slowGate
          const i=/p1/.test(path)?0:/p2/.test(path)?1:2
          return route.fulfill({body:bytes[i],contentType:i===2?'image/gif':'image/png'}).catch(()=>undefined)
        })
        await context.route('**/api/media/live-photo/qalive/cover**',route=>route.fulfill({body:bytes[3],contentType:'image/png'}))
        // Real unified review page, isolated two-image pending-post response.
        await context.route('**/api/admin/review?**',route=>route.fulfill({json:{
          items:[{id:'qa-review',sourceType:'POST',sourceId:'qa-review-post',title:'Review image fixture',status:'PENDING',publicationStatus:'WAITING_REVIEW',
            author:{name:'QA',uid:123},actions:{approve:true,reject:true},summary:'QA summary',body:'QA body',
            media:[{id:'review-p1',src:'/img/p1.png',alt:'Review P1'},{id:'review-p2',src:'/img/p2.png',alt:'Review P2'}]}],
          page:1,hasMore:false,total:1,
        }}))
        const page=await context.newPage()
        await page.addInitScript(scrollStub)
        await page.clock.install({time:new Date('2026-12-26T18:00:00Z')})
        await page.goto('https://ecfc.fans/')
        await page.addScriptTag({content:bundle.js})
        await page.locator(outer).first().waitFor()
        assert.deepEqual(await pixel(page,outer,0),colors[0])
        assert.deepEqual(await pixel(page,outer,1),colors[1])
        await page.locator(outer).first().click()
        await waitSource(page,'p1.png')
        assert.deepEqual(await pixel(page,full),colors[0])
        await page.clock.runFor(3_400)
        if(baseline){
          await waitSource(page,'p2.png')
          assert.deepEqual(await pixel(page,full),colors[1])
          assert.deepEqual(await pixel(page,outer,0),colors[1],'P1 inline becomes P2 while viewer on P2')
          assert.deepEqual(await pixel(page,outer,1),colors[1],'P2 inline also equals P2, proving pixel duplication')
          console.info('BASELINE_AUTO_ADVANCE_AND_DUPLICATE_PIXELS',engine.name())
          continue
        }
        await page.clock.runFor(14_000)
        await waitSource(page,'p1.png')
        assert.equal(await page.locator(full).getAttribute('data-image-viewer-media-id'),'p1')
        assert.deepEqual(await pixel(page,full),colors[0])
        assert.equal(await page.locator('.post-media-carousel-counter').textContent(),'1/4')
        await next(page)
        await waitSource(page,'p2.png')
        assert.deepEqual(await pixel(page,full),colors[1])
        assert.deepEqual(await pixel(page,outer,0),colors[0])
        assert.deepEqual(await pixel(page,outer,1),colors[1])
        await swipe(page,1)
        await waitSource(page,'p1.png')
        assert.deepEqual(await pixel(page,full),colors[0])
        await page.keyboard.press('ArrowRight')
        await waitSource(page,'p2.png')
        await next(page)
        await waitSource(page,'p3.gif')
        assert.deepEqual(await pixel(page,full),colors[2])
        assert.equal(await page.locator(modal+' .live-photo-viewer-badge').count(),0)
        await next(page)
        await waitSource(page,'/api/media/live-photo/qalive/cover')
        assert.deepEqual(await pixel(page,full),colors[3])
        assert.equal(await page.locator(full).getAttribute('data-image-viewer-media-id'),'p4')
        assert.match((await page.locator(full).getAttribute('src'))||'',/ecfcLegacyOwner=qa-owner/)
        assert.equal(await page.locator(modal+' .live-photo-viewer-badge').count(),1)
        await previous(page)
        await waitSource(page,'p3.gif')
        assert.equal(await page.locator(modal+' .live-photo-viewer-badge').count(),0)
        await page.locator(modal).getByRole('button',{name:'放大图片'}).click()
        assert.equal(await page.locator(full).getAttribute('data-zoom'),'1.25')
        await previous(page)
        await waitSource(page,'p2.png')
        assert.equal(await page.locator(full).getAttribute('data-zoom'),'1')
        await page.keyboard.press('Escape')
        await page.locator(full).waitFor({state:'detached'})
        assert.deepEqual(await pixel(page,outer,0),colors[0])
        assert.deepEqual(await pixel(page,outer,1),colors[1])
        assert.equal(await page.locator('.post-media-carousel-counter').textContent(),'2/4')
        await page.clock.runFor(9_000)
        assert.equal(await page.locator('.post-media-carousel-counter').textContent(),'2/4')
        await page.clock.runFor(2_000)
        assert.equal(await page.locator('.post-media-carousel-counter').textContent(),'3/4')
        await page.locator('#grid button').first().click()
        await next(page)
        await waitSource(page,'p2.png')
        assert.deepEqual(await pixel(page,'#grid img',0),colors[0])
        assert.deepEqual(await pixel(page,'#grid img',1),colors[1])
        await page.keyboard.press('Escape')
        await page.locator(full).waitFor({state:'detached'})
        await page.locator('#fault button').click()
        await next(page)
        await waitSource(page,'fault.png')
        await page.locator(modal).getByRole('alert').waitFor()
        assert.equal(await page.evaluate(()=>Reflect.get(window,'__errors')),0,'fullscreen failure must not mutate opener thumbnail')
        await previous(page)
        await waitSource(page,'p1.png')
        assert.deepEqual(await pixel(page,full),colors[0])
        await page.evaluate(()=>window.dispatchEvent(new Event('ecfc:account-view-invalidated')))
        await page.locator(full).waitFor({state:'detached'})
        await page.locator('#slow button').click()
        await next(page)
        await waitSource(page,'p2-slow.png')
        await previous(page)
        await waitSource(page,'p1.png')
        releaseSlow()
        await page.clock.runFor(500)
        assert.deepEqual(await pixel(page,full),colors[0])
        assert.equal(await page.locator(modal).getByRole('alert').count(),0)
        await page.keyboard.press('Escape')
        await page.locator(full).waitFor({state:'detached'})
        await page.locator('#changing button').click()
        await next(page)
        await waitSource(page,'p2.png')
        await page.evaluate(()=>Reflect.get(window,'__replaceGallery')())
        await page.locator(full).waitFor({state:'detached'})
        assert.deepEqual(await pixel(page,'#changing img'),colors[1])
        await page.locator('#changing button').click()
        await waitSource(page,'p2.png')
        assert.deepEqual(await pixel(page,full),colors[1])
        await page.keyboard.press('Escape')
        await page.locator('#explicit button').click()
        await page.clock.runFor(3_400)
        await waitSource(page,'p2.png')
        assert.deepEqual(await pixel(page,full),colors[1],'explicit shared autoplay remains available')
        await page.keyboard.press('Escape')
        await page.goto('https://ecfc.fans/?owner=qa-other')
        await page.addScriptTag({content:bundle.js})
        await page.locator(outer).first().click()
        await next(page)
        await next(page)
        await next(page)
        await waitSource(page,'/api/media/live-photo/qalive/cover')
        assert.match((await page.locator(full).getAttribute('src'))||'',/ecfcLegacyOwner=qa-other/)
        assert.doesNotMatch((await page.locator(full).getAttribute('src'))||'',/ecfcLegacyOwner=qa-owner/)
        assert.deepEqual(await pixel(page,full),colors[3])
        await page.evaluate(()=>{
          document.documentElement.dataset.ecfcAccountRetired='1'
          window.dispatchEvent(new Event('ecfc:account-view-invalidated'))
        })
        await page.locator(full).waitFor({state:'detached'})
        await page.locator(outer).first().click()
        assert.equal(await page.locator(full).count(),0)
        await page.goto('https://ecfc.fans/admin/review')
        await page.addScriptTag({content:bundle.js})
        const reviewTrigger='article[data-review-target="qa-review-post"] button[aria-haspopup="dialog"]'
        await page.locator(reviewTrigger).waitFor()
        assert.equal(await page.locator(reviewTrigger).count(),1,'only the first review thumbnail is visible')
        assert.deepEqual(await pixel(page,reviewTrigger+' img'),colors[0])
        await page.locator(reviewTrigger).click()
        await waitSource(page,'p1.png')
        assert.equal(await page.locator(modal).getByText('1 / 2',{exact:true}).count(),1)
        assert.equal(await page.locator(full).getAttribute('data-image-viewer-media-id'),'review-p1')
        assert.deepEqual(await pixel(page,full),colors[0])
        await next(page)
        await waitSource(page,'p2.png')
        assert.equal(await page.locator(modal).getByText('2 / 2',{exact:true}).count(),1)
        assert.equal(await page.locator(full).getAttribute('data-image-viewer-media-id'),'review-p2')
        assert.deepEqual(await pixel(page,full),colors[1])
        await page.keyboard.press('Escape')
        await page.locator(full).waitFor({state:'detached'})
        assert.deepEqual(await pixel(page,reviewTrigger+' img'),colors[0])
        await page.locator(reviewTrigger).click()
        await waitSource(page,'p1.png')
        assert.equal(await page.locator(modal).getByText('1 / 2',{exact:true}).count(),1)
        assert.deepEqual(await pixel(page,full),colors[0])
        await page.keyboard.press('Escape')
        console.info('PASS',engine.name(),'including unified review entry')
      }finally{await context.close()}
    }finally{await browser.close()}
  }
})