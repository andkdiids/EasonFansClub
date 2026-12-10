import assert from 'node:assert/strict'
import sharp from 'sharp'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { builtinDecorationAssets, toPublicDecorationPack } from '@/lib/site-decoration'
import { christmasDecorationDraft } from '@/lib/site-decoration-christmas'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const active = toPublicDecorationPack({...christmasDecorationDraft(),status:'PUBLISHED'})
const enabled = process.env.CHRISTMAS_V4_QA==='1'
const output = process.env.CHRISTMAS_V4_EVIDENCE

const entry = `
import { createRoot } from 'react-dom/client'
import { ShunMasterClient } from './app/shun-master/ShunMasterClient'
import { DecorationProvider } from './components/decorations/DecorationProvider'
import { DecorationSnow } from './components/decorations/DecorationSnow'
import { MobileNavigation } from './components/layout/MobileNavigation'
import { Topbar } from './components/layout/Topbar'
import { Sidebar } from './components/layout/Sidebar'
import { mergeEcenterFeatureSettings } from './lib/ecenter-features'
const user={id:'shun-v4-fixture',uid:707,nickname:'测试账号',avatarUrl:null,equippedBadges:[]}
createRoot(document.getElementById('root')).render(<DecorationProvider sitewide initial={window.__xmas} viewerId={user.id}>
  <DecorationSnow/><div className="app-shell"><Sidebar user={user} growth={{level:1,levelName:'测试',experience:0,levelRequiredExperience:100,remainingExperience:100,nextLevelRequiredExperience:100,nextLevelName:'测试'}} unreadCount={2} canAccessAdmin={false} logoUrl="/qa-christmas-logo.svg" ecenterFeatures={mergeEcenterFeatureSettings()}/><div className="app-main-area"><Topbar user={user} logoUrl="/qa-christmas-logo.svg" canAccessAdmin={false}/>
  <div className="app-page-content"><ShunMasterClient initialSide="out" initialGuest={false} sessionUserId={user.id}/></div></div>
  <MobileNavigation unreadCount={2} canAccessAdmin={false} ecenterFeatures={mergeEcenterFeatureSettings()}/></div>
</DecorationProvider>)
`

