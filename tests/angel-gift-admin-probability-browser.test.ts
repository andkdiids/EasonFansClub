import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { parseAngelGiftProbability } from '@/lib/angel-gift-probability'

const here = createRequire(join(process.cwd(), 'package.json'))
const fixture = {
  id: 'fixture', title: '概率验收主题', status: 'ACTIVE', displayStatus: 'ACTIVE', drawCost: 7, prizeCount: 3,
  dailyDrawLimit: null, totalDrawLimit: null, duplicateRecycleRequired: null, duplicateRecycleReward: null,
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
  const esbuild = createRequire(here.resolve('tsx/package.json'))('esbuild')
  const bundle = await esbuild.build({
    stdin: { contents: "import React from 'react'; import {createRoot} from 'react-dom/client'; import {AngelGiftAdminManager} from './app/admin/angel-gift/AngelGiftAdminManager'; createRoot(document.getElementById('root')).render(<AngelGiftAdminManager initialCampaigns={" + JSON.stringify([fixture]) + "}/>);", resolveDir: process.cwd(), loader: 'tsx' },
    write: false, bundle: true, platform: 'browser', jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' },
    alias: { '@': process.cwd(), 'next/image': './tests/fixtures/memoir-browser-image.tsx' },
    banner: { js: 'var process = { env: {} };' },
  })
  const postcss = here('postcss')
  const tailwind = here('tailwindcss')
  const css = (await postcss([tailwind({ ...here('./tailwind.config.ts').default, content: ['./app/admin/angel-gift/AngelGiftAdminManager.tsx'] })])
    .process(await readFile('app/globals.css', 'utf8'), { from: 'app/globals.css' })).css
  const out = process.env.ANGEL_GIFT_ADMIN_QA_OUTPUT
  if (out) await mkdir(out, { recursive: true })

  for (const [engine, widths] of [[chromium, [320, 390, 1280]], [webkit, [390]]] as const) {
    const browser = await engine.launch()
    try {
      for (const width of widths) {
        const page = await browser.newPage({ viewport: { width, height: 820 }, isMobile: width < 500 })
        const requests: string[][] = []
        await page.route('http://localhost:56328/**', async (route) => {
          const url = new URL(route.request().url())
          if (url.pathname === '/admin/angel-gift') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><main class="mx-auto max-w-7xl px-4 py-6"><div id="root"></div></main><script defer src="/fixture.js"></script>' })
          if (url.pathname === '/fixture.js') return route.fulfill({ contentType: 'application/javascript; charset=utf-8', body: bundle.outputFiles[0].text })
          if (url.pathname === '/fixture.css') return route.fulfill({ contentType: 'text/css', body: css })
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
        await page.close()
      }
    } finally { await browser.close() }
  }
})
