import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const BASE = 'http://material-qa.test'
const QA = process.env.REDEMPTION_CENTER_BROWSER_QA === '1'
const entry = [
  "import { createElement } from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import { RedemptionCodeClient } from './app/material-redemptions/redeem/RedemptionCodeClient'",
  "import { MaterialRedemptionOrdersClient } from './app/material-redemptions/me/MaterialRedemptionOrdersClient'",
  "import { MaterialRedemptionsClient } from './app/material-redemptions/MaterialRedemptionsClient'",
  "import PacketClient from './app/material-redemptions/redeem/packet/PacketClient'",
  "import { MobileNavigation } from './components/layout/MobileNavigation'",
  "import { filterEcenterFeaturesForUser, mergeEcenterFeatureSettings } from './lib/ecenter-features'",
  "const features=filterEcenterFeaturesForUser(mergeEcenterFeatureSettings(),false)",
  "const orders = location.pathname === '/material-redemptions/me'",
  "const root = document.getElementById('root')",
  "const view = new URL(location.href).searchParams.get('tab') === 'codes' ? 'codes' : 'materials'",
  "const component=location.pathname==='/community' ? createElement('div',{className:'app-shell'},createElement(MobileNavigation,{unreadCount:0,canAccessAdmin:false,ecenterFeatures:features})) : location.pathname==='/material-redemptions' ? createElement(MaterialRedemptionsClient) : location.pathname==='/material-redemptions/redeem/packet' ? createElement(PacketClient) : orders ? createElement(MaterialRedemptionOrdersClient,{view}) : createElement(RedemptionCodeClient)",
  "createRoot(root).render(component)",
].join('\n')

