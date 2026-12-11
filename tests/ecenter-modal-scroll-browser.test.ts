import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Page, type Video } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const enabled = process.env.ECENTER_SCROLL_QA === '1'
const baseline = process.env.ECENTER_SCROLL_BEFORE_REF
const evidence = process.env.ECENTER_SCROLL_EVIDENCE
const source = `
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { MobileNavigation } from './components/layout/MobileNavigation'
import { OverlayScrollBoundaries } from './components/layout/OverlayScrollBoundaries'
import { mergeEcenterFeatureSettings } from './lib/ecenter-features'
const first = mergeEcenterFeatureSettings().find(f=>f.showInCenter)
const many = Array.from({length:42},(_,i)=>({...first,featureKey:'fixture-'+i,href:'/destination/'+i,label:'Entry '+i, hidden:false, showInCenter:true, requiresAdmin:false}))
const compact = new URLSearchParams(location.search).has('short')
const independent = new URLSearchParams(location.search).has('inner')
function App(){
  const [parent,setParent]=useState(false),[child,setChild]=useState(false),[floating,setFloating]=useState(false)
  const [page,setPage]=useState(1)
  const [position,setPosition]=useState(0)
  useEffect(()=>{const update=()=>setPosition(window.scrollY); update(); window.addEventListener('scroll',update,{passive:true}); return ()=>window.removeEventListener('scroll',update)},[])
  const topButton={position:'fixed',top:'12px',right:'8px',zIndex:18}
  return <>
    {!window.__before&&<OverlayScrollBoundaries />}
    <output id="fixture-position" style={{position:'fixed',top:8,left:8,padding:6,zIndex:999999,pointerEvents:'none',background:'#172c41',color:'white',fontWeight:700}}>Window scroll: {position}px</output>
    <div className="app-shell"><div className="app-main-area"><main className="app-page-content">
      <div id="columns" data-page-scroll-root={independent?'':undefined} style={independent?{height:'60vh',overflowY:'auto'}:undefined}>
        {Array.from({length:page*24},(_,i)=><article key={i} style={{height:110,borderBottom:'1px solid #ccc'}}>Forum fixture {i+1}</article>)}
        <button type="button" id="more" onClick={()=>setPage(page+1)}>More posts</button>
      </div>
      <button style={topButton} onClick={()=>setParent(true)}>Parent fixture</button>
      <button style={{...topButton,top:'45px'}} onClick={()=>setFloating(true)}>Floating fixture</button>
    </main></div>
    <MobileNavigation unreadCount={0} canAccessAdmin={false} ecenterFeatures={compact?many.slice(0,2):many}/></div>
    {parent&&createPortal(<section role="alertdialog" aria-modal="true" aria-label="Parent fixture modal" style={{position:'fixed',inset:'18% 12%',overflowY:'auto',background:'white',zIndex:1000}}>
      <button onClick={()=>setChild(true)}>Nested fixture</button><button onClick={()=>setParent(false)}>Close parent</button>
      <textarea aria-label="Fixture entry" defaultValue="test"/>
      <div style={{height:1400}}>Parent scrolling area</div>
    </section>,document.body)}
    {child&&createPortal(<section role="dialog" aria-modal="true" aria-label="Child fixture modal" style={{position:'fixed',inset:'29% 22%',background:'white',zIndex:1001}}><button onClick={()=>setChild(false)}>Close child</button></section>,document.body)}
    {floating&&createPortal(<section data-scroll-boundary="panel" id="floating" style={{position:'fixed',top:120,right:20,width:160,height:95,background:'white',zIndex:1002}}>Nonmodal fixture</section>,document.body)}
  </>
}
createRoot(document.getElementById('root')).render(<App/>)
`
const sheet = '.mobile-center-sheet'
const nav = sheet+'>nav'
const toggle = '.mobile-center-button'

