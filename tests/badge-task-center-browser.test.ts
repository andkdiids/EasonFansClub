import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

test('task panel reflows, tracks in place from server truth, and rolls back failure', { skip: process.env.BADGE_TASK_QA !== '1', timeout: 120000 }, async () => {
  const badge = { id: 'clinic', name: '阿士匹灵', description: null, imageUrl: null, effectType: 'NONE', rarity: 'COMMON', ruleType: 'CLINIC_CONSULTATION_STREAK', progress: { current: 2, target: 4, percentage: 50 }, remainingLabel: '还差 2 天', ruleLabel: '连续问诊', series: null }
  const nextBadge = { ...badge, id: 'next', name: '其他任务', ruleType: 'OTHER' }
  const js = 'import {createElement as e} from "react";import {createRoot} from "react-dom/client";import {BadgeTaskCenter as T} from "./components/BadgeTaskCenter";' +
    'createRoot(document.getElementById("root")).render(e("main",{style:{padding:"12px"}},e(T,' +
    JSON.stringify({ initialTracking: [], initialRecommendations: [badge, nextBadge], maxTracking: 1 }) + ')))'
  const bundle = await buildFixtureBundle(js)
  const css = (await productionCss()) + '\n' + bundle.css.replace(/:global\(([^)]+)\)/g, '$1')
  for (const [label, provider, width, dark] of [['desktop', chromium, 1280, false], ['mobile-320', webkit, 320, true], ['mobile-390', chromium, 390, false]] as const) {
    const browser = await provider.launch()
    const output = process.env.BADGE_TASK_QA_OUTPUT
    if (output) await mkdir(output, { recursive: true })
    const context = await browser.newContext({ viewport: { width, height: 800 }, ...(output && label === 'mobile-320' ? { recordVideo: { dir: output, size: { width, height: 800 } } } : {}) })
    try {
      await serveShell(context, css)
      const page = await context.newPage()
      let tracked = false
      let failed = true
      let calls = 0
      let refreshes = 0
      await page.route('**/api/users/me/badge-tasks', route => {
        refreshes++
        return route.fulfill({ json: { tracking: tracked ? [badge] : [], recommendations: tracked ? [nextBadge] : [badge, nextBadge] } })
      })
      await page.route('**/api/users/me/badge-tasks/clinic', async route => {
        calls++
        if (failed) {
          failed = false
          return route.fulfill({ status: 400, json: { message: '测试失败，请重试' } })
        }
        tracked = route.request().method() === 'POST'
        return route.fulfill({ json: { ok: true } })
      })
      await page.goto('http://post-qa.test/')
      if (dark) await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
      await page.addScriptTag({ content: bundle.js })
      const recommended = page.getByRole('region', { name: '推荐给你' })
      const tracking = page.getByRole('region', { name: '正在追踪' })
      await recommended.getByRole('heading', { name: badge.name }).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      assert.equal(await page.locator('main > section').evaluate(element => getComputedStyle(element).getPropertyValue('--task-surface').trim()), dark ? '#172339' : '#fff')
      assert.equal(await recommended.getByRole('link', { name: '前往完成' }).count(), 1)
      if (output) await page.screenshot({ path: join(output, 'badge-tasks-' + label + '.png'), fullPage: true })
      const button = () => recommended.getByRole('article').filter({ hasText: badge.name }).getByRole('button', { name: '追踪', exact: true })
      await button().click()
      await page.getByRole('alert').waitFor()
      assert.equal(await tracking.getByRole('heading', { name: badge.name }).count(), 0)
      await button().evaluate(element => { const control = element as HTMLButtonElement; control.click(); control.click() })
      const cancel = tracking.getByRole('button', { name: '取消追踪' })
      await cancel.waitFor()
      await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(button => button.textContent === '取消追踪' && !button.disabled))
      assert.equal(await recommended.getByRole('button', { name: '追踪', exact: true }).isDisabled(), true)
      assert.equal(await page.getByRole('status').textContent(), '1 / 1')
      assert.equal(page.url(), 'http://post-qa.test/')
      await cancel.click()
      await button().waitFor()
      assert.equal(await page.getByRole('status').textContent(), '0 / 1')
      assert.equal(calls, 3)
      assert.ok(refreshes >= 2)
    } finally {
      await context.close()
      await browser.close()
    }
  }
})