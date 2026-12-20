import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { resolve } from 'node:path'
import { buildFixtureBundle } from './fixtures/post-detail-harness'
import { parseAngelGiftProbability } from '@/lib/angel-gift-probability'

const here = createRequire(join(process.cwd(), 'package.json'))
const fixture = {
  id: 'fixture', title: '概率验收主题', status: 'ACTIVE', displayStatus: 'ACTIVE', drawCost: 7, prizeCount: 3,
  updatedAt: '2026-12-21T01:00:00.000Z', dailyDrawLimit: null, totalDrawLimit: null, duplicateRecycleRequired: null, duplicateRecycleReward: null,
  pityThreshold: null, seriesBadgeCount: 0, seriesNormalCount: 0, seriesHiddenCount: 0,
  drawCount: 0, participantCount: 0, drawCostTotal: 0,
  stats: { drawCount: 0, participantCount: 0, pointsRewardTotal: 0, netCost: 0 },
  prizes: [74, 27, 7].map((rewardAmount, index) => ({
    id: String(index), type: index === 0 ? 'BADGE' : 'POINTS', name: null, enabled: true,
    badge: index === 0 ? { id: 'badge-fixture', name: '无人之境', iconUrl: null, rarity: 'RARE', isEnabled: true, isActive: true } : null,
    badgeId: index === 0 ? 'badge-fixture' : null, isHidden: index === 0, weight: [20, 30, 50][index],
    calculatedProbability: [20, 30, 50][index], rewardAmount, sortOrder: index, quantity: 1, actualRate: 0,
  })),
}

