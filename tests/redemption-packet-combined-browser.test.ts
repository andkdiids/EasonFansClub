import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('combined UI rejects another packet receipt, retries same key, and marks only assigned winners', { skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90_000 }, async () => {
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    createRoot(document.querySelector('#root')).render(<PacketClient viewerId="qa-packet-viewer" />)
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
      let soldOutLookup=false
      await context.route('**/api/redemption-codes/packets*',async route=>{
        const body=route.request().postDataJSON()
        if(body.action==='LOOKUP') return route.fulfill({json:soldOutLookup ? {
          ...packet,status:'SOLD_OUT',remaining:0,mine:[{id:'synthetic-receipt',status:'GRANTED',createdAt:timestamp,pointsAmount:27,rewardSnapshot:reward}],
        } : packet})
        if(body.action==='CLAIM') {
          assert.equal(body.protocol,'COMBINED_RECEIPT_V1')
          keys.push(body.requestKey)
          const ready=keys.length>1
          return route.fulfill({json:{id:'synthetic-receipt',packetId:ready?packet.id:'different-packet',status:'GRANTED',createdAt:timestamp,pointsAmount:27,reward}})
        }
        if(body.action==='COMBINED_STATUS') return route.fulfill({json:{receipt:null}})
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
      soldOutLookup=true
      await page.reload()
      await page.addScriptTag({content:'window.__name = fn => fn'})
      await page.addScriptTag({content:bundle.js})
      await page.locator('#packet-password').fill('sample packet password')
      await page.getByRole('button',{name:'开',exact:true}).click()
      await page.getByText('组合限定勋章',{exact:true}).waitFor()
      assert.equal(keys.length,2,'a sold-out owned lookup displays the proven receipt, never another claim')
      await context.close()
    } finally { await browser.close() }
  }
})


test('admin builds two reward groups, blocks a wrong count and saves only a valid draft', { skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout:90_000 }, async () => {
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketAdmin from './app/admin/redemption-codes/PacketAdmin'
    createRoot(document.querySelector('#root')).render(<PacketAdmin combinedEnabled badges={[{id:'fixture-badge',name:'限量勋章'}]} frames={[]} />)
  `)
  for (const engine of [chromium,webkit]) {
    const browser=await engine.launch()
    try {
      const context=await browser.newContext({viewport:{width:390,height:800}})
      await serveShell(context,bundle.css)
      const submissions: Array<{publish:boolean;totalSlots:number;reward:{budget:number;random:unknown;groups:Array<{count:number;lucky:boolean;points:string;bonuses:unknown[]}>}}>=[]
      await context.route('**/api/admin/redemption-codes/packets*',async route=>{
        const request=route.request()
        if (request.method()==='GET') return route.fulfill({json:{packets:[]}})
        submissions.push(request.postDataJSON())
        return route.fulfill({status:201,json:{packet:{id:'synthetic-draft'}}})
      })
      const page=await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:'window.__name = fn => fn'})
      await page.addScriptTag({content:bundle.js})
      const name=page.locator('input[name=name]')
      if(!await name.isVisible()) await page.getByRole('button',{name:/新建红包/}).click()
      await name.fill('组合配置试验')
      await page.locator('input[name=password]').fill('synthetic-password')
      await page.locator('input[name=total]').fill('888')
      await page.locator('select[name=rewardType]').selectOption('COMBINED_V1')
      const section=page.getByRole('region',{name:'组合奖励配置'})
      await section.getByLabel(/挂号费总预/).fill('77777')
      const ordinary=section.locator('fieldset').first()
      await ordinary.locator('input[type=number]').fill('886')
      await section.getByLabel(/随机最低额/).fill('27')
      await section.getByLabel(/随机最高额/).fill('187')
      await section.getByRole('button',{name:/添加奖励组/}).click()
      const special=section.locator('fieldset').nth(1)
      await special.locator('input:not([type])').fill('限定奖励组')
      await special.getByRole('checkbox').check()
      await special.getByRole('button',{name:/添加附加奖励/}).click()
      await special.getByLabel('指定勋章').selectOption('fixture-badge')
      const save=page.getByRole('button',{name:'保存红包',exact:true})
      await save.click()
      assert.equal(submissions.length,0)
      await ordinary.locator('input[type=number]').fill('887')
      await save.click()
      await page.getByText('红包已保存',{exact:true}).waitFor()
      assert.equal(submissions.length,1)
      const result=submissions[0]
      assert.equal(result.publish,false)
      assert.equal(result.totalSlots,888)
      assert.equal(result.reward.budget,77777)
      assert.deepEqual(result.reward.random,{min:27,max:187,mode:'VARIED'})
      assert.deepEqual(result.reward.groups.map(row=>[row.count,row.lucky,row.points]),[[887,false,'RANDOM'],[1,true,'RANDOM']])
      assert.deepEqual(result.reward.groups[1].bonuses,[{type:'BADGE',badgeId:'fixture-badge',ifOwned:'SKIP_ALREADY_OWNED'}])
      await context.close()
    } finally { await browser.close() }
  }
})


test('a dropped response checks the committed receipt once without another claim', {skip:process.env.PACKET_MANAGEMENT_BROWSER_QA!=='1',timeout:90_000},async()=>{
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'
    createRoot(document.querySelector('#root')).render(<PacketClient viewerId="qa-packet-viewer" />)
  `)
  const ts='2026-12-17T12:00:00Z'
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      const context=await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'})
      await serveShell(context,bundle.css)
      let key='', claims=0, checks=0
      await context.route('**/api/redemption-codes/packets',async route=>{
        const body=route.request().postDataJSON()
        if(body.action==='LOOKUP') return route.fulfill({json:{id:'isolated-packet',name:'组合红包',rewardMode:'COMBINED_V1',theme:'WINE',status:'ACTIVE',startsAt:ts,endsAt:null,remaining:1,recipients:0,perUser:1,mine:[]}})
        if(body.action==='CLAIM'){ claims++; key=body.requestKey; return route.abort('failed') }
        assert.equal(body.action,'COMBINED_STATUS');checks++
        assert.equal(body.requestKey,key)
        return route.fulfill({json:{receipt:{id:'verified-receipt',packetId:'isolated-packet',createdAt:ts,status:'GRANTED',pointsAmount:27,remaining:0,recipients:1,packetStatus:'SOLD_OUT',
          reward:{type:'COMBINED_V1',groupName:'确认后揭晓',lucky:false,pointsAmount:27,bonuses:[]}}}})
      })
      const page=await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:'window.__name = fn => fn'})
      await page.addScriptTag({content:bundle.js})
      await page.locator('#packet-password').fill('合成口令')
      await page.getByRole('button',{name:'开',exact:true}).click()
      await page.getByText('27 挂号费',{exact:true}).waitFor()
      assert.equal(claims,1)
      assert.equal(checks,1)
      assert.equal(await page.evaluate(()=>sessionStorage.getItem('redemption:packet:v2:qa-packet-viewer:isolated-packet')),null)
      await context.close()
    }finally{await browser.close()}
  }
})