async function wheelOn(page:Page, selector:string, amount:number) {
  const b = await page.locator(selector).boundingBox()
  assert.ok(b, selector)
  await page.mouse.move(b.x+b.width/2,b.y+b.height/2)
  await page.mouse.wheel(0,amount)
  await page.waitForTimeout(100)
}
async function touchProbe(page: Page, selector:string, direction:number) {
  return page.locator(selector).evaluate((element,dy)=>{
    const start = new Event('touchstart',{bubbles:true,cancelable:true})
    const move = new Event('touchmove',{bubbles:true,cancelable:true})
    Object.defineProperty(start,'touches',{value:[{identifier:41,clientX:12,clientY:96}]})
    Object.defineProperty(move,'touches',{value:[{identifier:41,clientX:12,clientY:96-dy}]})
    element.dispatchEvent(start)
    const accepted = element.dispatchEvent(move)
    element.dispatchEvent(new Event('touchend',{bubbles:true,cancelable:true}))
    return accepted
  },direction)
}

test('E center production surfaces retain background scroll through boundaries, nested stacks and repeated visits',{skip:!enabled,timeout:150_000},async()=>{
  const overrides = new Map<string,string>()
  if(baseline) {
    assert.match(baseline,/^[a-f0-9]{7,40}$/)
    const file = 'components/layout/MobileNavigation.tsx'
    overrides.set(resolve(file),execFileSync('git',['show',baseline+':'+file],{encoding:'utf8'}))
  }
  const [css,bundle] = await Promise.all([productionCss(),buildFixtureBundle(source,overrides)])
  if(evidence) await mkdir(evidence,{recursive:true})
  for(const [engine,width] of [[chromium,390],[webkit,390],[chromium,1280]] as const){
    if(baseline&&engine!==chromium)continue
    const browser=await engine.launch()
    const context=await browser.newContext({viewport:{width,height:780},hasTouch:width<768,...(evidence?{recordVideo:{dir:evidence}}:{})})
    let mainVideo: Video|null = null
    try {
      await context.route(/^http:\/\/post-qa\.test\//,request=>request.fulfill({contentType:"text/html",body:"<!doctype html><html><head><meta charset=utf-8><meta name=viewport content=\"width=device-width,initial-scale=1\"><style>"+css+"\n"+bundle.css+"</style></head><body><div id=root></div></body></html>"}))
      const open=async(path:string)=>{
        const html=await context.newPage()
        await html.goto('http://post-qa.test'+path)
        await html.evaluate(before=>{Object.assign(window,{__before:before})},!!baseline)
        await html.addScriptTag({content:bundle.js})
        return html
      }
      const page=await open('/')
      mainVideo=page.video()
      const doc=page.locator('html')
      await page.waitForSelector('#columns')
      await page.evaluate(()=>window.scrollTo(0,720))
      await page.waitForFunction(()=>scrollY===720)
      if(width<768){
        const start=await page.locator('#columns article').first().evaluate(el=>el.getBoundingClientRect().top)
        await page.locator(toggle).click()
        await page.locator(sheet).waitFor()
        if(baseline){
          await page.waitForFunction(()=>document.body.style.position==='fixed')
          assert.equal(await page.evaluate(()=>window.scrollY),0,'old fixed-body snapshot resets the live document scroll offset')
          console.info('BEFORE',engine.name(),width,'actual windowY',await page.evaluate(()=>window.scrollY),'original',720)
          await wheelOn(page,sheet,460)
          if(evidence)await page.waitForTimeout(650)
          await page.locator(sheet+' header button').last().click()
          await page.waitForFunction(()=>window.scrollY===720)
          if(evidence)await page.waitForTimeout(450)
          continue
        }
        await page.waitForFunction(()=>document.documentElement.hasAttribute('data-app-scroll-lock'))
        assert.equal(await page.evaluate(()=>window.scrollY),720)
        assert.equal(await page.locator('#columns article').first().evaluate(el=>el.getBoundingClientRect().top),start)
        const title = page.locator(sheet+'>header')
        const titleY = (await title.boundingBox())?.y
        await wheelOn(page,nav,620)
        assert.ok(await page.locator(nav).evaluate(el=>el.scrollTop>0))
        assert.equal((await title.boundingBox())?.y,titleY)
        await page.locator(nav).evaluate(el=>el.scrollTop=el.scrollHeight)
        await wheelOn(page,nav,740)
        assert.notEqual(await touchProbe(page,nav,130),true,'bottom finger movement must not chain to document')
        await page.locator(nav).evaluate(el=>el.scrollTop=32)
        assert.notEqual(await touchProbe(page,nav,130),false,'available scroll must keep touch default')
        await page.locator(nav).evaluate(el=>el.scrollTop=0)
        await wheelOn(page,nav,-500)
        assert.notEqual(await touchProbe(page,nav,-130),true,'top finger movement must not scroll the document')
        assert.equal(await page.evaluate(()=>window.scrollY),720)
        await page.locator(sheet+' header button').last().click()
        await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-app-scroll-lock'))
        assert.equal(await page.evaluate(()=>window.scrollY),720)
        for(let i=0;i<20;i++){
          await page.locator(toggle).click()
          await page.waitForFunction(()=>document.documentElement.hasAttribute('data-app-scroll-lock'))
          await page.locator(sheet+' header button').last().click()
          await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-app-scroll-lock'))
        }
        assert.equal(await page.evaluate(()=>window.scrollY),720)
        await wheelOn(page,'#columns article:nth-child(9)',300)
        assert.ok(await page.evaluate(()=>window.scrollY>720))
        const short = await open('/?short')
        await short.evaluate(()=>scrollTo(0,0))
        await short.locator(toggle).click()
        await short.locator(nav).waitFor()
        await wheelOn(short,nav,350)
        assert.equal(await short.evaluate(()=>scrollY),0)
        await short.locator(nav+' button').first().click()
        await short.waitForURL('**/destination/0')
        assert.equal(await short.locator('html').getAttribute('data-app-scroll-lock'),null)
        await short.close()
      }
      if(baseline)continue
      await page.evaluate(()=>scrollTo(0,720))
      await page.getByRole('button',{name:'Parent fixture',exact:true}).click()
      await page.waitForFunction(()=>document.documentElement.hasAttribute('data-app-scroll-lock'))
      const parent=page.getByRole('alertdialog',{name:'Parent fixture modal'})
      await page.getByRole('button',{name:'Nested fixture'}).click()
      const child=page.getByRole('dialog',{name:'Child fixture modal'})
      await child.waitFor()
      await wheelOn(page,'[aria-label="Child fixture modal"]',860)
      assert.equal(await parent.evaluate(el=>el.scrollTop),0)
      assert.equal(await page.evaluate(()=>scrollY),720)
      await child.getByRole('button',{name:'Close child'}).click()
      assert.notEqual(await doc.getAttribute('data-app-scroll-lock'),null)
      const editable=parent.getByRole('textbox')
      await editable.fill('preserve text entry')
      assert.equal(await editable.inputValue(),'preserve text entry')
      await wheelOn(page,'[aria-label="Parent fixture modal"]',350)
      assert.ok(await parent.evaluate(el=>el.scrollTop>0))
      await parent.evaluate(el=>el.scrollTop=0)
      await parent.getByRole('button',{name:'Close parent'}).click()
      await page.waitForFunction(()=>!document.documentElement.hasAttribute('data-app-scroll-lock'))
      assert.equal(await page.evaluate(()=>scrollY),720)
      await page.getByRole('button',{name:'Floating fixture'}).click()
      await wheelOn(page,'#floating',350)
      assert.equal(await page.evaluate(()=>scrollY),720)
      assert.equal(await doc.getAttribute('data-app-scroll-lock'),null)
      await page.evaluate(()=>scrollTo(0,document.body.scrollHeight))
      await page.getByRole('button',{name:'More posts'}).click()
      assert.equal(await page.locator('#columns article').count(),48)
      const inner = await open('/?inner')
      await inner.locator('#columns').evaluate(el=>el.scrollTop=550)
      await inner.getByRole('button',{name:'Parent fixture',exact:true}).click()
      await inner.waitForFunction(()=>document.querySelector('#columns')?.hasAttribute('data-app-scroll-lock-root'))
      await wheelOn(inner,'[aria-label="Parent fixture modal"]',520)
      assert.equal(await inner.locator('#columns').evaluate(el=>el.scrollTop),550)
      await inner.getByRole('alertdialog',{name:'Parent fixture modal'}).evaluate(el=>el.scrollTop=0)
      await inner.getByRole('button',{name:'Close parent'}).click()
      await inner.waitForFunction(()=>!document.querySelector('#columns')?.hasAttribute('data-app-scroll-lock-root'))
      assert.equal(await inner.locator('#columns').evaluate(el=>el.scrollTop),550)
    } finally {
      await context.close()
      if(evidence&&mainVideo)await mainVideo.saveAs(resolve(evidence,(baseline?'before-':'after-')+engine.name()+'-'+width+'.webm'))
      await browser.close()
    }
  }
})

const dockBaseline = process.env.FRIEND_DOCK_SCROLL_BEFORE_REF
const dockEvidence = process.env.FRIEND_DOCK_SCROLL_EVIDENCE_DIR
const dockSource = `
import { createRoot } from 'react-dom/client'
import { FriendDock } from './components/FriendDock'
import { OverlayScrollBoundaries } from './components/layout/OverlayScrollBoundaries'
const independent = new URLSearchParams(location.search).has('inner')
createRoot(document.getElementById('root')).render(<>
  {!window.__dockBaseline && <OverlayScrollBoundaries />}
  <div className="app-shell"><div className="app-main-area"><main className="app-page-content">
    <div id="forum-feed" data-page-scroll-root={independent?'':undefined}
      style={independent?{height:'60vh',overflowY:'auto'}:undefined}>
      {Array.from({length:36},(_,i)=><article key={i} style={{height:104,borderBottom:'1px solid #ccc',padding:12}}>Forum post {i+1}</article>)}
    </div>
  </main></div><FriendDock currentUserId="forum-scroll-fixture" /></div>
</>)
`
const growthFixture = {
  points: 0, todayEarned: 0,
  today: { complete: false, total: 30, completed: 0, dateKey: '2026-12-09',
    items: Array.from({ length: 30 }, (_, i) => ({ code: 'task-'+i, title: 'Forum growth fixture '+i, description: '', reward: 0 })) },
  passive: { items: [] }, week: { completedDays: 0, totalDays: 7, milestones: [] },
  newLife: { total: 0, completedCount: 0, items: [] }, rewardRules: [],
}
const panel = '.friend-dock-panel'
const content = panel + ' .growth-panel:not([inert] .growth-panel)'
const feed = '#forum-feed'
const rootLock = 'data-app-scroll-lock'

async function gesture(page: Page, selector: string, dy: number, touch: boolean) {
  const box = await page.locator(selector).boundingBox()
  assert.ok(box, selector)
  // Point inside the viewport even when the document has been scrolled through many rows.
  const x = selector === feed ? box.x + 25 : box.x + box.width/2
  const height = page.viewportSize()!.height
  const y = Math.min(height-120, Math.max(120, box.y+box.height/2))
  if (touch) {
    const session = await page.context().newCDPSession(page)
    try {
      const point = { x: Math.round(x), y: Math.round(y) }
      await session.send('Input.dispatchTouchEvent',{ type:'touchStart', touchPoints:[point] })
      for (let step=1;step<=8;step++) {
        await session.send('Input.dispatchTouchEvent',{ type:'touchMove', touchPoints:[{...point,y:point.y-dy*step/8}] })
        await page.waitForTimeout(20)
      }
      await session.send('Input.dispatchTouchEvent',{ type:'touchEnd', touchPoints:[] })
    } finally { await session.detach() }
  } else {
    await page.mouse.move(x,y)
    await page.mouse.wheel(0, dy*3)
  }
  await page.waitForTimeout(320)
}

test('real FriendDock on a scrolling forum shell: growth gestures, viewport and nested feed, desktop nonmodal', {
  skip: !enabled, timeout: 125_000,
}, async () => {
  const overrides = new Map<string,string>()
  if (dockBaseline) {
    assert.match(dockBaseline,/^[a-f0-9]{7,40}$/)
    const file = 'components/FriendDock.tsx'
    overrides.set(resolve(file),execFileSync('git',['show',dockBaseline+':'+file],{encoding:'utf8'}))
  }
  const [baseCss,bundle,pagerCss] = await Promise.all([productionCss(),buildFixtureBundle(dockSource,overrides),readFile(resolve('app/friend-swipe-pager.css'),'utf8')]); const css = baseCss + pagerCss
  if (dockEvidence) await mkdir(dockEvidence,{recursive:true})
  for (const [engine, width, touchscreen] of [[chromium,390,true],[webkit,390,true],[chromium,1024,true],[chromium,1280,false]] as const) {
    const mobile = width < 768 || touchscreen
    const touch = touchscreen && engine === chromium
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({viewport:{width,height:820},hasTouch:mobile,isMobile:touch,
        ...(dockEvidence?{recordVideo:{dir:dockEvidence,size:{width,height:820}}}:{})})
      await context.route(/http:\/\/post-qa\.test\/api\//,route=>route.fulfill({json:
        new URL(route.request().url()).pathname === '/api/growth' ? growthFixture : {},
      }))
      await context.route('http://post-qa.test/forum*',route=>route.fulfill({contentType:'text/html',body:
        '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'</style><style>html,body{margin:0;padding:0}</style></head><body><div id="root"></div></body></html>',
      }))
      for (const independent of [false,true]) {
        const page = await context.newPage()
        await page.goto('http://post-qa.test/forum'+(independent?'?inner':''))
        if (dockBaseline) await page.evaluate(() => Reflect.set(window,'__dockBaseline',true))
        await page.addScriptTag({ content:bundle.js })
        const launcher = page.locator('.friend-dock-toggle[aria-expanded="false"]')
        await launcher.waitFor()
        const position = () => page.evaluate(inner=>inner?document.querySelector('#forum-feed')!.scrollTop:-document.querySelector('#forum-feed')!.getBoundingClientRect().top,independent)
        await page.evaluate(inner=>inner?document.querySelector('#forum-feed')!.scrollTo(0,700):window.scrollTo(0,700 + document.querySelector('#forum-feed')!.getBoundingClientRect().top),independent)
        assert.equal(await position(),700)
        await launcher.click()
        const growthPanel = page.locator(content)
        await growthPanel.getByText('Forum growth fixture 0',{exact:true}).waitFor()
        await page.locator(panel).evaluate(async el=>{ await Promise.all(el.getAnimations().map(animation=>animation.finished.catch(()=>{}))) })
        if (!dockBaseline) {
          assert.equal(await page.locator(panel).getAttribute('data-scroll-boundary'),mobile?'modal':'panel')
          assert.equal(await page.locator('html').getAttribute(rootLock)!==null,mobile)
        }
        const openPosition = await position()
        if (!dockBaseline) {
          assert.equal(openPosition,700,'opening must not move the feed')
          // Legacy root overflow:hidden still accepts document scroll, as can happen
          // with browser viewport/focus scrolling after a touch has already begun.
          if (mobile && !independent) {
            await page.evaluate(() => window.scrollTo(0,1400))
            assert.equal(await position(),openPosition,'the visible feed cannot move during the touch modal')
          }
          assert.equal(await page.locator('body').evaluate(el=>getComputedStyle(el).position==='fixed'),mobile)
        }
        await gesture(page,content,95,touch)
        assert.ok(await growthPanel.evaluate(el=>el.scrollTop>0),`gesture must scroll the real growth panel (${engine.name()} ${width}px, nested=${independent})`)
        assert.equal(await position(),openPosition,'available panel scrolling must not move the feed')
        await growthPanel.evaluate(el=>{ el.scrollTop=el.scrollHeight })
        await gesture(page,content,100,touch)
        assert.equal(await position(),openPosition,'panel bottom must not chain to the feed')
        await growthPanel.evaluate(el=>{ el.scrollTop=0 })
        await gesture(page,content,-100,touch)
        assert.equal(await position(),openPosition,'panel top must not chain to the feed')
        if (!mobile) {
          await gesture(page,feed,100,false)
          assert.ok(await position()>700,'desktop nonmodal must allow scrolling outside the panel')
        }
        const beforeClose = await position()
        await page.locator(panel+' .friend-dock-header-actions > button').last().click()
        await page.locator(panel).waitFor({state:'detached'})
        assert.equal(await position(),mobile?700:beforeClose,'closing must retain the feed position')
        if (mobile) {
          await gesture(page,feed,100,touch)
          assert.ok(await position()>700,'forum scroll resumes after the dock closes')
        }
        const video = page.video()
        await page.close()
        if (dockEvidence && video) await video.saveAs(resolve(dockEvidence,
          `${dockBaseline?'before':'after'}-${engine.name()}-${width}-${independent?'inner':'document'}.webm`))
      }
      await context.close()
    } finally { await browser.close() }
  }
})

