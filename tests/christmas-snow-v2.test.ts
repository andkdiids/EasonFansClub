import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
import { toPublicDecorationPack } from '../lib/site-decoration'
import { christmasDecorationDraft } from '../lib/site-decoration-christmas'
import { christmasSnowMix, christmasSnowSizes, isQuietSnowRoute } from '../components/decorations/christmasSnow'

test('Christmas snow mixes the four hand-drawn particle types at the requested weights', () => {
  const counts=Object.fromEntries(Object.keys(christmasSnowSizes).map(kind=>[kind,christmasSnowMix.filter(value=>value===kind).length]))
  assert.deepEqual(counts,{dot:9,flake:8,crystal:2,soft:1})
  assert.ok(Object.values(christmasSnowSizes).every(([min,max])=>min>0&&max>=min&&max<=12))
  for(const p of ['/posts/a','/post/a','/friends','/notifications','/games/tune','/shun-master']) assert.ok(isQuietSnowRoute(p))
  for(const p of ['/','/forum','/community','/profile']) assert.ok(!isQuietSnowRoute(p))
})

const source=`
import {createRoot} from 'react-dom/client'
import {DecorationProvider} from './components/decorations/DecorationProvider'
import {DecorationSnow} from './components/decorations/DecorationSnow'
const host=document.getElementById('root')
const root=createRoot(host)
window.enable=(enable)=>root.render(<DecorationProvider key={String(enable)} initial={enable?window.snapshot:{...window.snapshot,activePack:null}} viewerId={null}><DecorationSnow/></DecorationProvider>)
window.enable(true)
`
const nav=`
import {useSyncExternalStore} from 'react'
const subscribe=(fn)=>{window.addEventListener('snow-route',fn);return ()=>window.removeEventListener('snow-route',fn)}
export const usePathname=()=>useSyncExternalStore(subscribe,()=>location.pathname)
export const useRouter=()=>({push:(url)=>{history.pushState(null,'',url);window.dispatchEvent(new Event('snow-route'))}})
`
type SnowMetrics = { frames:number; pixels:number; ops:number; spriteKinds:number[]; maxSize:number; turns:number; task:number|null; heap:number|null }