test('兑换页右侧口令红包与我的兑换，记录按分类加载并保留原物料凭证', { skip: !QA }, async () => {
  const [css, bundle] = await Promise.all([productionCss(), buildFixtureBundle(entry)])
  for (const [engine, width] of [[chromium, 320], [chromium, 1280], [webkit, 390]] as const) {
    const browser = await (engine === chromium ? chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch()) : webkit.launch())
    try {
      const context = await browser.newContext({ viewport: { width, height: 780 }, hasTouch: width < 768 })
      const reads: string[] = []
      let codeHistoryFailed = false
      await context.route(BASE + '/**', async route => {
        const { pathname, search } = new URL(route.request().url())
        if (pathname === '/api/material-redemptions') return route.fulfill({json:{materials:[]}})
        if (pathname === '/api/redemption-codes/me') {
          reads.push(pathname)
          if (!codeHistoryFailed) {
            codeHistoryFailed = true
            return route.fulfill({ status: 503, json: {} })
          }
          return route.fulfill({ json: { records: [{ id: 'own-1', campaignName: '我的勋章兑换', code: 'ECFC-****7X', reward: { type: 'POINTS', pointsAmount: 74 }, status: 'GRANTED', createdAt: '2026-12-16T00:00:00Z' }] } })
        }
        if (pathname === '/api/material-redemptions/me') {
          reads.push(pathname+search)
          return route.fulfill({ json: { orders: [{ id:'own-material', material:{title:'我的活动物料',coverImageUrl:null,redeemEndAt:'2027-01-01T00:00:00Z'},quantity:1,totalCost:10,status:'SUCCESS',statusLabel:'待核销',source:'MANUAL',sourceLabel:'手动兑换',createdAt:'2026-12-16T00:00:00Z' }] } })
        }
        if (!route.request().isNavigationRequest()) return route.fulfill({ status: 404, body: '' })
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+'\n'+bundle.css+'</style></head><body><div id="root"></div></body></html>' })
      })
      await context.addInitScript({ content: "window.addEventListener('DOMContentLoaded',()=>{"+bundle.js+"});" })
      const page = await context.newPage()
      if (width < 768) {
        await page.goto(BASE+'/community')
        await page.getByRole('button',{name:'E院中心',exact:true}).click()
        const direct=page.getByRole('navigation',{name:'E院中心功能'}).getByRole('button',{name:'口令红包',exact:true})
        await direct.waitFor()
        assert.equal(await direct.count(),1)
        await direct.click()
        await page.waitForURL(BASE+'/material-redemptions/redeem/packet')
        await page.getByPlaceholder('输入口令').waitFor()
      }
      await page.goto(BASE+'/material-redemptions')
      await page.getByRole('navigation',{name:'物料兑换快捷入口'}).getByRole('link',{name:'兑换码兑换'}).waitFor()
      assert.equal(await page.getByRole('heading',{name:'还有什么可以送给你',exact:true}).count(),0)
      assert.equal(await page.getByRole('heading',{name:'物料兑换',exact:true}).evaluate(el=>getComputedStyle(el).position),'absolute')
      await page.goto(BASE+'/material-redemptions/redeem')
      await page.getByLabel('兑换码',{exact:true}).waitFor()
      assert.equal(await page.getByRole('heading',{name:'兑换码兑换',exact:true}).count(),0)
      assert.equal(await page.getByRole('heading',{name:'兑换码',exact:true}).evaluate(el=>getComputedStyle(el).position),'absolute')
      const packet = page.getByRole('link', { name: '口令红包', exact: true })
      const my = page.getByRole('link', { name: '我的兑换', exact: true })
      assert.equal(await packet.getAttribute('href'), '/material-redemptions/redeem/packet')
      assert.equal(await page.getByText('新年口令红包', { exact: true }).count(), 0)
      const a = (await packet.boundingBox())!, b = (await my.boundingBox())!
      assert.ok(a.x >= b.x + b.width - 1 && Math.abs(a.y-b.y)<1)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      assert.deepEqual(reads, [])
      const out = process.env.REDEMPTION_CENTER_QA_OUTPUT
      if (out && width===320) {
        await mkdir(out,{recursive:true})
        await page.screenshot({ path:join(out,'redemption-center-mobile.png') })
      }
      const code = page.getByLabel('兑换码', { exact: true })
      await code.fill('ecfc-abcd5234')
      await page.getByRole('button', { name:'兑换', exact:true }).click()
      const dialog = page.getByRole('dialog', { name: '确认兑换' })
      await dialog.waitFor()
      assert.match(await dialog.innerText(), /ECFC-ABCD5234/)
      await dialog.getByRole('button', { name: '取消' }).click()
      await my.click()
      await page.waitForURL('**/material-redemptions/me?tab=codes')
      await page.getByRole('alert').waitFor()
      await page.getByRole('button', { name:'重试', exact:true }).click()
      await page.getByText('ECFC-****7X',{exact:true}).waitFor()
      assert.match(await page.getByRole('region',{name:'兑换码记录'}).innerText(), /我的勋章兑换[\s\S]*已发放/)
      assert.deepEqual(reads, ['/api/redemption-codes/me','/api/redemption-codes/me'])
      assert.equal(await page.getByRole('link',{name:'兑换码记录',exact:true}).getAttribute('aria-current'),'page')
      if (out && width===320) await page.screenshot({ path:join(out,'redemption-code-history-mobile.png') })
      await page.getByRole('link',{name:'物料兑换',exact:true}).click()
      await page.getByRole('heading',{name:'我的活动物料'}).waitFor()
      const receipt = page.getByRole('link').filter({ hasText:'看核销凭证' })
      assert.equal(await receipt.getAttribute('href'),'/material-redemptions/orders/own-material')
      await Promise.all([
        page.waitForResponse(resp=>resp.url().endsWith('/api/material-redemptions/me?status=SUCCESS')),
        page.getByRole('button',{name:'待核销',exact:true}).click(),
      ])
      assert.deepEqual(reads.slice(-2), ['/api/material-redemptions/me','/api/material-redemptions/me?status=SUCCESS'])
      await page.goto(BASE+'/material-redemptions/redeem#history')
      await page.waitForURL('**/material-redemptions/me?tab=codes#history')
      await page.getByText('ECFC-****7X',{exact:true}).waitFor()
    } finally {
      await browser.close()
    }
  }
})
