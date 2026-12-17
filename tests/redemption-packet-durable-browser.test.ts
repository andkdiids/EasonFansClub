import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('fresh browser context resumes canonical durable key and advances only on explicit next', {
  skip:process.env.PACKET_MANAGEMENT_BROWSER_QA!=='1',timeout:90_000,
},async()=>{
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    createRoot(document.querySelector('#root')).render(<PacketClient viewerScope="test-viewer"/>)
  `)
  const date='2026-12-17T00:10:00Z'
  for (const engine of [chromium,webkit]) {
    const browser=await engine.launch()
    try {
      let canonical='', latest:Record<string,unknown>|null=null
      const attempts:string[]=[]
      let checks=0
      async function context() {
        const ctx=await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'})
        await serveShell(ctx,bundle.css)
        await ctx.route('**/api/redemption-codes/packets*',async route=>{
          const req=route.request()
          if(req.method()==='GET'){
            const params=new URL(req.url()).searchParams
            assert.equal(params.get('attemptPacketId'),'synthetic-packet')
            assert.equal(params.get('viewerScope'),'test-viewer')
            checks++
            await route.fulfill({json:latest??{packetId:'synthetic-packet',...(canonical?{state:'PENDING',requestKey:canonical}:{state:'NONE'})}})
            return
          }
          const body=req.postDataJSON()
          if (body.action==='LOOKUP'){
            await route.fulfill({json:{id:'synthetic-packet',name:'QA',theme:'WINE',status:'ACTIVE',startsAt:date,endsAt:null,
              remaining:5,recipients:0,perUser:2,mine:latest?[latest]:[],attemptProtocol:1}})
            return
          }
          assert.equal(body.receiptProtocol,2)
          attempts.push(body.requestKey)
          if(!canonical) {canonical=body.requestKey;await route.abort('failed');return}
          if(latest){
            assert.equal(body.previousReceiptId,latest.id)
            assert.notEqual(body.requestKey,canonical)
            canonical=body.requestKey
          }
          const amount=latest?19:17
          latest={state:'CONFIRMED',status:'GRANTED',packetId:'synthetic-packet',requestKey:canonical,
            id:latest?'synthetic-second':'synthetic-receipt',createdAt:date,pointsAmount:amount,reward:{type:'POINTS',pointsAmount:amount}}
          await route.fulfill({json:{...latest,intentKey:body.requestKey}})
        })
        const page=await ctx.newPage()
        await page.goto('http://post-qa.test/')
        await page.addScriptTag({content:'window.__name = fn => fn'})
        await page.addScriptTag({content:bundle.js})
        await page.getByLabel('红包口令').fill('合成口令')
        return {ctx,page}
      }
      const first=await context()
      await first.page.getByRole('button',{name:'开',exact:true}).click()
      await first.page.getByRole('alert').waitFor()
      await first.page.waitForFunction(()=>!!document.querySelector('button.open:enabled'))
      assert.equal(await first.page.getByText('红包已领取',{exact:true}).count(),0)
      assert.equal(attempts.length,1)
      await first.ctx.close()
      const fresh=await context()
      assert.equal(attempts.length,1,'entering with a fresh context must not start a claim')
      await fresh.page.getByRole('button',{name:'开',exact:true}).click()
      await fresh.page.getByText('17 挂号费',{exact:true}).waitFor()
      assert.equal(attempts.length,2)
      assert.notEqual(attempts[0],attempts[1])
      assert.equal(canonical,attempts[0])
      await fresh.page.getByRole('button',{name:'再开一个',exact:true}).click()
      assert.equal(attempts.length,2)
      await fresh.page.getByRole('button',{name:'开',exact:true}).click()
      await fresh.page.getByText('19 挂号费',{exact:true}).waitFor()
      assert.equal(attempts.length,3)
      assert.ok(checks>=4)
      await fresh.ctx.close()
    } finally {await browser.close()}
  }
})
