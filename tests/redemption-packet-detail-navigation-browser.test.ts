import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('packet detail refreshes ranking on reopen, keeps paging, and preserves dismissal and history navigation', { skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90_000 }, async () => {
  const bundle = await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    createRoot(document.querySelector('#root')).render(<PacketClient viewerId="qa-packet-viewer" />)
  `)
  for (const engine of [chromium, webkit]) {
    const browser=await engine.launch()
    try {
      const context=await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'})
      await serveShell(context,bundle.css)
      const date='2026-12-16T12:00:00Z'
      const receipt={id:'synthetic-receipt',pointsAmount:74,createdAt:date,packet:{name:'合成红包'}}
      const packet={id:'synthetic-packet',name:'合成红包',theme:'WINE',blessing:'测试祝福',status:'ACTIVE',startsAt:date,endsAt:null,remaining:9,recipients:0,perUser:1,mine:[]}
      const details={...packet,showClaims:true,records:[{slot:1,nickname:'合成领取人',createdAt:date,pointsAmount:74,isSelf:true}],luckySlot:1,luckyWinner:null,nextBefore:null}
      const self=details.records[0]
      const luckyFriend={slot:2,nickname:'Lucky friend',createdAt:date,pointsAmount:86,isFriend:true}
      const friend={slot:3,nickname:'Other friend',createdAt:date,pointsAmount:51,isFriend:true}
      const other={slot:4,nickname:'Other recipient',createdAt:date,pointsAmount:36}
      const active={...details,records:[self,friend,luckyFriend],luckySlot:null,nextCursor:'active-snapshot'}
      const ended={...details,status:'SOLD_OUT',records:[self,luckyFriend,friend],luckySlot:luckyFriend.slot,nextCursor:'closed-snapshot'}
      const pages: Array<string|null>=[]
      let closed=false
      let delayOne: Promise<void>|null=null
      let signalDelayed: (()=>void)|null=null
      let claims=0, detailFetches=0
      await context.route('**/api/redemption-codes/packets*',async route=>{
        const request=route.request()
        if(request.method()==='GET'){
          await route.fulfill({json:request.url().includes('receiptId=')?details:{records:[receipt]}})
          return
        }
        const body=request.postDataJSON()
        if(body.action==='CLAIM'){claims++;await route.fulfill({json:{...receipt,packetId:packet.id,status:'GRANTED',reward:{type:'POINTS',pointsAmount:receipt.pointsAmount}}})}
        else if(body.action==='DETAILS'){
          detailFetches++
          assert.equal(body.packetId,packet.id)
          assert.equal(body.order,'PERSONAL')
          pages.push(body.cursor)
          const response=body.cursor===null ? (closed?ended:active)
            : {...(body.cursor==='active-snapshot'?active:ended),records:[self,other],nextCursor:null}
          const pending=delayOne
          delayOne=null
          if(pending) { signalDelayed?.(); await pending }
          try { await route.fulfill({json:response}) } catch(error) { if(!pending) throw error }
        }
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
      await page.mouse.click(13,108)
      await page.getByRole('heading',{name:'领取详情'}).waitFor({state:'hidden'})
      await page.getByText('红包已领取',{exact:true}).waitFor()
      assert.equal(claims,1)
      closed=true
      await page.getByRole('button',{name:'查看详情',exact:true}).click()
      await page.getByText('合成领取人（我）').waitFor()
      await page.getByText('Lucky friend').waitFor()
      assert.equal(detailFetches,2)
      assert.deepEqual(pages,[null,null])
      const ranks=page.locator('#packet-details li')
      const rankText=await ranks.allTextContents()
      assert.match(rankText[1],/Lucky friend/)
      assert.match(rankText[2],/Other friend/)
      await page.getByRole('button',{name:'加载更多'}).click()
      await page.getByText('Other recipient').waitFor()
      assert.equal(await ranks.count(),4)
      assert.match((await ranks.allTextContents())[1],/Lucky friend/)
      assert.deepEqual(pages,[null,null,'closed-snapshot'])
      await page.locator('#packet-details button').first().click()
      closed=false
      let finishDelayed!: ()=>void
      delayOne=new Promise<void>(resolve=>{finishDelayed=resolve})
      const delayed=new Promise<void>(resolve=>{signalDelayed=resolve})
      await page.getByRole('button',{name:'查看详情',exact:true}).click()
      await delayed
      closed=true
      await page.getByRole('heading',{name:'领取详情'}).waitFor()
      await page.locator('#packet-details button').first().click()
      await page.getByRole('button',{name:'查看详情',exact:true}).click()
      await page.getByText('Lucky friend').waitFor()
      finishDelayed()
      assert.equal(await ranks.count(),3)
      assert.match((await ranks.allTextContents())[1],/Lucky friend/)
      assert.deepEqual(pages,[null,null,'closed-snapshot',null,null])
      await page.getByRole('button',{name:'领取记录',exact:true}).click()
      await page.getByRole('heading',{name:'领取记录'}).waitFor()
      await page.getByRole('button',{name:/合成红包/}).click()
      await page.getByText('合成领取人（我）').waitFor()
      await page.mouse.click(13,108)
      await page.getByRole('heading',{name:'领取记录'}).waitFor()
      assert.equal(claims,1)
      await page.getByRole('button',{name:'返回上一页'}).click()
      await page.waitForURL('**/previous-page')
      await page.locator('[data-previous]').waitFor()
      const direct = await context.newPage()
      await direct.goto('http://post-qa.test/')
      await direct.addScriptTag({content:'window.__name = fn => fn'})
      await direct.addScriptTag({content:bundle.js})
      await direct.getByRole('button',{name:'返回上一页'}).click()
      await direct.waitForURL('**/material-redemptions/redeem')
      console.info(engine.name()+' packet detail dismissal and history back passed')
      await context.close()
    } finally { await browser.close() }
  }
})
