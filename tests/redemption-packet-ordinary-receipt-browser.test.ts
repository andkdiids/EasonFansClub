import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('ordinary pilot holds an unconfirmed award and recovers the exact original receipt after reload', {
  skip:process.env.PACKET_MANAGEMENT_BROWSER_QA!=='1',timeout:90000,
},async()=>{
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    createRoot(document.querySelector('#root')).render(<PacketClient viewerScope="qa-viewer-scope" />)
  `)
  const protocol='ORDINARY_POINTS_RECEIPT_V1'
  const timestamp='2026-12-18T00:00:00Z'
  const id='38b948ec-9462-4171-9062-97c566882a07'
  const packet={id:'ordinary-qa-packet',ordinaryReceipt:true,pilotReader:protocol,name:'普通红包试验',theme:'WINE',status:'ACTIVE',
    startsAt:timestamp,endsAt:null,remaining:2,recipients:0,perUser:1,mine:[]}
  for (const engine of [chromium,webkit]) {
    const browser=await engine.launch()
    try {
      const context=await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'})
      await serveShell(context,bundle.css)
      let attempts=0, statusReads=0, requestKey=''
      await context.route('**/api/redemption-codes/packets',async route=>{
        const body=route.request().postDataJSON()
        assert.equal(body.protocol,protocol)
        assert.equal(body.viewerScope,'qa-viewer-scope')
        if(body.action==='LOOKUP') return route.fulfill({json:packet})
        assert.equal(body.packetId,packet.id)
        if(body.action==='CLAIM') {
          attempts++;requestKey=body.requestKey
          // Deliberately GRANTED-looking, but not an authoritative receipt.
          return route.fulfill({json:{id,status:'GRANTED',createdAt:timestamp,pointsAmount:27,reward:{type:'POINTS',pointsAmount:27}}})
        }
        assert.equal(body.action,'ORDINARY_STATUS')
        assert.equal(body.requestKey,requestKey)
        statusReads++
        return route.fulfill({json:{receipt:statusReads===1?null:{
          state:'CONFIRMED',status:'GRANTED',id,requestKey,packetId:packet.id,createdAt:timestamp,pointsAmount:17,
          reward:{type:'POINTS',pointsAmount:17},remaining:1,recipients:1,
        }}})
      })
      const page=await context.newPage()
      async function mount(){
        await page.goto('http://post-qa.test/')
        await page.addScriptTag({content:'window.__name = fn => fn'})
        await page.addScriptTag({content:bundle.js})
        await page.locator('#packet-password').fill('ordinary-test')
        await page.getByRole('button',{name:'开',exact:true}).click()
      }
      await mount()
      await page.getByText('正在确认领取结果，请稍后再试。',{exact:true}).waitFor()
      assert.equal(await page.getByText('27 挂号费',{exact:true}).count(),0)
      assert.equal(await page.getByText('红包已领取',{exact:true}).count(),0)
      await mount()
      await page.getByText('17 挂号费',{exact:true}).waitFor()
      assert.equal(statusReads,2)
      assert.equal(attempts,1)
      assert.equal(await page.getByText('27 挂号费',{exact:true}).count(),0)
      await context.close()
    } finally { await browser.close() }
  }
})
