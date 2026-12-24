import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
test('actual concert comment picker sends GIF to event-scoped endpoint and ordinary PNG remains legacy',{skip:process.env.ECFC_CONCERT_GIF_BROWSER_QA!=='1',timeout:90000},async()=>{
  const bundle=await buildFixtureBundle("import {createRoot} from 'react-dom/client';import {ConcertDiscussion} from './components/concerts/ConcertDiscussion';createRoot(document.getElementById('root')).render(<ConcertDiscussion slug='event-a' showId='show-a' isAuthenticated canComment />)")
  const browser=await chromium.launch()
  try{
    const page=await browser.newPage({viewport:{width:390,height:700}})
    const routes:string[]=[]
    await page.route('http://post-qa.test/',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div>'}))
    await page.route('**/api/concert-events/event-a/discussion?*',route=>{
      if(route.request().method()==='GET')return route.fulfill({json:{comments:[],page:1,total:0,totalPages:1,pageSize:10}})
      routes.push('concert');assert.equal(new URL(route.request().url()).searchParams.get('showId'),'show-a')
      assert.match(route.request().headers()['content-type'],/^multipart\/form-data/)
      assert.ok(route.request().postDataBuffer()?.includes(Buffer.from('GIF89a')))
      return route.fulfill({json:{url:'/fixture.gif'}})
    })
    await page.route('**/api/uploads/content-image',route=>{
      routes.push('legacy');assert.match(route.request().headers()['content-type'],/^multipart\/form-data/)
      return route.fulfill({json:{url:'/fixture.png'}})
    })
    await page.route('**/fixture.*',route=>route.fulfill({status:200,contentType:'image/gif',body:Buffer.from('47494638396101000100800000000000ffffff2c00000000010001000002024401003b','hex')}))
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content:bundle.js})
    const picker=page.locator('input[type=file]')
    await picker.setInputFiles({name:'fixture.gif',mimeType:'image/gif',buffer:Buffer.from('GIF89a')})
    await page.getByText('图片已上传，可预览后提交').waitFor()
    await picker.setInputFiles({name:'fixture.png',mimeType:'image/png',buffer:Buffer.from('PNG')})
    await page.getByText('图片已上传，可预览后提交').waitFor()
    assert.deepEqual(routes,['concert','legacy'])
  }finally{await browser.close()}
})
