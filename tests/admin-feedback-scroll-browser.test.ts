import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit, type BrowserContext, type Page } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const enabled = process.env.ADMIN_FEEDBACK_SCROLL_QA === '1'
const baseline = process.env.ADMIN_FEEDBACK_SCROLL_BEFORE === '1'
const source = `
import { createRoot } from 'react-dom/client'
import { AdminFeedbackPanel } from './app/admin/feedback/AdminFeedbackPanel'
import { OverlayScrollBoundaries } from './components/layout/OverlayScrollBoundaries'
createRoot(document.getElementById('root')).render(<><OverlayScrollBoundaries/><div className="app-shell"><aside className="app-sidebar"/><div className="app-main-area"><div className="app-page-content"><AdminFeedbackPanel initialFeedbackId={location.pathname.split('/')[3]||undefined}/></div></div></div></>)
`
const list = '.admin-feedback-list-item'
const detail = '.admin-feedback-detail-shell'
const scroll = '.admin-feedback-detail-scroll'
const field = '[aria-label="管理员回复内容"]'
const start = '2026-12-26T08:00:00.000Z'
const user = {uid:10001,nickname:'QA user'}
const make = (i:number) => ({id:'qa'+i, title:'Feedback '+i, type:'BUG', typeLabel:'问题反馈', status:'OPEN',statusLabel:'未处理',adminUnread:false,userUnread:false,createdAt:start,updatedAt:start,user})
const makeDetail = (i:number) => ({...make(i),content:'opening long content '.repeat(15),attachments:[],replies:Array.from({length:18},(_,j)=>({id:'reply'+j,content:'Reply '+(j+1)+' '+('long text '.repeat(45)),authorRole:j===0?'USER':'ADMIN',createdAt:start,author:user,attachments:[]}))})

async function setup(context:BrowserContext,css:string,js:string,theme:string,path='/admin/feedback') {
  await context.route('http://feedback-qa.test/admin/feedback**',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+theme+'"><head><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><style>'+css+'</style></head><body><div id=root></div></body></html>'}))
  await context.route('http://feedback-qa.test/api/admin/feedback**',route=>{
    const url = new URL(route.request().url())
    if (url.pathname==='/api/admin/feedback') {
      const n=Number(url.searchParams.get('page')||'1')
      return route.fulfill({json:{feedbacks:Array.from({length:20},(_,i)=>make((n-1)*20+i+1)),total:40}})
    }
    const n=Number(url.pathname.match(/qa(\d+)/)?.[1]||1)
    return route.fulfill({json:{feedback:makeDetail(n)}})
  })
  const page=await context.newPage()
  await page.goto('http://feedback-qa.test'+path)
  await page.addScriptTag({content:js})
  await page.locator(list).first().waitFor()
  return page
}
async function wheel(page:Page, selector:string, amount:number) {
  const loc=page.locator(selector).first()
  const box=await loc.boundingBox()
  assert.ok(box,selector)
  const x=box.x+Math.min(box.width/2,120)
  const y=Math.max(12,Math.min((page.viewportSize()?.height||780)-12,box.y+Math.min(box.height/2,120)))
  await page.mouse.move(x,y)
  await page.mouse.wheel(0,amount)
}
async function waitLock(page:Page,locked:boolean) {
  await page.waitForFunction(expected=>document.documentElement.hasAttribute('data-app-scroll-lock')===expected,locked)
}
const currentY=(page:Page)=>page.evaluate(()=>scrollY)
async function touchAccepted(page:Page,selector:string) {
  return page.locator(selector).first().evaluate(el=>{
    const start=new Event('touchstart',{bubbles:true,cancelable:true})
    const move=new Event('touchmove',{bubbles:true,cancelable:true})
    Object.defineProperty(start,'touches',{value:[{identifier:42,clientX:80,clientY:200}]})
    Object.defineProperty(move,'touches',{value:[{identifier:42,clientX:80,clientY:80}]})
    el.dispatchEvent(start)
    const accepted=el.dispatchEvent(move)
    el.dispatchEvent(new Event('touchend',{bubbles:true,cancelable:true}))
    return accepted
  })
}

