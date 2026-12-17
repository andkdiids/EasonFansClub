import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('packet Web rejects a 27 placeholder and recovers the same request/verified 17 across reload', {
  skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90_000,
}, async () => {
  const bundle = await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketClient from './app/material-redemptions/redeem/packet/PacketReceiptPilotClient'
    createRoot(document.querySelector('#root')).render(<PacketClient viewerScope="test-viewer"/>)
  `)
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const scenario of ['placeholder', 'dropped', 'terminal-after-timeout'] as const) {
        const context = await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'})
        await serveShell(context,bundle.css)
        const date = '2026-12-17T00:10:00Z'
        const packet = {id:'synthetic-packet',name:'红包',theme:'WINE',status:'ACTIVE',startsAt:date,endsAt:null,remaining:9,recipients:0,perUser:1,mine:[]}
        let claims = 0, checks = 0
        let key: string | undefined
        await context.route('**/api/redemption-codes/packets*', async route => {
          const request=route.request()
          if (request.method() === 'GET') {
            const params = new URL(request.url()).searchParams
            assert.equal(params.get('packetId'),packet.id)
            assert.equal(params.get('requestKey'),key)
            checks++
            await route.fulfill({json:(scenario === 'terminal-after-timeout' ? checks <= 3 : checks === 1) ? {state:'UNKNOWN'} : {
              state:'CONFIRMED',status:'GRANTED',id:'synthetic-receipt',packetId:packet.id,requestKey:key,
              createdAt:date,pointsAmount:17,reward:{type:'POINTS',pointsAmount:17},
            }})
            return
          }
          const body=request.postDataJSON()
          if (body.action === 'LOOKUP') { assert.equal(body.receiptProtocol,1); await route.fulfill({json:packet}); return }
          claims++
          assert.equal(body.receiptProtocol,1)
          assert.equal(body.viewerScope,'test-viewer')
          if (key) assert.equal(body.requestKey,key,'ambiguous outcome must never mint a new key')
          key=body.requestKey
          if (scenario==='terminal-after-timeout' && claims===1) await route.fulfill({status:504})
          else if (scenario==='terminal-after-timeout') await route.fulfill({status:409,json:{message:'红包已结束'}})
          else if (scenario==='dropped') await route.abort('failed')
          else await route.fulfill({json:{id:'unconfirmed-fake',pointsAmount:27,createdAt:date}})
        })
        const page=await context.newPage()
        async function fillAndOpen() {
          await page.addScriptTag({content:'window.__name = fn => fn'})
          await page.addScriptTag({content:bundle.js})
          await page.getByLabel('红包口令').fill('合成口令')
          await page.getByRole('button',{name:'开',exact:true}).click()
        }
        await page.goto('http://post-qa.test/')
        await fillAndOpen()
        await page.getByRole('alert').waitFor()
        await page.getByRole('button',{name:'开',exact:true}).waitFor()
        assert.equal(await page.getByText('27 挂号费',{exact:true}).count(),0)
        assert.equal(await page.getByText('红包已领取',{exact:true}).count(),0)
        await page.reload()
        await fillAndOpen()
        if (scenario==='terminal-after-timeout') {
          await page.getByText('红包已结束',{exact:true}).waitFor()
          await page.getByRole('button',{name:'开',exact:true}).waitFor()
          assert.equal(await page.getByText('红包已领取',{exact:true}).count(),0)
          await page.reload()
          await fillAndOpen()
        }
        await page.getByText('17 挂号费',{exact:true}).waitFor()
        assert.equal(claims,scenario==='terminal-after-timeout' ? 2 : 1)
        assert.equal(checks,scenario==='terminal-after-timeout' ? 4 : 2)
        await context.close()
      }
    } finally { await browser.close() }
  }
})

test('a single-share loser device can reload and prove the other device receipt without another claim', {
  skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90_000,
}, async () => {
  const bundle = await buildFixtureBundle([
    "import {createRoot} from 'react-dom/client'",
    "import PacketClient from './app/material-redemptions/redeem/packet/PacketReceiptPilotClient'",
    'createRoot(document.querySelector("#root")).render(<PacketClient viewerScope="test-viewer"/>)',
  ].join(';'))
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const scenario of ['confirmed-single', 'missing-proof', 'multi-share'] as const) {
        const context = await browser.newContext({viewport:{width:390,height:800},reducedMotion:'reduce'})
        await serveShell(context,bundle.css)
        const date = '2026-12-17T00:10:00Z'
        const packetId = 'synthetic-packet'
        const winningId = 'synthetic-winning-receipt'
        const loserKey = 'f0000000-0000-4000-8000-000000000001'
        const storageKey = 'redemption:packet:v1:test-viewer:'+packetId
        let claims = 0, keyReads = 0, proofReads = 0
        await context.route('**/api/redemption-codes/packets*', async route => {
          const request=route.request()
          if (request.method() === 'POST') {
            const body=request.postDataJSON()
            if (body.action === 'LOOKUP') {
              assert.equal(body.receiptProtocol,1)
              await route.fulfill({json:{id:packetId,name:'红包',theme:'WINE',status:'SOLD_OUT',startsAt:date,endsAt:null,
                remaining:0,recipients:1,perUser:scenario==='multi-share'?2:1,mine:[{id:winningId,pointsAmount:27}]}})
            } else { claims++; await route.fulfill({status:500}) }
            return
          }
          const params = new URL(request.url()).searchParams
          assert.equal(params.get('viewerScope'),'test-viewer')
          if (params.get('requestKey')) {
            assert.equal(params.get('requestKey'),loserKey)
            keyReads++
            await route.fulfill({json:{state:'UNKNOWN'}})
            return
          }
          proofReads++
          assert.equal(params.get('proofId'),winningId)
          await route.fulfill({json:scenario==='missing-proof'?{state:'UNKNOWN'}:{
            state:'CONFIRMED',status:'GRANTED',id:winningId,packetId,createdAt:date,
            pointsAmount:17,reward:{type:'POINTS',pointsAmount:17},
          }})
        })
        const page=await context.newPage()
        await page.goto('http://post-qa.test/')
        await page.evaluate(([key,attempt])=>{localStorage.setItem(key,attempt);sessionStorage.setItem(key,attempt)},[storageKey,loserKey])
        await page.reload()
        await page.addScriptTag({content:'window.__name = fn => fn'})
        await page.addScriptTag({content:bundle.js})
        await page.getByLabel('红包口令').fill('合成口令')
        await page.getByRole('button',{name:'开',exact:true}).click()
        if(scenario==='confirmed-single') await page.getByText('17 挂号费',{exact:true}).waitFor()
        else await page.getByRole('alert').waitFor()
        assert.equal(await page.getByText('27 挂号费',{exact:true}).count(),0)
        assert.equal(claims,0)
        assert.equal(keyReads,1)
        assert.equal(proofReads,scenario==='multi-share'?0:1)
        assert.deepEqual(await page.evaluate(key=>[localStorage.getItem(key),sessionStorage.getItem(key)],storageKey),
          scenario==='confirmed-single'?[null,null]:[loserKey,loserKey])
        await context.close()
      }
    } finally { await browser.close() }
  }
})