test('Christmas reconstruction: real Shun art and live action share the original animation with the hat',{skip:!enabled,timeout:180_000},async()=>{
 const bundle=await buildFixtureBundle(entry)
 const css=(await productionCss())+'\n'+await readFile('app/site-decoration.css','utf8')+'\n'+await readFile('app/christmas-v4.css','utf8')+'\n'+bundle.css.replace(/:global[(]([^)]*)[)]/g, '$1')
 if(output)await mkdir(output,{recursive:true})
 const attempts: string[]=[]
 const assetCalls=new Map<string,Set<string>>()
 const statuses=new Map<string,number>()
 const closed=false
 const status={enabled:true,optedOut:false,balance:1748,ordinaryRemaining:6,extraRemaining:2,remaining:8,received:4,attempts:7,victimCap:4,goldenMinutes:10,todayLedger:{taken:9,lost:11,recovered:5},serverNow:new Date().toISOString(),openHours:{openHoursEnabled:false,openTime:'00:00',closeTime:'23:59',label:'',open:!closed,nextOpenAt:null}}
 const items={enabled:true,total:4,items:[],history:[],guide:{dailyMain:true,weekly:{},community:true,dailyMax:3,drops:{},giftsReceived:0,extraAttempts:0,commentMinChars:5,giftEnabled:true,giftPool:[]}}
 for(const [engine,width,theme] of [[webkit,320,'midnight'],[chromium,360,'day'],[chromium,375,'midnight'],[webkit,390,'midnight'],[chromium,414,'day'],[chromium,430,'midnight'],[chromium,820,'midnight'],[chromium,1280,'day'],[chromium,1920,'midnight']] as const){
   const detailed=width===390 || width===1280
   const browser=await engine.launch()
   const height=width<768?844:920
   const context=await browser.newContext({viewport:{width,height},hasTouch:width<768,colorScheme:theme==='midnight'?'dark':'light',...(output&&width===390?{recordVideo:{dir:output}}:{})})
   const snapshot=(on:boolean)=>({preference:{mode:'AUTO',snow:true,nav:true,lights:true,density:'STANDARD'},activePack:on?active:null,assets:on?Object.entries(builtinDecorationAssets).map(([id,url])=>({id,url})):[],availablePacks:[],nextBoundaryAt:null})
   let visible=true
   const key=String(width)
   const calls=assetCalls.get(key)??new Set<string>();assetCalls.set(key,calls)
   let video:ReturnType<Awaited<ReturnType<typeof context.newPage>>['video']>=null
   try{
     await context.route('http://holiday-shun.test/**',async route=>{
       const url=new URL(route.request().url())
       if(url.pathname.startsWith('/decorations/christmas/')){
         calls.add(url.pathname)
         return route.fulfill({contentType:'image/svg+xml',body:await readFile('public'+url.pathname,'utf8')})
       }
       if(url.pathname==='/qa-christmas-logo.svg'||url.pathname==='/_next/image')return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="22" fill="#1d442c" stroke="#cba960" stroke-width="2"/><path d="M17 14h16v4H21v4h8v4h-8v5h12v4H17Z" fill="#f1d8a1"/></svg>'})
       if(url.pathname==='/api/site-decoration')return route.fulfill({json:snapshot(visible)})
       if(url.pathname.startsWith('/api/shun-master/')){
         const endpoint=url.pathname.split('/').at(-1)
         if(endpoint==='status'){statuses.set(key,(statuses.get(key)??0)+1);return route.fulfill({json:status})}
         if(endpoint==='items')return route.fulfill({json:items})
         if(endpoint==='record-pages'){
           const incoming=url.searchParams.get('side')==='in'
           const investigated=url.searchParams.get('investigation')==='investigated'
           const day=new Date().toISOString().slice(0,10)
           const record={id:'contrast-record-'+(incoming?'in':'out'),amount:incoming?4:7,recovered:0,
             result:investigated?'FAILED':null,createdAt:new Date().toISOString(),
             goldenUntil:new Date(Date.now()+600_000).toISOString(),hasLetter:false,canCapture:incoming&&!investigated,
             person:incoming?null:{uid:1207,nickname:'记录测试好友',avatarUrl:null}}
           return route.fulfill({json:{records:[record],focused:null,today:day,day,previousDate:'2026-12-07',page:1,maxPage:2}})
         }
         if(endpoint==='attempt'){
           attempts.push(JSON.stringify(route.request().postDataJSON()))
           await new Promise(resolve=>setTimeout(resolve,1350))
           return route.fulfill({json:{id:'holiday-round-'+width,amount:5,recovered:0,result:null,createdAt:new Date().toISOString(),goldenUntil:new Date(Date.now()+600_000).toISOString(),person:{uid:1207,nickname:'测试对象',avatarUrl:null},canCapture:true,hasLetter:false,bonusAwarded:0,hasCaptureLetter:false,itemOutcomes:[],usedItems:[]}})
         }
         return route.fulfill({json:{records:[],focused:null,nextCursor:null,windowAt:new Date().toISOString()}})
       }
       if(!route.request().isNavigationRequest())return route.fulfill({status:404,body:''})
       const on=!url.searchParams.has('classic')
       return route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+theme+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><div id="root"></div><script>window.__xmas='+JSON.stringify(snapshot(on))+';'+bundle.js+'</script></body></html>'})
     })
     const page=await context.newPage()
     if(width===390)video=page.video()
     page.setDefaultTimeout(9000)
     await page.goto('http://holiday-shun.test/shun-master')
     const themed=page.locator('[data-shun-christmas-v4]')
     await themed.waitFor()
     await page.getByText('1,748',{exact:false}).waitFor()
     await page.getByText('百宝箱 · 4').waitFor()
     assert.equal(await page.getByText('我的挂号费').count(),1)
     assert.equal(await page.getByText('今日收支').count(),1)
     assert.equal(await page.getByText('玩法说明',{exact:true}).count(),1)
     const root=page.locator('#shun-master-v5')
     const cta=page.getByRole('button',{name:'顺一手',exact:true})
     const hat=root.locator('.shun-art [data-shun-christmas-hat]')
     const scenery=root.locator('[data-shun-christmas-scenery]')
     const dimensions=await page.evaluate(()=>({sw:document.documentElement.scrollWidth,w:innerWidth}))
     assert.ok(dimensions.sw<=dimensions.w+1,JSON.stringify(dimensions))
     const head=await page.locator('.shun-art').boundingBox(),hatBox=await hat.boundingBox()
     assert.ok(head&&hatBox&&hatBox.x>head.x&&hatBox.x+hatBox.width<head.x+head.width)
     assert.ok(await cta.isEnabled())
     assert.match(await cta.evaluate(el=>getComputedStyle(el,'::before').backgroundImage),/shun-button-snow-left\.svg/)
     assert.match(await cta.evaluate(el=>getComputedStyle(el,'::after').backgroundImage),/shun-flake\.svg/)
     if(width<768){
       const nav=page.locator('[data-mobile-main-nav]')
        assert.equal(await nav.evaluate(el=>getComputedStyle(el).borderTopColor),'rgba(0, 0, 0, 0)')
        assert.equal(await nav.evaluate(el=>getComputedStyle(el).boxShadow),'none')
        assert.equal(await nav.locator('[data-decoration-asset="christmas-v4-dock"] img').evaluate(async (img: HTMLImageElement)=>{
          await img.decode()
          return img.naturalWidth
        }),360)
       assert.match(await nav.locator('.mobile-center-icon svg').evaluate(el=>getComputedStyle(el).backgroundImage),/icon-center\.svg/)
       assert.notEqual(await nav.locator('.mobile-center-icon').evaluate(el=>getComputedStyle(el).borderTopColor),'rgb(255, 255, 255)')
       const navB=await nav.boundingBox(), snowB=await nav.locator('[data-decoration-asset="christmas-v4-bottom-snow"]').boundingBox()
       assert.ok(navB&&snowB&&snowB.y>navB.y+36&&snowB.y+snowB.height<=height+.5)
       const navTop=Math.round(navB.y)
       await nav.evaluate((el,top)=>{
         const plate=document.createElement('div')
         plate.id='dock-outline-test-backdrop'
         Object.assign(plate.style,{position:'fixed',inset:'auto 0 0',top:(top-22)+'px',zIndex:String(Number(getComputedStyle(el).zIndex)-1),background:'#f4f7f8',pointerEvents:'none'})
         document.querySelector('.app-shell')!.append(plate)
       },navTop)
       const clip=await page.screenshot({clip:{x:0,y:navTop-20,width,height:height-navTop+20}})
       if(output&&[320,390].includes(width))await sharp(clip).toFile(join(output,'dock-actual-silhouette-'+width+'.png'))
       const pixels=await sharp(clip).removeAlpha().raw().toBuffer({resolveWithObject:true})
       const rgb=(x:number,y:number)=>Array.from(pixels.data.subarray((y*pixels.info.width+x)*3,(y*pixels.info.width+x)*3+3))
       for(const x of [20,Math.round(width*.27),width-21]){
         assert.deepEqual(rgb(x,21),[244,247,248],'the page must remain visible above the artwork curve, including both corners')
       }
       for(const x of [12,Math.round(width*.40)-13,width-13])assert.ok(rgb(x,49)[1]<105,'the forest-green dock artwork must still provide an opaque fill')
       await page.locator('#dock-outline-test-backdrop').evaluate(el=>el.remove())
       assert.equal(await nav.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)')
     }
     if(output){
       for(const img of await page.locator('.app-topbar img[src*="/v4/"],[data-mobile-main-nav] img[src*="/v4/"]').all()){
         if(await img.isVisible())await img.evaluate(async (node: HTMLImageElement)=>{await node.decode()})
       }
       await page.screenshot({path:join(output,'christmas-v4-'+width+'-'+theme+'.png')})
       if(detailed){
         await page.screenshot({path:join(output,'christmas-v4-full-'+width+'-'+theme+'.png'),fullPage:true})
         await page.locator('.app-topbar').screenshot({path:join(output,'top-'+width+'.png')})
         await scenery.locator('..').screenshot({path:join(output,'mascot-'+width+'.png')})
         await cta.screenshot({path:join(output,'take-button-'+width+'.png')})
         if(width<768)await page.locator('[data-mobile-main-nav]').screenshot({path:join(output,'bottom-'+width+'.png')})
       }
     }
     const recordContrast=async (id:string,selectors:string[])=>{
       const card=page.locator('#shun-record-'+id)
       await card.waitFor()
       const {background,colors}=await card.evaluate((el,paths)=>({
         background:getComputedStyle(el.closest('#shun-records')!).backgroundColor,
         colors:paths.map(selector=>{
           const target=el.querySelector(selector)
           if(!target||!target.textContent?.trim())throw new Error('Missing record text '+selector)
           return {selector,color:getComputedStyle(target).color}
         })
       }),selectors)
       const brightness=(rgb:string)=>{
         const channels=rgb.match(/[\d.]+/g)?.slice(0,3).map(value=>{
           const v=Number(value)/255
           return v<=.04045?v/12.92:((v+.055)/1.055)**2.4
         })
         if(!channels||channels.length!==3)throw new Error('Unrecognized color '+rgb)
         return channels[0]*.2126+channels[1]*.7152+channels[2]*.0722
       }
       for(const {selector,color} of colors){
         const foreground=brightness(color)
         const ratio=Math.min(...[background,'rgb(43, 75, 48)'].map(bg=>{
           const underlay=brightness(bg)
           return (Math.max(underlay,foreground)+.05)/(Math.min(underlay,foreground)+.05)
         }))
         assert.ok(ratio>=4.5,JSON.stringify({id,width,theme,selector,color,ratio}))
       }
       if(output&&(width===390||width===1280))await card.screenshot({path:join(output,id+'-'+width+'-'+theme+'.png')})
     }
     await recordContrast('contrast-record-out',['a span','time','strong'])
     await page.getByRole('button',{name:'谁顺了我',exact:true}).click()
     await recordContrast('contrast-record-in',['span span','time','strong','button'])
     await page.getByRole('button',{name:'已调查',exact:true}).click()
     await page.getByText('抓捕失败 · 未追回',{exact:true}).waitFor()
     await recordContrast('contrast-record-in',['p','time','strong'])
     await page.getByRole('button',{name:'我顺了谁',exact:true}).click()
     await page.locator('#shun-record-contrast-record-out').waitFor()
     if(detailed){
       const beforeRequests=statuses.get(key)
       const beforeCalls=attempts.length
       await page.getByText('不使用道具',{exact:true}).click()
       assert.ok(await page.locator('input[type=checkbox]').first().isChecked())
       await cta.click()
       const art=root.locator('.shun-art')
       await page.waitForFunction(()=>document.querySelector('.shun-art')?.getAnimations().some(a=>a.effect?.getTiming().duration===820))
       const motion=await art.evaluate(svg=>{
         const hat=svg.querySelector('[data-shun-christmas-hat]')!
         const animation=svg.getAnimations().find(a=>a.effect?.getTiming().duration===820)!
         const stage=document.querySelector('[data-shun-christmas-scenery]')!
         const result:number[][]=[]
         animation.pause()
         for(const time of [0,410,815]){
           animation.currentTime=time
           result.push([svg.getBoundingClientRect().top,hat.getBoundingClientRect().top,stage.getBoundingClientRect().top])
         }
         animation.play()
         return result
       })
       assert.ok(Math.abs(motion[1][0]-motion[0][0])>=2,JSON.stringify(motion))
       assert.ok(motion.every(frame=>Math.abs((frame[1]-frame[0])-(motion[0][1]-motion[0][0]))<=.1))
       assert.ok(motion.every(frame=>Math.abs(frame[2]-motion[0][2])<=.1))
       assert.equal(await scenery.evaluate(el=>getComputedStyle(el).pointerEvents),'none')
       await page.waitForFunction(()=>document.querySelector('[data-matching]')?.getAttribute('data-matching')==='false')
       assert.equal(attempts.length,beforeCalls+1,'actual action dispatches only one synthetic attempt')
       const payload=JSON.parse(attempts.at(-1)!)
       assert.ok(typeof payload.requestId==='string' && payload.requestId.length>8)
       assert.ok((statuses.get(key)??0)>=(beforeRequests??0))
       visible=false
       await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
       await themed.waitFor({state:'detached'})
       assert.equal(await page.evaluate(()=>location.search),'')
       await page.goto('http://holiday-shun.test/shun-master?classic')
       await page.locator('#shun-master-v5').waitFor()
       await page.locator('#shun-record-contrast-record-out').waitFor()
       assert.equal(await page.locator('#shun-record-contrast-record-out').evaluate(el=>getComputedStyle(el).color),'rgb(23, 23, 23)')
       assert.equal(await hat.count(),0)
       assert.equal(await scenery.count(),0)
       assert.equal(await themed.count(),0)
       assert.equal(await page.locator('[data-decoration-asset^="christmas-v4-"]').count(),0)
       if(width<768){
          const classicNav=page.locator('[data-mobile-main-nav]')
          assert.equal(await classicNav.evaluate(el=>getComputedStyle(el).borderTopWidth),'1px')
          assert.notEqual(await classicNav.evaluate(el=>getComputedStyle(el).borderTopColor),'rgba(0, 0, 0, 0)')
          if(output)await classicNav.screenshot({path:join(output,'bottom-classic-'+width+'.png')})
        }
        if(output)await page.screenshot({path:join(output,'classic-'+width+'-'+theme+'.png')})
     }
     console.info('V4',width,theme,engine.name(),'assets',calls.size)
   }finally{
     await context.close()
     if(output&&video)await video.saveAs(join(output,'mobile-real-animation.webm'))
     await browser.close()
   }
 }
})