test('feedback desktop detail does not lock page; mobile sheet scrolls, closes and survives resize',{skip:!enabled,timeout:150_000},async()=>{
  const [css,bundle]=await Promise.all([productionCss(),buildFixtureBundle(source)])
  for(const engine of [chromium,webkit]){
    if(baseline&&engine===webkit)continue
    const browser=await engine.launch()
    try {
      for(const theme of baseline?['day']:['day','midnight']){
        const context=await browser.newContext({viewport:{width:1280,height:780}})
        try{
          const page=await setup(context,css+'\n'+bundle.css,bundle.js,theme)
          await page.locator(list).nth(1).click()
          await page.locator(detail+' h2').waitFor()
          assert.equal(await page.locator(detail+' h2').textContent(),'Feedback 2')
          if(baseline){
            await waitLock(page,true)
            const previous=await currentY(page)
            await wheel(page,list,600)
            await page.waitForTimeout(250)
            assert.equal(await currentY(page),previous,'desktop bug: page is frozen')
            console.info('BASELINE_REPRODUCED_DESKTOP_SCROLL_LOCK')
            continue
          }
          await waitLock(page,false)
          assert.equal(await page.locator(detail).getAttribute('role'),'region')
          await wheel(page,list,650)
          await page.waitForFunction(()=>scrollY>150)
          assert.equal(await touchAccepted(page,list),true)
          await page.locator(list).last().scrollIntoViewIfNeeded()
          await page.locator(list).last().click()
          await page.waitForFunction(()=>document.querySelector('.admin-feedback-detail-shell h2')?.textContent==='Feedback 20')
          await page.locator('.admin-feedback-pagination').scrollIntoViewIfNeeded()
          await page.locator('.pagination-edge').last().click()
          await page.waitForFunction(()=>document.querySelector('.admin-feedback-list-item p')?.textContent==='Feedback 21')
          await page.locator(field).scrollIntoViewIfNeeded()
          await page.locator(field).fill('Unsent QA reply')
          await page.setViewportSize({width:390,height:780})
          await waitLock(page,true)
          assert.equal(await page.locator(detail).getAttribute('role'),'dialog')
          assert.equal(await page.locator(field).inputValue(),'Unsent QA reply')
          await wheel(page,scroll,600)
          await page.waitForFunction(()=>document.querySelector('.admin-feedback-detail-scroll')!.scrollTop>100)
          assert.equal(await touchAccepted(page,scroll),true)
          await page.setViewportSize({width:768,height:780})
          await waitLock(page,false)
          assert.equal(await page.locator(detail).getAttribute('role'),'region')
          assert.equal(await page.locator(field).inputValue(),'Unsent QA reply')
          await page.getByRole('button',{name:'回复并通知用户'}).click()
          await page.waitForFunction(()=>document.body.textContent?.includes('回复已发送'))
          assert.equal(await page.locator(field).inputValue(),'')
          await page.setViewportSize({width:1280,height:780})
          await page.evaluate(()=>window.scrollTo(0,200))
          await page.waitForFunction(()=>scrollY>100)
          await page.evaluate(()=>{(document.activeElement as HTMLElement|null)?.blur()})
          await page.keyboard.press('End')
          await page.waitForFunction(()=>scrollY>300)
        }finally{await context.close()}
        const mobile=await browser.newContext({viewport:{width:390,height:780},hasTouch:true,isMobile:true})
        try{
          const page=await setup(mobile,css+'\n'+bundle.css,bundle.js,theme)
          await page.locator(list).nth(7).scrollIntoViewIfNeeded()
          const previous=await currentY(page)
          assert.ok(previous>100)
          await page.locator(list).nth(7).click()
          await waitLock(page,true)
          await page.waitForFunction(()=>document.querySelector('.admin-feedback-detail-shell h2')?.textContent==='Feedback 8')
          assert.equal(await page.locator(detail).getAttribute('aria-modal'),'true')
          // Playwright cannot issue mouse.wheel in a mobile WebKit context.
          // Verify the shared touch boundary permits a downward gesture,
          // then check real overflow geometry in that Safari viewport.
          if(engine===webkit){
            assert.equal(await touchAccepted(page,scroll),true)
            await page.locator(scroll).evaluate(el=>el.scrollBy(0,600))
          }else await wheel(page,scroll,600)
          await page.waitForFunction(()=>document.querySelector('.admin-feedback-detail-scroll')!.scrollTop>100)
          await page.locator(field).fill('Mobile QA reply')
          page.once('dialog',dialog=>dialog.dismiss())
          await page.locator('.admin-feedback-mobile-close').click()
          await waitLock(page,true)
          assert.equal(await page.locator(field).inputValue(),'Mobile QA reply')
          await page.locator(field).fill('')
          await page.keyboard.press('Escape')
          await waitLock(page,false)
          await page.waitForFunction(expected=>Math.abs(scrollY-expected)<5,previous)
          assert.equal(await page.locator(detail).isVisible(),false)
          await page.locator(list).nth(7).click()
          await waitLock(page,true)
          await page.goBack()
          await waitLock(page,false)
          assert.equal(await page.locator(detail).isVisible(),false)
          const direct=await setup(await browser.newContext({viewport:{width:1280,height:780}}),css+'\n'+bundle.css,bundle.js,theme,'/admin/feedback/qa5')
          try{
            await direct.waitForFunction(()=>document.querySelector('.admin-feedback-detail-shell h2')?.textContent==='Feedback 5')
            await waitLock(direct,false)
          }finally{await direct.context().close()}
        }finally{await mobile.close()}
        console.info('PASS',engine.name(),theme)
      }
    }finally{await browser.close()}
  }
})