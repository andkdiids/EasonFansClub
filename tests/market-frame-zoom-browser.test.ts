import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const enabled = process.env.MARKET_FRAME_ZOOM_QA === '1'
const evidence = process.env.MARKET_FRAME_ZOOM_EVIDENCE_DIR
const originalAvatar='https://media.ecfc.fans/media/zoom-qa/avatar/source.webp'
const smallAvatar='https://media.ecfc.fans/media/zoom-qa/avatar/avatar-md.webp'
const product = {
  id:'zoom-product',name:'合成动态金框',description:'仅用于模拟试戴放大测试',
  frame:{frameId:'zoom-frame',name:'合成动态金框',imageUrl:'/zoom-ring.gif',avatarScale:1,avatarOffsetX:0,avatarOffsetY:0,frameScale:1.45,
    effects:{enabled:true,version:1,effects:[{type:'METAL_SWEEP',enabled:true,layer:'FRONT',color:'#ffdd88',speed:1,count:1}],
      pngOverlays:[{id:'zoom-overlay',assetUrl:'/zoom-overlay.png',enabled:true,layer:'FRONT',sourceWidth:96,sourceHeight:96,offsetX:38,offsetY:-38,scale:.24,angle:0,opacity:1,motion:{type:'STAR_TWINKLE',duration:1,speed:1,distance:.1,rotation:0,direction:1}}]}},
  creator:{uid:2701,nickname:'合成作者'},saleCount:4,ruleVersion:12,available:true,prices:{30:83,60:137},
  ownership:{state:'UNOWNED',equipped:false,equippedRecordId:null,canPurchase:true,recordId:null,renewal:false,expiresAt:null},
}

async function assets() {
  const size=512
  const raw=Buffer.alloc(size*size*2*4)
  for(let frame=0;frame<2;frame++)for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const dx=x-size/2,dy=y-size/2,r=Math.hypot(dx,dy)
    if(r<168||r>248)continue
    const i=(frame*size*size+y*size+x)*4
    const stripe=Math.floor((Math.atan2(dy,dx)+Math.PI)*12)%3===frame
    raw[i]=stripe?255:178;raw[i+1]=stripe?232:117;raw[i+2]=stripe?158:45;raw[i+3]=255
  }
  const ring=await sharp(raw,{raw:{width:size,height:size*2,channels:4,pageHeight:size}}).gif({loop:0,delay:[280,280]}).toBuffer()
  const meta=await sharp(ring,{animated:true}).metadata()
  assert.equal(meta.pages,2);assert.equal(meta.hasAlpha,true)
  const origin=await sharp(Buffer.from('<svg width="768" height="768" xmlns="http://www.w3.org/2000/svg"><rect width="768" height="768" fill="#d3e7f4"/><circle cx="384" cy="286" r="130" fill="#5f8da9"/><path d="M100 768 Q105 380 384 455 Q663 380 668 768" fill="#5f8da9"/></svg>')).webp().toBuffer()
  const thumbnail=await sharp(origin).resize(128).webp().toBuffer()
  const overlay=await sharp(Buffer.from('<svg width="96" height="96" xmlns="http://www.w3.org/2000/svg"><path fill="#fff1ae" d="M48 0L57 38 96 48 57 57 48 96 38 57 0 48 38 38Z"/><circle cx="48" cy="48" r="8" fill="#fff"/></svg>')).png().toBuffer()
  return {ring,origin,thumbnail,overlay}
}

