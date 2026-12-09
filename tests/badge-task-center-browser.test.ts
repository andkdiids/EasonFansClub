import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

test('task panel reflows, tracks in place from server truth, and rolls back failure', { skip: process.env.BADGE_TASK_QA !== '1', timeout: 180000 }, async () => {
  const portrait = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 96"><path fill="#236bb5" d="M0 12 28 0v65L6 96 0 75Z"/></svg>')
  const panorama = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 28"><path fill="#bb8a13" d="m0 21 22-21 74 15-19 13H5Z"/></svg>')
  const badge = { id: 'clinic', name: '阿士匹灵', description: null, imageUrl: portrait, effectType: 'GLOW', rarity: 'COMMON', ruleType: 'CLINIC_CONSULTATION_STREAK', progress: { current: 2, target: 4, percentage: 50 }, remainingLabel: '还差 2 天', ruleLabel: '连续问诊', series: null }
  const nextBadge = { ...badge, id: 'next', imageUrl: panorama, effectType: 'SHINE', name: '其他任务', ruleType: 'OTHER' }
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
        return route.fulfill({ json: { tracking: tracked ? [{ ...badge, effectType: 'SPARKLE' }] : [], recommendations: tracked ? [nextBadge] : [badge, nextBadge] } })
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
      const assertArtwork = async (region: typeof recommended, expected: number) => {
        const cards = region.getByRole('article')
        assert.equal(await cards.count(), expected)
        const regionId = await region.getAttribute('aria-labelledby')
        assert.ok(regionId)
        for (const card of await cards.all()) {
          const name = await card.getByRole('heading').textContent()
          const imageUrl = name === badge.name ? portrait : name === nextBadge.name ? panorama : null
          assert.ok(imageUrl, 'Each task card must still show its expected badge')
          await card.scrollIntoViewIfNeeded()
          // The optimistic move/refresh can replace a lazy image while decode() is pending.
          // Require the live card's intended art to be loaded, not a detached image or halo.
          await page.waitForFunction(({ regionId, name, imageUrl }) => {
            const region = document.getElementById(regionId)?.closest('section')
            const article = [...(region?.querySelectorAll('article') || [])]
              .find(item => item.querySelector('h3')?.textContent === name)
            const image = article?.querySelector<HTMLImageElement>('img.user-badge-image')
            return image?.isConnected && image.getAttribute('src') === imageUrl && image.currentSrc === image.src
              && image.complete && image.naturalWidth > 0 && image.naturalHeight > 0
          }, { regionId, name, imageUrl })
          const measured = await card.evaluate(article => {
            const image = article.querySelector<HTMLImageElement>('img.user-badge-image')!
            const visual = image.parentElement!
            const slot = visual.parentElement!
            const title = article.querySelector('h3')!.parentElement!
            const bar = article.querySelector('[role="progressbar"]')!
            const [imageBounds, visualBounds, slotBounds, titleBounds, barBounds] = [image, visual, slot, title, bar].map(element => element.getBoundingClientRect().toJSON())
            return { image: imageBounds, visual: visualBounds, slot: slotBounds, title: titleBounds, bar: barBounds, fit: getComputedStyle(image).objectFit, overflow: getComputedStyle(visual).overflow }
          })
          assert.ok(measured.visual.width >= 63.9 && measured.visual.width <= 80.1, JSON.stringify(measured))
          assert.ok(Math.abs(measured.visual.width - measured.visual.height) < 0.1)
          for (const edge of ['top', 'right', 'bottom', 'left']) assert.ok(Math.abs(measured.image[edge] - measured.visual[edge]) < 0.1)
          assert.equal(measured.fit, 'contain')
          assert.equal(measured.overflow, 'visible')
          assert.ok(measured.visual.left - measured.slot.left >= 13)
          assert.ok(measured.slot.right - measured.visual.right >= 13)
          assert.ok(measured.slot.right < measured.title.left)
          assert.ok(measured.slot.bottom < measured.bar.top)
        }
      }
      await assertArtwork(recommended, 2)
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
      await tracking.locator('.badge-visual-sparkles').waitFor()
      await assertArtwork(tracking, 1)
      if (label === 'desktop') {
        const cardWidth = (await tracking.getByRole('article').boundingBox())!.width
        const regionWidth = (await tracking.boundingBox())!.width
        assert.ok(cardWidth <= regionWidth / 2, `Lone card width ${cardWidth} across ${regionWidth}px`)
      }
      if (output) await page.screenshot({ path: join(output, 'badge-tasks-tracked-' + label + '.png'), fullPage: true })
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