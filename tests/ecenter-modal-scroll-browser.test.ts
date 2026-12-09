import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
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
    {parent&&createPortal(<section role="dialog" aria-modal="true" aria-label="Parent fixture modal" style={{position:'fixed',inset:'18% 12%',overflowY:'auto',background:'white',zIndex:1000}}>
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
      const parent=page.getByRole('dialog',{name:'Parent fixture modal'})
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
      await inner.getByRole('dialog',{name:'Parent fixture modal'}).evaluate(el=>el.scrollTop=0)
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
