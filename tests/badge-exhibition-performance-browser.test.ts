import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const enabled = process.env.BADGE_MUSEUM_PERF_QA === '1'
const baseline = process.env.BADGE_MUSEUM_PERF_BASELINE === '1'
const mixed = process.env.BADGE_MUSEUM_PERF_MIXED === '1'
const output = process.env.BADGE_MUSEUM_PERF_OUTPUT
const record = process.env.BADGE_MUSEUM_PERF_RECORD === '1' && output
const entry = [
  "import { createRoot } from 'react-dom/client'",
  "import { BadgeExhibitionHall } from './components/BadgeExhibitionHall'",
  "const rows = Array.from({length:120},(_,i)=>({id:'asset-'+i,name:'Museum '+String(i).padStart(3,'0'),sortOrder:i,status:'OBTAINED',isEnabled:true,isWearable:true,isEquipped:false,visibility:'PUBLIC',imageUrl:'/asset-poster.png',hasMotion:i===1,effectType:'SHINE',rarity:'COMMON'}))",
  "createRoot(document.getElementById('root')).render(<BadgeExhibitionHall previewOnly gallery={{isAuthenticated:false,items:rows,series:[],total:120,obtainedCount:120,collectibleTotal:120,collectibleObtainedCount:120,completionPercentage:100}} />)",
].join('\n').replace("status:'OBTAINED'",mixed ? "status:i<60?'OBTAINED':'NOT_OBTAINED'" : "status:'OBTAINED'")
test('mobile-viewport gallery keeps visible foil and GIF while avoiding redundant card work and invisible WebGL draws', {skip:!enabled, timeout:180_000}, async()=>{
  const hall = resolve('components/BadgeExhibitionHall.tsx')
  const sourceAt = (path: string) => baseline ? execFileSync('git',['show','6c6884fb35f99d4e241f1908d9a4a3886f4bdbe7:'+path],{encoding:'utf8'}) : null
  const original = sourceAt('components/BadgeExhibitionHall.tsx') ?? await readFile(hall,'utf8')
  // Instrument the actual item function, not a simulated component.
  const source = original.replace("import './badgeMuseumHall.css'",'').replace(/(function BadgeMuseumItem[^{]*\{ badge, onOpen \}:[^\n]*\{\r?\n)/, '$1  ;(window as any).__badgePerf.cards++\n')
  assert.notEqual(source,original.replace("import './badgeMuseumHall.css'",''))
  const overrides=new Map([[hall,source]])
  if(baseline)for(const path of ['components/BadgeMuseumPreview.tsx','components/UserDisplayName.tsx','lib/badge-museum-foil.ts'])overrides.set(resolve(path),sourceAt(path)!)
  const [bundle,css,hallCss,poster,gif,engraving] = await Promise.all([
    buildFixtureBundle(entry,overrides), productionCss(), readFile('components/badgeMuseumHall.css','utf8'),
    sharp({create:{width:256,height:256,channels:4,background:'#b85b42'}}).png().toBuffer(),
    sharp(Buffer.from([255,0,0,255,0,255,0,255]),{raw:{width:1,height:2,channels:4,pageHeight:1}}).gif({delay:[300,300],loop:0,dither:0,keepDuplicateFrames:true}).toBuffer(),
    readFile('public/badge-foil/card-engraving.svg'),
  ])
  const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
  try {
    const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,reducedMotion:'no-preference', ...(record ? {recordVideo:{dir:output!,size:{width:390,height:844}}} : {})})
    await context.addInitScript(`(() => {
      window.__badgePerf={cards:0,visibleDraws:0,hiddenDraws:0,reads:0}
      const p=WebGLRenderingContext.prototype,draw=p.drawArrays
      p.drawArrays=function(...args){
        if(this.canvas instanceof HTMLCanvasElement && this.canvas.hidden)window.__badgePerf.hiddenDraws++
        else window.__badgePerf.visibleDraws++
        return draw.apply(this,args)
      }
      for(const property of ['clientWidth','clientHeight']){
        const d=Object.getOwnPropertyDescriptor(Element.prototype,property)
        if(!d?.get)continue
        Object.defineProperty(Element.prototype,property,{...d,get:function(){if(this.classList.contains('stage')||this.classList.contains('artArea'))window.__badgePerf.reads++;return d.get.call(this)}})
      }
    })()`)
    await serveShell(context,css+'\n'+bundle.css+'\n'+hallCss)
    await context.route('**/asset-poster.png',r=>r.fulfill({body:poster,contentType:'image/png'}))
    await context.route('**/badge-foil/card-engraving.svg',r=>r.fulfill({body:engraving,contentType:'image/svg+xml'}))
    await context.route('**/api/badges/*/motion',r=>r.fulfill({json:{url:'https://motion-qa.test/asset-1.gif'}}))
    await context.route(/^https:\/\/motion-qa\.test\/asset-1\.gif\?playback=/,r=>r.fulfill({body:gif,contentType:'image/gif'}))
    const page=await context.newPage()
    const snapshot=()=>page.evaluate(()=>({...((window as unknown as {__badgePerf:Record<string,number>}).__badgePerf)}))
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content:bundle.js})
    const cards=page.locator('.badge-museum-item')
    await cards.last().waitFor()
    await page.waitForFunction(()=>document.querySelector('.badge-museum-item .badge-visual[data-badge-motion=play]'))
    assert.equal(await cards.count(),120)
    const layout=await cards.first().boundingBox()
    const hiddenOverlays=await cards.locator('.badge-visual-grayscale :is(.badge-shimmer-clip,.badge-visual-sparkles)').count()
    if(mixed&&!baseline)assert.equal(hiddenOverlays,0)
    const scroll=await page.evaluate<{callbacks:number;elapsed:number;p95:number;p99:number}>(`(async()=>{
      const frames=[];let prev=0,id=0;const start=performance.now(),max=document.documentElement.scrollHeight-innerHeight
      const tick=t=>{if(prev)frames.push(t-prev);prev=t;const f=Math.min(1,(t-start)/1600);window.scrollTo(0,Math.round(max*Math.sin(Math.PI*f)));if(f<1)id=requestAnimationFrame(tick)};id=requestAnimationFrame(tick)
      await new Promise(r=>setTimeout(r,1900));cancelAnimationFrame(id);window.scrollTo(0,0);frames.sort((a,b)=>a-b)
      return {callbacks:frames.length,elapsed:performance.now()-start,p95:frames[Math.ceil(.95*frames.length)-1],p99:frames[Math.ceil(.99*frames.length)-1]}
    })()`)
    await page.waitForFunction(()=>window.scrollY===0)
    const before=await snapshot()
    if(output){await mkdir(output,{recursive:true});await page.screenshot({path:resolve(output,'wall.png')})}
    await cards.filter({hasText:'Museum 001'}).click()
    const dialog=page.getByRole('dialog')
    await dialog.locator('[data-badge-museum-motion-foil]').waitFor()
    await dialog.locator('.cardFoil:not([hidden])').waitFor()
    if(!baseline) {
      await page.waitForFunction(()=>document.querySelector('.badge-museum-item[data-museum-occluded]'))
      const paused=page.locator('.badge-museum-item[data-museum-occluded] .badge-shimmer-layer').first()
      await paused.waitFor({state:'attached'})
      assert.equal(await paused.evaluate(el=>getComputedStyle(el).animationPlayState),'paused')
      const safe=await page.evaluate(()=>{const panel=document.querySelector('.badge-detail-dialog')!.getBoundingClientRect();return Array.from(document.querySelectorAll('.badge-museum-item[data-museum-occluded]')).every(card=>{const box=card.getBoundingClientRect();return box.left>=panel.left&&box.right<=panel.right&&box.top>=panel.top&&box.bottom<=panel.bottom})})
      assert.equal(safe,true)
    }
    const coveredCount=await page.locator('.badge-museum-item[data-museum-occluded]').count()
    const opened=await snapshot()
    const metrics=await page.evaluate<{callbacks:number;elapsed:number;p95:number;p99:number}>(`(async()=>{
      const intervals=[];let prev=0,id=0
      const tick=t=>{if(prev)intervals.push(t-prev);prev=t;id=requestAnimationFrame(tick)}
      id=requestAnimationFrame(tick)
      const stage=document.querySelector('.stage')
      const start=performance.now()
      for(let i=0;i<15;i++){stage.dispatchEvent(new KeyboardEvent('keydown',{key:i%2?'ArrowLeft':'ArrowRight',bubbles:true}));await new Promise(r=>setTimeout(r,70))}
      await new Promise(r=>setTimeout(r,500));cancelAnimationFrame(id)
      const ordered=intervals.sort((a,b)=>a-b)
      return {callbacks:intervals.length,elapsed:performance.now()-start,p95:ordered[Math.ceil(.95*ordered.length)-1],p99:ordered[Math.ceil(.99*ordered.length)-1]}
    })()`)
    const after=await snapshot()
    assert.ok(after.visibleDraws>opened.visibleDraws,'visible card WebGL actually rendered')
    assert.equal(await dialog.locator('[data-badge-museum-motion]').count(),1)
    const foil=dialog.locator('[data-badge-museum-motion-foil]')
    assert.equal(await foil.getAttribute('src'),await dialog.locator('[data-badge-museum-motion]').getAttribute('src'))
    const playingUrl=await foil.getAttribute('src')
    assert.notEqual(await foil.evaluate(e=>getComputedStyle(e).maskImage),'none')
    if(output)await page.screenshot({path:resolve(output,'detail.png')})
    await dialog.locator('.badge-detail-close').click()
    assert.equal(await page.locator('.badge-museum-item[data-museum-occluded]').count(),0)
    await cards.filter({hasText:'Museum 001'}).click()
    await dialog.locator('[data-badge-museum-motion-foil]').waitFor()
    assert.notEqual(await dialog.locator('[data-badge-museum-motion-foil]').getAttribute('src'),playingUrl)
    await dialog.locator('.badge-detail-close').click()
    assert.deepEqual(await cards.first().boundingBox(),layout)
    await cards.filter({hasText:'Museum 000'}).click()
    const staticCanvas=dialog.locator('.badgeFoil:not([hidden])')
    await staticCanvas.waitFor()
    const staticWidth=await staticCanvas.evaluate((c:HTMLCanvasElement)=>c.width)
    await page.setViewportSize({width:320,height:560})
    await page.waitForFunction(width=>{const c=document.querySelector<HTMLCanvasElement>('.badgeFoil:not([hidden])');return c&&c.width!==width},staticWidth)
    await dialog.locator('.badge-detail-close').click()
    await page.setViewportSize({width:390,height:844})
    const report={baseline,mixed,hiddenOverlays,coveredCount,scroll,cardsOnOpen:opened.cards-before.cards,hiddenDraws:after.hiddenDraws-opened.hiddenDraws,visibleDraws:after.visibleDraws-opened.visibleDraws,geometryReads:after.reads-opened.reads,raf:metrics}
    console.log('BADGE_PERF',JSON.stringify(report))
    if(!baseline){assert.equal(report.cardsOnOpen,0);assert.equal(report.hiddenDraws,0);assert.ok(report.geometryReads<=12, 'geometry reads should happen on resize, not every frame')}
    await context.close()
  } finally {await browser.close()}
})
