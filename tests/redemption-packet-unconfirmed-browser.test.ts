
import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('unproven owner claim never shows success and recheck is read-only', {
  skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90000,
}, async () => {
  const bundle = await buildFixtureBundle("import {createRoot} from 'react-dom/client'; import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'; createRoot(document.querySelector('#root')).render(<PacketClient viewerId='qa-packet-viewer' />)")
  const now = '2026-12-19T16:40:00Z'
  const id = 'synthetic-owner-receipt'
  const combinedReward = { type: 'COMBINED_V1', groupName: 'synthetic', lucky: false, pointsAmount: 17, bonuses: [] }

  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const combined of [false, true]) {
        const context = await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'})
        try {
          await serveShell(context, bundle.css)
          const packet = {id:'synthetic-packet',name:'pending-packet',status:'ACTIVE',remaining:1,recipients:1,perUser:2,
            ...(combined ? {rewardMode:'COMBINED_V1'} : {}), theme:'WINE',startsAt:now,endsAt:null}
          const calls: string[] = []
          let lookupCount = 0
          await context.route('**/api/redemption-codes/packets', async route => {
            const body = route.request().postDataJSON()
            calls.push(body.action)
            assert.equal(body.action, 'LOOKUP', 'rechecking must not submit another claim')
            lookupCount++
            if (lookupCount === 1) return route.fulfill({json:{...packet,mine:[{id,status:'CONFIRMING',createdAt:now,pointsAmount:0,rewardSnapshot:null}]}})
            if (lookupCount === 2) return route.fulfill({json:{...packet,id:'different-packet',mine:[{id,status:'GRANTED',createdAt:now,pointsAmount:127,rewardSnapshot:{type:'POINTS',pointsAmount:127}}]}})
            await new Promise(ok => setTimeout(ok, 120))
            return route.fulfill({json:{...packet,mine:[{id,status:'GRANTED',createdAt:now,pointsAmount:17,
              rewardSnapshot:combined ? combinedReward : { type:'POINTS', pointsAmount:17 }}]}})
          })
          const page = await context.newPage()
          await page.goto('http://post-qa.test/')
          await page.addScriptTag({content:'window.__name = fn => fn'})
          await page.addScriptTag({content:bundle.js})
          await page.locator('#packet-password').fill('synthetic-password')
          await page.getByRole('button',{name:'开',exact:true}).click()
          const confirm = page.getByRole('button',{name:'重新确认到账',exact:true})
          await confirm.waitFor()
          await page.getByRole('status').getByText('正在确认领取结果，请稍后再试。',{exact:true}).waitFor()
          assert.equal(await page.getByText(/^(已领取|红包已领取|17 挂号费)$/).count(),0)
          assert.equal(await page.getByRole('button',{name:'开',exact:true}).count(),0)
          await confirm.click()
          await page.getByRole('alert').getByText('正在确认领取结果，请稍后再试。',{exact:true}).waitFor()
          assert.equal(await page.getByText('127 挂号费',{exact:true}).count(),0)
          await confirm.evaluate((el: HTMLButtonElement) => { el.click(); el.click() })
          await page.getByText('17 挂号费',{exact:true}).waitFor()
          assert.deepEqual(calls, ['LOOKUP','LOOKUP','LOOKUP'])
          await page.getByText('红包已领取',{exact:true}).waitFor()
        } finally { await context.close() }
      }
    } finally { await browser.close() }
  }
})
