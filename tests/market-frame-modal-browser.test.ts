import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const QA = process.env.MARKET_FRAME_MODAL_QA === '1'
const fixture = {
  id:'art-a',name:'蓝色试戴框',description:'很长的头像框介绍'.repeat(32),
  frame:{frameId:'art-frame-a',name:'蓝色试戴框',imageUrl:'/qa-frame.png',avatarScale:1,avatarOffsetX:0,avatarOffsetY:0,frameScale:1.4},
  creator:{uid:2701,nickname:'试戴作者'},saleCount:4,ruleVersion:12,available:true,prices:{30:83,60:137},
  ownership:{state:'UNOWNED',equipped:false,equippedRecordId:null,canPurchase:true,recordId:null,renewal:false,expiresAt:null},
}

test('real card and modal keep the catalog in place and use a confirmed server quote', {skip:!QA,timeout:75_000}, async () => {
  const {js,css} = await buildFixtureBundle(`
    import { createElement } from 'react'
    import { createRoot } from 'react-dom/client'
    import { MarketFrameCard } from './components/market/MarketFrameCard'
    createRoot(document.getElementById('root')).render(createElement('main', {style:{minHeight:'2000px',paddingTop:460}},
      createElement(MarketFrameCard, { product:${JSON.stringify(fixture)}, viewerUid: 691, nickname:'测试头像' })))
  `)
  for (const [engine,width] of [[chromium,1280],[webkit,390],[chromium,320]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({viewport:{width,height:740}})
      await context.addInitScript({content: "Object.defineProperty(crypto,'randomUUID',{value:()=> '00000000-0000-4000-8000-000000000001'});"})
      await serveShell(context,(await productionCss()) + css)
      let posts = 0
      let equip = 0
      let reads = 0
      let bought = false
      let worn = false
      const cases: string[] = []
      await context.route('**/api/market/avatar-frames/art-a', r => {
        reads++
        return r.fulfill({json:{balance:bought?63:200,product:{...fixture,saleCount:bought?5:4,
          ownership:bought?{...fixture.ownership,equipped:worn,equippedRecordId:worn?'own-a':null,recordId:'own-a',canPurchase:false,state:'OWNED'}:fixture.ownership}}})
      })
      await context.route('**/api/market/avatar-frames/art-a/purchase', async r => {
        posts++
        const value = r.request().postDataJSON()
        assert.equal(value.durationDays,60)
        assert.equal(value.ruleVersion,12)
        assert.equal(value.requestKey,r.request().headers()['idempotency-key'])
        assert.equal(value.price,undefined)
        bought = true
        await r.fulfill({status:201,json:{exchange:{id:'receipt-a',amount:137,productId:'art-a',ownershipId:'own-a'}}})
      })
      await context.route('**/api/avatar-frames/equip**', async r => {
        equip++
        cases.push(r.request().method())
        if (r.request().method()==='DELETE') {
          assert.equal(new URL(r.request().url()).searchParams.get('expectedId'),'own-a')
          worn=false
        } else {
          assert.equal(r.request().postDataJSON().userAvatarFrameId,'own-a')
          worn=true
        }
        await r.fulfill({json:{uid:691,frame:worn?fixture.frame:null}})
      })
      const page = await context.newPage()
      const pageErrors: string[] = []
      page.on('pageerror', error => pageErrors.push(error.message))
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:js})
      const trigger = page.getByRole('button',{name:'试戴与兑换'})
      await trigger.waitFor()
      assert.equal(reads,0)
      await page.evaluate(() => window.scrollTo(0,350))
      const scroll = await page.evaluate(()=>scrollY)
      await trigger.click()
      const modal = page.getByRole('dialog',{name:'试戴蓝色试戴框'})
      await modal.getByText(/余额 200/).waitFor()
      assert.equal(posts,0)
      assert.equal(equip,0)
      assert.equal(reads,1)
      assert.deepEqual(await page.evaluate(() => [document.documentElement, document.body].map(el => getComputedStyle(el).overflowY)), ['hidden', 'hidden'])
      if (width === 1280) {
        await page.mouse.move(1, 350)
        await page.mouse.wheel(0, 330)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        assert.equal(await page.evaluate(() => scrollY), scroll)
      }
      assert.equal((await modal.locator('button').filter({hasText:'刷新服务端状态'}).count()),0)
      const box = await modal.boundingBox()
      assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=width && box.y+box.height<=740)
      await modal.getByRole('button',{name:/60天/}).click()
      const quote = modal.getByRole('button',{name:'137挂号费 · 兑换'})
      await quote.click()
      await modal.getByRole('button',{name:'取消',exact:true}).click()
      assert.equal(posts,0)
      if (process.env.MARKET_FRAME_EVIDENCE_DIR) {
        await mkdir(process.env.MARKET_FRAME_EVIDENCE_DIR,{recursive:true})
        await page.screenshot({path:join(process.env.MARKET_FRAME_EVIDENCE_DIR,width+'-compact.png')})
      }
      await quote.click()
      await modal.getByRole('button',{name:'确认扣费兑换'}).click()
      await modal.getByText(/余额 63/).waitFor({timeout:4000}).catch(async error => { throw new Error(JSON.stringify({posts,reads,bought,pageErrors,uuid:await page.evaluate(()=>typeof crypto.randomUUID),body:await modal.innerText()}), {cause:error}) })
      assert.equal(posts,1)
      assert.equal(equip,0)
      await modal.getByRole('button',{name:'立即佩戴'}).click()
      await modal.getByRole('button',{name:'取消佩戴'}).click()
      await modal.getByRole('button',{name:'立即佩戴'}).waitFor()
      assert.deepEqual(cases,['POST','DELETE'])
      assert.equal(equip,2)
      await modal.getByRole('button',{name:'关闭试戴'}).click()
      await modal.waitFor({state:'hidden'})
      assert.equal(page.url(),'http://post-qa.test/')
      assert.equal(await page.evaluate(()=>scrollY),scroll)
      assert.equal(await trigger.evaluate(el=>document.activeElement===el),true)
      assert.equal(await page.evaluate(() => [document.documentElement, document.body].some(el => getComputedStyle(el).overflowY === 'hidden')), false)
    } finally {await browser.close()}
  }
})
