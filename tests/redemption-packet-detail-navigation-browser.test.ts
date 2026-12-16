import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('packet background closes only details and top-left returns to previous page', { skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90_000 }, async () => {
  const bundle = await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    createRoot(document.querySelector('#root')).render(<PacketClient />)
  `)
  for (const engine of [chromium, webkit]) {
    const browser=await engine.launch()
    try {
      const context=await browser.newContext({viewport:{width:390,height:800},reducedMotion:engine===webkit?'reduce':'no-preference',hasTouch:true})
      await serveShell(context,bundle.css)
      const date='2026-12-16T12:00:00Z'
      const receipt={id:'synthetic-receipt',pointsAmount:74,createdAt:date,packet:{name:'合成红包'}}
      const packet={id:'synthetic-packet',name:'合成红包',theme:'WINE',blessing:'测试祝福',status:'ACTIVE',startsAt:date,endsAt:null,remaining:9,recipients:0,perUser:1,mine:[]}
      const details={...packet,showClaims:true,records:[{slot:1,nickname:'合成领取人',createdAt:date,pointsAmount:74,isSelf:true},...Array.from({length:20},(_,index)=>({slot:index+2,nickname:'fixture '+index,createdAt:date,pointsAmount:1}))],luckySlot:1,luckyWinner:null,nextBefore:null}
      let claims=0, detailFetches=0, historyFetches=0, historicalDetailFetches=0
      await context.route('**/api/redemption-codes/packets*',async route=>{
        const request=route.request()
        if(request.method()==='GET'){
          if(request.url().includes('receiptId=')) historicalDetailFetches++
          else historyFetches++
          await route.fulfill({json:request.url().includes('receiptId=')?details:{records:[receipt]}})
          return
        }
        const body=request.postDataJSON()
        if(body.action==='CLAIM'){claims++;await route.fulfill({json:{...receipt,state:'CONFIRMED',status:'GRANTED',packetId:packet.id,requestKey:body.requestKey,reward:{pointsAmount:74}}})}
        else if(body.action==='DETAILS'){detailFetches++;assert.equal(body.packetId,packet.id);await route.fulfill({json:details})}
        else await route.fulfill({json:packet})
      })
      await context.route('**/previous-page',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<main data-previous><a href="/">Open packet</a></main>'}))
      const page=await context.newPage()
      await page.goto('http://post-qa.test/previous-page')
      await page.getByRole('link',{name:'Open packet'}).click()
      await page.addScriptTag({content:'window.__name = fn => fn'})
      await page.addScriptTag({content:bundle.js})
      await page.getByLabel('红包口令').fill('合成口令')
      await page.getByRole('button',{name:'开',exact:true}).click()
      await page.getByText('红包已领取',{exact:true}).waitFor()
      await page.getByRole('button',{name:'查看详情',exact:true}).click()
      await page.getByText('合成领取人（我）').click()
      await page.getByRole('heading',{name:'领取详情'}).waitFor()
      const card = page.getByRole('dialog')
      const bounds = await card.boundingBox()
      assert.ok(bounds)
      await page.mouse.move(bounds.x + bounds.width / 2,bounds.y + bounds.height / 2)
      await page.mouse.wheel(0,90)
      await page.waitForFunction(()=>Boolean(document.querySelector('#packet-details')?.scrollTop))
      await page.mouse.down()
      await page.mouse.move(13,108,{steps:8})
      await page.mouse.up()
      assert.equal(await page.getByRole('heading',{name:'领取详情'}).isVisible(),true,'drag ending outside must not close detail')
      const underlyingBack = await page.getByRole('button',{name:'返回上一页'}).boundingBox()
      assert.ok(underlyingBack)
      await page.touchscreen.tap(underlyingBack.x+underlyingBack.width/2,underlyingBack.y+underlyingBack.height/2)
      await page.getByRole('heading',{name:'领取详情'}).waitFor({state:'hidden'})
      assert.equal(new URL(page.url()).pathname,'/')
      await page.getByText('红包已领取',{exact:true}).waitFor()
      assert.equal(claims,1)
      await page.getByRole('button',{name:'查看详情',exact:true}).click()
      await page.getByText('合成领取人（我）').waitFor()
      assert.equal(detailFetches,1)
      await page.keyboard.press('Escape')
      await page.getByRole('heading',{name:'领取详情'}).waitFor({state:'hidden'})
      await page.getByRole('button',{name:'领取记录',exact:true}).click()
      await page.getByRole('heading',{name:'领取记录'}).waitFor()
      await page.getByRole('button',{name:/合成红包/}).click()
      await page.getByText('合成领取人（我）').waitFor()
      await page.keyboard.down('Escape')
      await page.keyboard.down('Escape')
      await page.keyboard.up('Escape')
      await page.getByRole('heading',{name:'领取记录'}).waitFor()
      assert.equal(new URL(page.url()).pathname,'/')
      await page.touchscreen.tap(underlyingBack.x+underlyingBack.width/2,underlyingBack.y+underlyingBack.height/2)
      await page.getByRole('heading',{name:'领取记录'}).waitFor({state:'hidden'})
      await page.getByText('74 挂号费',{exact:true}).waitFor()
      assert.equal(new URL(page.url()).pathname,'/')
      assert.deepEqual([claims,detailFetches,historyFetches,historicalDetailFetches],[1,1,1,1])
      await page.getByRole('button',{name:'返回上一页'}).click()
      await page.waitForURL('**/previous-page')
      await page.locator('[data-previous]').waitFor()
      await context.route('**/material-redemptions/redeem',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:'<main data-redeem>Redeem</main>'}))
      const direct = await context.newPage()
      await direct.goto('http://post-qa.test/')
      await direct.addScriptTag({content:'window.__name = fn => fn'})
      await direct.addScriptTag({content:bundle.js})
      await direct.getByRole('button',{name:'返回上一页'}).click()
      await direct.waitForURL('**/material-redemptions/redeem')
      await direct.locator('[data-redeem]').waitFor()
      console.info(engine.name()+' packet detail dismissal and history back passed')
      await context.close()
    } finally { await browser.close() }
  }
})
