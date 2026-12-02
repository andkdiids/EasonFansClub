import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, type Browser } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

/**
 * V1.2 browser acceptance: the real RedemptionCodeAdminManager must keep an
 * independent CREATE state after clicking 新建活动, must cancel without mutation,
 * and must expose a delete/archive confirmation with full stats.
 *
 * Gated by REDEMPTION_V12_BROWSER_QA=1 (real Chromium) consistent with the
 * project's other browser acceptance tests.
 */
const QA = process.env.REDEMPTION_V12_BROWSER_QA === '1'

const CAMPAIGNS = [
  {
    id: 'camp-1',
    name: '12.5梁汉文门口大合照！',
    description: '生产截图同款活动（QA fixture，非真实数据）',
    status: 'ACTIVE',
    startsAt: new Date(Date.now() - 86_400_000).toISOString(),
    endsAt: new Date(Date.now() + 86_400_000).toISOString(),
    rewardType: 'BADGE_AND_POINTS',
    badgeId: 'badge-1',
    badgeName: 'QA 勋章',
    badgeIconUrl: null,
    pointsAmount: 10,
    createdAt: new Date().toISOString(),
    stats: { total: 211, unused: 33, redeemed: 178, records: 178, failed: 0 },
  },
  {
    id: 'camp-2',
    name: 'QA 第二个活动',
    description: null,
    status: 'DRAFT',
    startsAt: new Date(Date.now() - 3_600_000).toISOString(),
    endsAt: new Date(Date.now() + 3_600_000).toISOString(),
    rewardType: 'POINTS',
    badgeId: null,
    badgeName: null,
    badgeIconUrl: null,
    pointsAmount: 5,
    createdAt: new Date().toISOString(),
    stats: { total: 0, unused: 0, redeemed: 0, records: 0, failed: 0 },
  },
]

const ENTRY = `
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { RedemptionCodeAdminManager } from './app/admin/redemption-codes/RedemptionCodeAdminManager'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
let calls = []
window.__calls = calls
window.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href)
  const path = url.pathname
  const method = init.method || 'GET'
  calls.push({ path, method, body: init.body })
  if (path === '/api/admin/redemption-codes/badges') return json({ badges: [{ id: 'badge-1', name: 'QA 勋章', iconUrl: null }] })
  if (path === '/api/admin/redemption-codes' && method === 'GET') return json({ campaigns: window.__campaigns })
  if (path === '/api/admin/redemption-codes' && method === 'POST') {
    const body = JSON.parse(init.body)
    const created = { id: 'camp-new', ...body, badgeName: 'QA 勋章', badgeIconUrl: null, createdAt: new Date().toISOString(), stats: { total: 0, unused: 0, redeemed: 0, records: 0 } }
    window.__campaigns = [created, ...window.__campaigns]
    return json({ campaign: created }, 201)
  }
  if (/^\\/api\\/admin\\/redemption-codes\\/[^/]+$/.test(path) && method === 'GET') {
    const id = path.split('/').pop()
    const found = window.__campaigns.find((c) => c.id === id)
    return found ? json({ campaign: found }) : json({ message: 'not found' }, 404)
  }
  if (/^\\/api\\/admin\\/redemption-codes\\/[^/]+$/.test(path) && method === 'DELETE') {
    return json({ result: { outcome: 'archived', codes: 211, records: 178 } })
  }
  if (path.includes('/codes')) return json({ total: 0, page: 1, totalPages: 1, codes: [] })
  if (path.includes('/records')) return json({ total: 0, page: 1, totalPages: 1, records: [] })
  return json({})
}
window.__campaigns = window.__fixtureCampaigns
createRoot(document.getElementById('root')).render(createElement(RedemptionCodeAdminManager))
`

test('V1.2 浏览器：桌面与移动端的新建/取消/删除归档交互', { skip: !QA }, async () => {
  const bundle = await buildFixtureBundle(ENTRY)
  const css = await productionCss()
  const browser: Browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())

  try {
    for (const viewport of [{ width: 390, height: 844, label: 'mobile' }, { width: 1440, height: 900, label: 'desktop' }]) {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } })
      await serveShell(context, css)
      const page = await context.newPage()
      await page.goto('http://post-qa.test/', { waitUntil: 'domcontentloaded' })
      await page.evaluate(({ fixtures, js }) => {
        (window as unknown as { __fixtureCampaigns: unknown }).__fixtureCampaigns = fixtures
        ;(0, eval)(js)
      }, { fixtures: CAMPAIGNS, js: bundle.js })
      await page.waitForSelector('text=活动列表')

      // 初始选中已有活动
      await page.waitForSelector('text=编辑：12.5梁汉文门口大合照！')

      // P0 根因：点击新建后必须显示「新建活动」，不得回退到编辑表单
      await page.getByRole('button', { name: '新建活动' }).click()
      await page.waitForSelector('text=新建活动', { timeout: 5000 })
      assert.equal(await page.locator('text=编辑：12.5梁汉文门口大合照！').count(), 0, `${viewport.label}: 新建态不应显示旧活动编辑标题`)
      const nameInput = page.locator('input[maxlength="120"]').first()
      assert.equal(await nameInput.inputValue(), '', `${viewport.label}: 新建态表单必须为空`)

      // 取消不提交
      const beforeCalls = await page.evaluate(() => (window as unknown as { __calls: unknown[] }).__calls.length)
      await page.getByRole('button', { name: '取消' }).click()
      const afterCalls = await page.evaluate(() => (window as unknown as { __calls: { method: string }[] }).__calls)
      assert.equal(afterCalls.length, beforeCalls, `${viewport.label}: 取消不得向服务器提交`)
      assert.equal(afterCalls.some((call) => call.method === 'POST'), false)

      // 重新进入新建并创建
      await page.getByRole('button', { name: '新建活动' }).click()
      await page.locator('input[maxlength="120"]').first().fill('QA 新建活动')
      await page.getByRole('button', { name: '创建活动' }).click()
      await page.waitForSelector('text=活动已创建', { timeout: 5000 })
      await page.waitForSelector('text=编辑：QA 新建活动', { timeout: 5000 })
      const postCalls = await page.evaluate(() => (window as unknown as { __calls: { path: string; method: string }[] }).__calls)
      const createCalls = postCalls.filter((call) => call.path === '/api/admin/redemption-codes' && call.method === 'POST')
      assert.equal(createCalls.length, 1, `${viewport.label}: 创建只能提交一次`)

      // 删除入口 + 二次确认
      await page.getByRole('button', { name: '删除', exact: true }).click()
      await page.waitForSelector('[role="dialog"][aria-label="删除活动确认"]')
      const dialog = page.locator('[role="dialog"][aria-label="删除活动确认"]')
      assert.match(await dialog.innerText(), /已生成兑换码/)
      assert.match(await dialog.innerText(), /已兑换/)
      assert.match(await dialog.innerText(), /已发放奖品/)
      await dialog.getByRole('button', { name: '取消' }).click()
      assert.equal(await dialog.count(), 0, `${viewport.label}: 取消后确认框应关闭`)

      await context.close()
    }
  } finally {
    await browser.close()
  }
})