test('admin prize pool: mobile widths, decimal totals and one atomic-save request', {
  skip: process.env.ANGEL_GIFT_ADMIN_BROWSER_QA !== '1', timeout: 120_000,
}, async () => {
  const manager=resolve('app/admin/angel-gift/AngelGiftAdminManager.tsx')
  const source=(await readFile(manager,'utf8')).replace("from 'next/image'","from '@/tests/fixtures/memoir-browser-image'")
  const entry="import React from 'react'; import {createRoot} from 'react-dom/client'; import {AngelGiftAdminManager} from './app/admin/angel-gift/AngelGiftAdminManager'; createRoot(document.getElementById('root')).render(<AngelGiftAdminManager initialCampaigns={" + JSON.stringify([fixture]) + "}/>);"
  const bundle=await buildFixtureBundle(entry,new Map([[manager,source]]))
  const postcss = here('postcss')
  const tailwind = here('tailwindcss')
  const css = (await postcss([tailwind({ ...here('./tailwind.config.ts').default, content: ['./app/admin/angel-gift/AngelGiftAdminManager.tsx'] })])
    .process(await readFile('app/globals.css', 'utf8'), { from: 'app/globals.css' })).css
  const out = process.env.ANGEL_GIFT_ADMIN_QA_OUTPUT
  if (out) await mkdir(out, { recursive: true })

  for (const [engine, widths] of [[chromium, [320, 390, 1280]], [webkit, [320, 390]]] as const) {
    const browser = await engine.launch()
    try {
      for (const width of widths) {
        const page = await browser.newPage({ viewport: { width, height: 820 }, isMobile: width < 500, colorScheme: engine===webkit?'dark':'light' })
        const requests: string[][] = []
        const visualWrites: unknown[] = []
        let realDrawRequests = 0
        await page.route('http://localhost:56328/**', async (route) => {
          const url = new URL(route.request().url())
          if (url.pathname === '/admin/angel-gift') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: (engine===webkit?'<html class="dark" data-theme="dark">':'<html data-theme="light">') + '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><main class="page"><div id="root"></div></main><script defer src="/fixture.js"></script>' })
          if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: bundle.js })
          if (url.pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: css + bundle.css })
          if (url.pathname.endsWith('/cd-visual')) {
            const body = route.request().postDataJSON()
            visualWrites.push(body)
            return route.fulfill({ json: { ok: true, data: { config: body.config, revision: '2026-12-21T01:01:00.000Z' } } })
          }
          if (url.pathname === '/api/angel-gift') { realDrawRequests++; return route.abort() }
          if (url.pathname.endsWith('/fixture')) return route.fulfill({ json: { ok: true, campaign: fixture } })
          if (url.pathname.endsWith('/badges')) return route.fulfill({ json: { ok: true, badges: [] } })
          if (url.pathname.endsWith('/prizes') && route.request().method() === 'PATCH') {
            const rows = route.request().postDataJSON().rows as Array<{ id: string; probability: string }>
            const values = rows.map((row) => row.probability)
            requests.push(values)
            if (requests.length === 1) return route.fulfill({ status: 409, json: { ok: false, message: '模拟冲突：草稿应保留' } })
            return route.fulfill({ json: { ok: true, prizes: rows.map((row) => ({ id: row.id, weight: parseAngelGiftProbability(row.probability), enabled: row.probability !== '0' })) } })
          }
          return route.abort()
        })
        await page.goto('http://localhost:56328/admin/angel-gift')
        await page.getByRole('button', { name: /概率验收主题/ }).click()
        const fields = page.locator('[aria-label="奖品列表"] input')
        await fields.first().waitFor()
        assert.equal(await fields.count(), 3)
        assert.equal(await page.locator('[aria-label="奖品列表"] article strong').filter({ hasText: /^无人之境 · 隐藏款$/ }).count(), 1)
        const bounds = await fields.evaluateAll((els) => els.map((el) => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right })))
        assert.ok(bounds.every((b) => b.left >= 0 && b.right <= width), JSON.stringify({ width, bounds }))
        const list = page.locator('[aria-label="奖品列表"]')
        assert.equal(await list.evaluate(el => el.scrollWidth), await list.evaluate(el => el.clientWidth))
        const row=list.locator('article').first()
        const edit=row.getByRole('button',{name:/编辑资料/})
        const [inputBox,iconBox]=await Promise.all([fields.first().boundingBox(),edit.boundingBox()])
        assert.ok(inputBox && iconBox && iconBox.x>=inputBox.x+inputBox.width && Math.abs(inputBox.y+inputBox.height/2-iconBox.y-iconBox.height/2)<3)
        assert.ok(iconBox.width>=40 && iconBox.height>=40)
        assert.equal((await edit.textContent())?.trim(),'')
        await edit.click()
        const editor=page.locator('form').filter({has:page.getByRole('heading',{name:'编辑勋章奖品'})})
        await editor.waitFor()
        await editor.getByRole('button',{name:'关闭',exact:true}).click()
        assert.equal(await page.getByRole('navigation',{name:'管理区导航'}).getByRole('link').count(),3)
        if(engine===webkit)assert.equal(await fields.first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(36, 43, 55)')
        if(out)await list.screenshot({path:join(out,'layout-'+engine.name()+'-'+width+'.png')})
        const save = page.getByRole('button', { name: '统一保存概率' })
        assert.ok(await save.isDisabled())
        await fields.nth(0).fill('12.5')
        assert.ok(await save.isDisabled())
        await fields.nth(1).fill('37.125')
        await fields.nth(2).fill('50.375')
        assert.ok(await save.isEnabled())
        await save.click()
        await page.getByText('模拟冲突：草稿应保留').waitFor()
        assert.equal(await fields.nth(0).inputValue(), '12.5')
        await save.click()
        await page.getByText('全池概率已保存').waitFor()
        assert.deepEqual(requests, [['12.5', '37.125', '50.375'], ['12.5', '37.125', '50.375']])
        assert.ok(await save.isDisabled())
        if (out) await list.screenshot({ path: join(out, engine.name() + '-' + width + '.png') })
        if (width === 390) {
          await page.getByText('CD 收藏架视觉配置', { exact: true }).click()
          const stage = page.getByRole('region', { name: '天使的礼物 CD 收藏架' })
          await stage.waitFor()
          assert.equal(await stage.getByRole('button', { name: /无人之境/ }).count(), 0)
          await page.getByLabel('收藏架材质').selectOption('cherry')
          await page.getByLabel('本期奖品').selectOption('1')
          await page.getByLabel('动画稀有度').selectOption('gold')
          await page.getByRole('button', { name: '传说单抽' }).click()
          await page.getByRole('button', { name: '跳过揭晓' }).click()
          await page.getByRole('region', { name: '模拟揭晓结果' }).waitFor()
          await page.getByRole('button', { name: '保存本期视觉配置' }).click()
          await page.getByText('本期视觉已保存。奖池概率与发放规则未改动。').waitFor()
          const [write] = visualWrites as { config: { theme: { material: string }; sleeves: Record<string,{ rarity: string }> }; revision: string }[]
          assert.equal(write.config.theme.material, 'cherry')
          assert.equal(write.config.sleeves['1'].rarity, 'gold')
          assert.deepEqual(Object.keys(write).sort(), ['config','revision'])
          assert.equal(realDrawRequests, 0)
        }
        await page.close()
      }
    } finally { await browser.close() }
  }
})
