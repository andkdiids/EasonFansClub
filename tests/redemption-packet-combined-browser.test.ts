import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('combined UI rejects pending rewards, retries same key, and marks only assigned winners', { skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90_000 }, async () => {
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    createRoot(document.querySelector('#root')).render(<PacketClient />)
  `)
  const timestamp='2026-12-17T12:00:00Z'
  const packet={id:'synthetic-combined',rewardMode:'COMBINED_V1',name:'组合试验',theme:'WINE',status:'ACTIVE',startsAt:timestamp,endsAt:null,remaining:2,recipients:1,perUser:1,mine:[]}
  const reward={type:'COMBINED_V1',groupName:'限定奖励组',lucky:true,pointsAmount:27,bonuses:[{kind:'BADGE',id:'test-badge',name:'组合限定勋章',imageUrl:null,status:'GRANTED'}]}
  for (const engine of [chromium,webkit]) {
    const browser=await engine.launch()
    try {
      const context=await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'})
      await serveShell(context,bundle.css)
      const keys:string[]=[]
      await context.route('**/api/redemption-codes/packets*',async route=>{
        const body=route.request().postDataJSON()
        if(body.action==='LOOKUP') return route.fulfill({json:packet})
        if(body.action==='CLAIM') {
          assert.equal(body.protocol,'COMBINED_RECEIPT_V1')
          keys.push(body.requestKey)
          const ready=keys.length>1
          return route.fulfill({json:{id:'synthetic-receipt',status:ready?'GRANTED':'PENDING',createdAt:timestamp,pointsAmount:27,reward}})
        }
        assert.equal(body.action,'DETAILS')
        return route.fulfill({json:{...packet,showClaims:true,nextCursor:null,nextBefore:null,luckySlot:null,luckyWinner:null,records:[
          {slot:3,nickname:'低金额手气王甲',isLucky:true,pointsAmount:27,createdAt:timestamp,reward},
          {slot:2,nickname:'高金额用户',isLucky:false,pointsAmount:187,createdAt:timestamp},
          {slot:1,nickname:'低金额手气王乙',isLucky:true,pointsAmount:27,createdAt:timestamp,reward},
        ]}})
      })
      const page=await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:'window.__name = fn => fn'})
      await page.addScriptTag({content:bundle.js})
      await page.locator('#packet-password').fill('组合试验')
      await page.getByRole('button',{name:'开',exact:true}).click()
      await page.getByText('正在确认领取结果，请稍后再试。',{exact:true}).waitFor()
      assert.equal(await page.getByText('组合限定勋章',{exact:true}).count(),0)
      await page.getByRole('button',{name:'开',exact:true}).click()
      await page.getByText('组合限定勋章',{exact:true}).waitFor()
      assert.equal(keys.length,2)
      assert.equal(keys[0],keys[1])
      await page.getByRole('button',{name:'查看详情',exact:true}).click()
      const details=page.locator('#packet-details')
      await details.getByText('高金额用户').waitFor()
      assert.equal(await details.getByText('手气王',{exact:true}).count(),2)
      assert.equal(await details.getByText('高金额用户').locator('xpath=../..').getByText('手气王',{exact:true}).count(),0)
      await page.keyboard.press('Escape')
      await details.waitFor({state:'hidden'})
      assert.equal(keys.length,2)
      await context.close()
    } finally { await browser.close() }
  }
})