test('desktop market zoom keeps the original GIF, animated layers, purchase choice and single dialog', {skip:!enabled,timeout:180_000},async()=>{
  if(evidence)await mkdir(evidence,{recursive:true})
  const [bundle,css,images]=await Promise.all([buildFixtureBundle(`
    import { createElement } from 'react'
    import { createRoot } from 'react-dom/client'
    import { MarketFrameCard } from './components/market/MarketFrameCard'
    createRoot(document.getElementById('root')).render(createElement('main',{style:{minHeight:'1600px',paddingTop:200,maxWidth:420,margin:'auto'}},
      createElement(MarketFrameCard,{product:${JSON.stringify(product)},viewerUid:691,avatar:${JSON.stringify(originalAvatar)},nickname:'合成试戴用户'})))
  `),productionCss(),assets()])
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const theme of ['day','midnight']){
        const context=await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1})
        try{
          await context.addInitScript({content:'globalThis.__name = target => target;'})
          await context.route('**/*',route=>route.abort())
          await serveShell(context,css+bundle.css)
          let reads=0
          let writes=0
          await context.route('**/api/**',route=>{
            if(route.request().method()!=='GET'){writes++;return route.fulfill({status:500,json:{message:'unexpected write'}})}
            if(new URL(route.request().url()).pathname==='/api/market/avatar-frames/zoom-product'){
              reads++;return route.fulfill({json:{product,balance:200}})
            }
            return route.fulfill({status:404,json:{}})
          })
          await context.route('**/zoom-ring.gif',route=>route.fulfill({body:images.ring,contentType:'image/gif'}))
          await context.route('**/zoom-overlay.png',route=>route.fulfill({body:images.overlay,contentType:'image/png'}))
          let sourceReads=0
          await context.route(originalAvatar,route=>{sourceReads++;return route.fulfill({body:images.origin,contentType:'image/webp'})})
          await context.route(smallAvatar,route=>route.fulfill({body:images.thumbnail,contentType:'image/webp'}))
          const page=await context.newPage()
          const errors:string[]=[]
          page.on('pageerror',err=>errors.push(err.message))
          await page.goto('http://post-qa.test/')
          await page.evaluate(t=>{document.documentElement.dataset.theme=t},theme)
          await page.addScriptTag({content:bundle.js})
          const trigger=page.getByRole('button',{name:'试戴与兑换'})
          await trigger.click({timeout:5000}).catch(async err=>{throw Error(JSON.stringify({errors,body:await page.locator('body').innerText(),url:page.url()}),{cause:err})})
          const modal=page.getByRole('dialog',{name:'试戴合成动态金框'})
          await modal.getByText(/余额 200/).waitFor()
          const stage=modal.locator('[data-market-frame-preview]')
          const frame=stage.locator('[data-avatar-frame-layer] > img')
          const avatar=stage.locator('.avatar-frame-host > img')
          const overlay=stage.locator('[data-avatar-frame-png-overlay] img')
          const zoom=modal.getByRole('button',{name:'放大试戴预览'})
          await zoom.waitFor()
          await page.waitForFunction(()=>[...document.querySelectorAll<HTMLImageElement>('dialog img')].every(el=>el.complete&&el.naturalWidth>0))
          assert.equal(await avatar.evaluate(el=>(el as HTMLImageElement).naturalWidth),128)
          assert.equal(await frame.evaluate(el=>(el as HTMLImageElement).naturalWidth),512)
          assert.equal(await sourceReads,0)
          await modal.getByRole('button',{name:/60天/}).click()
          for(const width of [1280,1920]){
            await page.setViewportSize({width,height:800})
            const normal=await frame.boundingBox()
            const normalAvatar=await avatar.boundingBox()
            assert.ok(normal&&normalAvatar)
            await frame.evaluate(el=>{(window as unknown as {ringNode:Element}).ringNode=el})
            if(evidence)await page.screenshot({path:join(evidence,`compact-${engine.name()}-${theme}-${width}.png`)})
            await zoom.click()
            const shrink=modal.getByRole('button',{name:'缩小试戴预览'})
            await shrink.waitFor()
            await page.waitForFunction(()=>document.querySelector<HTMLImageElement>('dialog .avatar-frame-host > img')?.naturalWidth===768)
            const expanded=await frame.boundingBox()
            const enlargedAvatar=await avatar.boundingBox()
            assert.ok(expanded&&enlargedAvatar&&expanded.width>=normal.width*2.25&&enlargedAvatar.width>=normalAvatar.width*2.25,'actual frame and avatar enlarge rather than transform a thumbnail')
            assert.equal(await frame.evaluate(el=>el===(window as unknown as {ringNode:Element}).ringNode),true,'same GIF image node survives resizing')
            assert.equal(await frame.getAttribute('src'),'/zoom-ring.gif')
            assert.equal(await overlay.evaluate(el=>getComputedStyle(el).animationName),'fx-star')
            assert.equal(await overlay.evaluate(el=>getComputedStyle(el).animationPlayState),'running')
            assert.equal(await modal.getByRole('button',{name:/60天/}).getAttribute('aria-pressed'),'true')
            assert.equal(await modal.getByRole('button',{name:'137挂号费 · 兑换'}).count(),1)
            const dialogBox=await modal.boundingBox()
            assert.ok(dialogBox&&expanded.x>=dialogBox.x&&expanded.x+expanded.width<=dialogBox.x+dialogBox.width)
            assert.equal(await page.locator('dialog[open]').count(),1)
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
            if(evidence)await page.screenshot({path:join(evidence,`zoom-${engine.name()}-${theme}-${width}.png`)})
            await modal.getByRole('button',{name:'137挂号费 · 兑换'}).click()
            await modal.getByRole('button',{name:'确认扣费兑换'}).waitFor()
            await page.keyboard.press('Escape')
            await zoom.waitFor()
            assert.equal(await zoom.evaluate(el=>document.activeElement===el),true)
            assert.equal(await modal.getByRole('button',{name:'确认扣费兑换'}).count(),1,'preview Escape only collapses, leaves purchase confirmation untouched')
            await modal.getByRole('button',{name:'取消',exact:true}).click()
            await zoom.click();await shrink.click()
            assert.equal(await stage.getAttribute('data-market-frame-preview'),'compact')
          }
          await zoom.click()
          for(const width of [320,390]){
            await page.setViewportSize({width,height:740})
            await modal.locator('[data-market-frame-preview=compact]').waitFor()
            await zoom.waitFor({state:'detached'})
            assert.equal(await modal.getByRole('button',{name:'缩小试戴预览'}).count(),0)
            assert.equal(await stage.getAttribute('data-market-frame-preview'),'compact')
            const mobileAvatar=await avatar.boundingBox()
            assert.ok(mobileAvatar&&Math.abs(mobileAvatar.width-80)<=1)
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),0)
            if(evidence)await page.screenshot({path:join(evidence,`mobile-${engine.name()}-${theme}-${width}.png`)})
          }
          await page.setViewportSize({width:1280,height:800})
          await zoom.waitFor()
          assert.equal(await stage.getAttribute('data-market-frame-preview'),'compact')
          assert.ok(sourceReads>=1)
          assert.equal(writes,0,'zoom does not purchase, grant or equip')
          assert.equal(reads,1,'zoom does not refresh the exchange quote')
          await page.keyboard.press('Escape')
          await modal.waitFor({state:'hidden'})
          assert.equal(await trigger.evaluate(el=>document.activeElement===el),true)
          assert.equal(await page.evaluate(()=>getComputedStyle(document.body).overflowY==='hidden'),false)
        }finally{await context.close()}
      }
    }finally{await browser.close()}
  }
})