test('FriendDock renders live adjacent pages during drag and leaves header fixed', {
  skip: !enabled, timeout: 75_000,
}, async () => {
  const [baseCss, bundle, swipeCss] = await Promise.all([productionCss(),buildFixtureBundle(dockSource),readFile(resolve('app/friend-swipe-pager.css'),'utf8')])
  const html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+baseCss+swipeCss+'</style><div id="root"></div>'
  for (const engine of [chromium,webkit]) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({viewport:{width:390,height:820},hasTouch:true,isMobile:true,reducedMotion:'reduce'})
      let growthRequests = 0
      await context.route('http://post-qa.test/forum',route=>route.fulfill({contentType:'text/html',body:html}))
      await context.route(/http:\/\/post-qa\.test\/api\//,route=>{
        if(new URL(route.request().url()).pathname==='/api/growth'){
          growthRequests++
          return route.fulfill({json:growthFixture})
        }
        return route.fulfill({json:{friendTotal:0,total:0,groups:[],friends:[],conversations:[]}})
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/forum')
      await page.addScriptTag({content:bundle.js})
      await page.locator('.friend-dock-toggle[aria-expanded="false"]').click()
      await page.getByRole('tab',{name:'今天只做一件事',selected:true}).waitFor()
      const viewport=page.getByTestId('friend-swipe-viewport')
      await page.waitForFunction(()=>document.querySelectorAll('[data-swipe-scroll].growth-panel').length===2)
      const box=await viewport.boundingBox()
      assert.ok(box)
      const header=await page.locator('.friend-dock-header').boundingBox()
      const x=Math.round(box.x+box.width*.91), y=Math.round(box.y+box.height*.80)
      const cdp=engine===chromium?await context.newCDPSession(page):null
      if(!cdp) await viewport.evaluate(node=>{
        node.setPointerCapture=()=>{}
        node.releasePointerCapture=()=>{}
        node.hasPointerCapture=()=>false
      })
      let lastX=x
      async function move(action:'down'|'move'|'up', to=action==='up'?lastX:x) {
        lastX=to
        if(cdp) {
          const type=action==='down'?'touchStart':action==='move'?'touchMove':'touchEnd'
          await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:action==='up'?[]:[{x:Math.round(to),y,id:1}]})
        } else {
          await viewport.dispatchEvent('pointer'+action,{pointerId:1,pointerType:'touch',isPrimary:true,clientX:to,clientY:y,bubbles:true})
        }
      }
      await move('down')
      for(const fraction of [.25,.5,.75,.50]){
        await move('move',x-box.width*fraction)
        await page.waitForFunction(f=>Math.abs(Number(document.querySelector('[data-testid="friend-swipe-viewport"]')?.getAttribute('data-position'))-2-f)<.06, fraction, {timeout:1500})
        assert.deepEqual(await page.locator('.friend-dock-header').boundingBox(),header)
      }
      await move('move',x-box.width*.80)
      await move('up')
      await page.getByRole('tab',{name:'新生活',selected:true}).waitFor()
      assert.equal(growthRequests,1,'the already rendered pane needs no second request')
      await context.close()
    } finally { await browser.close() }
  }
})