test('Christmas snow: real atlas drawing, route continuity, cleanup and quiet surfaces in two engines',{skip:process.env.CHRISTMAS_SNOW_QA!=='1',timeout:120_000},async()=>{
  const navPath=resolve('tests/fixtures/next-navigation-stub.ts')
  const current=await buildFixtureBundle(source,new Map([[navPath,nav]]))
  const base=process.env.CHRISTMAS_SNOW_BASELINE
  const baseline=base?await buildFixtureBundle(source,new Map([[navPath,nav],[resolve('components/decorations/DecorationSnow.tsx'),await readFile(base,'utf8')]])):null
  const css=await readFile('app/site-decoration.css','utf8')
  const out=process.env.CHRISTMAS_SNOW_EVIDENCE
  if(out)await mkdir(out,{recursive:true})
  const pack=toPublicDecorationPack({...christmasDecorationDraft(new Date('2026-12-10T00:00:00Z')),status:'PUBLISHED',revision:1})
  const initial={preference:{mode:'AUTO',snow:true,nav:true,lights:true,density:'STANDARD'},activePack:pack,assets:[],availablePacks:[],nextBoundaryAt:null}
  for(const [engine,width,scheme,cores] of [[chromium,1280,'midnight',12],[webkit,390,'day',4]] as const){
    const browser=await engine.launch()
    try{
      const run=async(bundle:typeof current, old:boolean)=>{
        const height=width===390?780:800
        const context=await browser.newContext({viewport:{width,height},deviceScaleFactor:width===390?2:1.5,...(out?{recordVideo:{dir:out,size:{width,height}}}:{})})
        const page=await context.newPage()
        const recording=page.video()
        const unexpected:string[]=[]
        page.on('request',request=>{if(/\/api\//.test(new URL(request.url()).pathname))unexpected.push(request.url())})
        const probe='Object.defineProperty(navigator,"hardwareConcurrency",{get:()=>'+cores+'});'+
          'window.snowProbe={frames:0,ops:0,kinds:new Set(),max:0,turns:0};'+
          '(()=>{const p=window.snowProbe,c=CanvasRenderingContext2D.prototype;'+
          'const snow=x=>x.canvas.dataset.decorationSnow==="live";'+
          'const {clearRect,arc,rotate,drawImage}=c;'+
          'c.clearRect=function(...a){if(snow(this))p.frames++;return clearRect.apply(this,a)};'+
          'c.arc=function(...a){if(snow(this))p.ops++;return arc.apply(this,a)};'+
          'c.rotate=function(...a){if(snow(this))p.turns++;return rotate.apply(this,a)};'+
          'c.drawImage=function(...a){if(snow(this)){p.ops++;p.kinds.add(a[1]/32);p.max=Math.max(p.max,a[7])}return drawImage.apply(this,a)};})();'
        await context.route('http://snow-qa.test/**',route=>{
          if(!route.request().isNavigationRequest())return route.fulfill({status:404,body:''})
          return route.fulfill({contentType:'text/html',body:`<!doctype html><html data-theme="${scheme}"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${css}
          body{margin:0;min-height:180vh;background:${scheme==='day'?'#f4eee1':'#142d20'};color:${scheme==='day'?'#293427':'#f8ead5'};font:17px system-ui}
          article{padding:clamp(20px,7vw,102px)}h1{font:600 clamp(36px,8vw,84px) Georgia;margin:.2em 0}.kicker{letter-spacing:.28em;text-transform:uppercase}button{background:none;color:inherit;border:1px solid currentColor;padding:10px 14px;border-radius:8px}input{max-width:45%;margin-left:8px}
          </style><article><div class="kicker">Private E Hospital</div><h1>Christmas snowfall</h1><p>A quiet winter evening at ECFC.</p><button onclick="this.textContent='Clicked'">Check interaction</button><input aria-label="Text input"></article><div id="root"></div><script>${probe}window.snapshot=${JSON.stringify(initial)};${bundle.js}</script></html>`})
        })
        const cdp=engine===chromium?await context.newCDPSession(page):null
        if(cdp)await cdp.send('Performance.enable')
        await page.goto('http://snow-qa.test/')
        const canvas=page.locator('[data-decoration-snow="live"]')
        await page.locator('[data-snow-running="true"]').waitFor()
        assert.equal(await canvas.evaluate(el=>getComputedStyle(el).pointerEvents),'none')
        assert.equal(await canvas.count(),1)
        const meter=async():Promise<SnowMetrics>=>{
          const before=await cdp?.send('Performance.getMetrics')
          const stats=await page.evaluate(async()=>{
            const p=(window as unknown as {snowProbe:{frames:number;ops:number;kinds:Set<number>;max:number;turns:number}}).snowProbe
            p.frames=0;p.ops=0;p.kinds.clear();p.max=0;p.turns=0
            await new Promise(r=>setTimeout(r,1500))
            const canvas=document.querySelector<HTMLCanvasElement>('[data-decoration-snow="live"]')!
            return {frames:p.frames,pixels:canvas.width*canvas.height,ops:p.ops,spriteKinds:[...p.kinds],maxSize:p.max,turns:p.turns}
          })
          const after=await cdp?.send('Performance.getMetrics')
          const find=(metrics:typeof before,key:string)=>metrics?.metrics.find(m=>m.name===key)?.value
          return {...stats,task:cdp?Number((1000*((find(after,'TaskDuration')??0)-(find(before,'TaskDuration')??0))).toFixed(2)):null,heap:find(after,'JSHeapUsedSize')??null}
        }
        const normal=await meter()
        if(!old){
          assert.equal(normal.spriteKinds.length,4)
          assert.ok(normal.maxSize<=12&&normal.turns>0)
          assert.ok(normal.frames>=10&&normal.frames<=46)
          assert.ok(normal.pixels<=1_800_000)
          const canvasNode=await canvas.elementHandle()
          for(const path of ['/posts/synthetic','/friends','/games/guess-song','/posts/another','/shun-master']){
            await page.evaluate(path=>{history.pushState(null,'',path);window.dispatchEvent(new Event('snow-route'))},path)
            assert.equal(await canvas.count(),1)
            assert.equal(await canvas.evaluate((el,prior)=>el===prior,canvasNode),true)
          }
          const quiet=await meter()
          assert.ok(quiet.ops/quiet.frames < normal.ops/normal.frames*.58)
          await page.evaluate(()=>{history.pushState(null,'','/');window.dispatchEvent(new Event('snow-route'));const p=document.createElement('aside');p.className='friend-dock-panel is-chat';document.body.append(p)})
          await page.waitForTimeout(530)
          const chat=await meter()
          assert.ok(chat.ops/chat.frames < normal.ops/normal.frames*.58)
          await page.getByRole('button',{name:'Check interaction'}).click()
          await page.getByRole('button',{name:'Clicked'}).waitFor()
          await page.getByRole('textbox').fill('Snow does not intercept typing')
          await page.evaluate(()=>window.scrollTo(0,200))
          assert.equal(await page.evaluate(()=>scrollY),200)
          await page.evaluate("Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'))")
          await page.locator('[data-snow-status="background"]').waitFor()
          await page.evaluate(()=>{
            Reflect.deleteProperty(document,'hidden')
            document.dispatchEvent(new Event('visibilitychange'))
          })
          await page.locator('[data-snow-running="true"]').waitFor()
          await page.emulateMedia({reducedMotion:'reduce'})
          await page.locator('[data-snow-status="reduced-motion"]').waitFor()
          assert.equal(await canvas.evaluate((el:HTMLCanvasElement)=>el.getContext('2d')!.getImageData(0,0,el.width,el.height).data.some(Boolean)),false)
          await page.emulateMedia({reducedMotion:'no-preference'})
          await page.locator('[data-snow-running="true"]').waitFor()
          await page.evaluate(()=>{(window as unknown as {enable:(on:boolean)=>void}).enable(false)})
          await canvas.waitFor({state:'detached'})
          assert.equal(await canvasNode?.evaluate((el:HTMLCanvasElement)=>el.width*el.height),1)
          assert.deepEqual(unexpected,[])
          console.info('SNOW V2',width,scheme,JSON.stringify({normal,quiet,chat}))
        }else console.info('SNOW BEFORE',width,scheme,JSON.stringify(normal))
        await context.close()
        if(recording&&out)await recording.saveAs(join(out,`snow-${width}-${scheme}${old?"-before":""}.webm`))
        return normal
      }
      const before=baseline?await run(baseline,true):null
      const after=await run(current,false)
      if(before){
        assert.ok(after.pixels<=before.pixels)
        assert.ok(after.frames<=before.frames+2)
      }
    }finally{await browser.close()}
  }
})
