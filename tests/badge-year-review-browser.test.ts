import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createElement } from 'react'
  import { createRoot } from 'react-dom/client'
  import { BadgeYearReview } from './components/BadgeYearReview'
  window.mountReview = (review) => createRoot(document.getElementById('root')).render(
    createElement(BadgeYearReview, { review, isCurrent:true }),
  )
`

const months = Array.from({ length: 12 }, (_, index) => ({ month: index + 1, count: index === 10 ? 17 : index === 11 ? 12 : 0 }))
const medal = (i: number, month: number) => ({
  recordId: 'grant-' + month + '-' + i, id: 'badge-' + month + '-' + i, name: month + ' 月藏品 ' + i,
  imageUrl: null, effectType: 'NONE', obtainedAt: '2026-' + month + '-01T00:00:00+08:00', seriesName: '测试系列',
  limited: i <= 3, ownershipRate: '12%', month,
})
const records = [...Array.from({ length: 17 }, (_, i) => medal(i + 1, 11)), ...Array.from({ length: 12 }, (_, i) => medal(i + 1, 12))]
const review = {
  year: 2026, total: 29, months, calendarMonth: months[11], mostActiveMonth: months[10],
  limitedCount: 6, currentCompletedSeries: 1,
  collections: { records, series: [{ id: 'one', name: '测试系列', completedAt: '2026-12-01T00:00:00+08:00', badges: records.slice(0, 2) }], rarestRecordId: records[0].recordId },
}

test('annual review shows identical December summary, bar and detail lists with accessible responsive drawers', { skip: process.env.BADGE_REVIEW_QA !== '1', timeout: 100_000 }, async () => {
  const [bundle, css, badgeCss] = await Promise.all([buildFixtureBundle(entry), productionCss(), readFile('components/badgeMuseumHall.css', 'utf8')])
  const out = process.env.BADGE_REVIEW_QA_OUTPUT
  if (out) await mkdir(out, { recursive: true })
  for (const [engine, type, widths] of [['chromium', chromium, [320, 360, 390, 430, 768, 1280, 1440, 1920]], ['webkit', webkit, [390, 1280]]] as const) {
    const browser = await type.launch()
    try {
      for (const width of widths) {
        const context = await browser.newContext({
          viewport: { width, height: 800 }, reducedMotion: 'reduce',
          ...(out && (width === 390 || width === 1280) ? { recordVideo: { dir: out, size: { width, height: 800 } } } : {}),
        })
        try {
          await serveShell(context, css + '\n' + bundle.css + '\n' + badgeCss)
          await context.route('**/api/users/me/badges/*', (route) => route.fulfill({ json: { badge: {
            id: 'fixture', name: '详情测试勋章', description: '隔离环境夹具', imageUrl: null, status: 'OBTAINED', rarity: 'COMMON', visibility: 'PUBLIC',
            grantType: 'MANUAL', effectType: 'NONE', isGrayed: false, isEnabled: true, obtainedAt: '2026-12-01T00:00:00+08:00',
          } } }))
          const p = await context.newPage()
          await p.goto('http://post-qa.test/')
          await p.addScriptTag({ content: bundle.js })
          await p.evaluate((data) => (window as unknown as { mountReview: (value: unknown) => void }).mountReview(data), review)
          const summary = p.getByRole('button', { name: /当月获得 12 枚/ })
          await summary.waitFor()
          assert.equal(await p.locator('html').evaluate((el) => el.scrollWidth <= el.clientWidth), true, engine + ':' + width + ': no horizontal overflow')
          if (out && (width === 390 || width === 1280)) await p.screenshot({ path: join(out, engine + '-' + width + '-review.png'), fullPage: true })
          await summary.click()
          const drawer = p.getByRole('dialog', { name: '2026 年 12 月获得', exact: true })
          await drawer.waitFor()
          assert.equal(await drawer.getByRole('listitem').count(), 12)
          const rect = await drawer.boundingBox()
          assert.ok(rect)
          if (width <= 760) assert.equal(Math.round(rect.y + rect.height), 800)
          else assert.equal(Math.round(rect.x + rect.width), width)
          if (out && (width === 390 || width === 1280)) await p.screenshot({ path: join(out, engine + '-' + width + '-december.png') })
          await p.keyboard.press('Escape')
          await drawer.waitFor({ state: 'hidden' })
          assert.equal(await summary.evaluate((el) => document.activeElement === el), true)
          await p.getByRole('button', { name: '12 月，12 枚' }).click()
          await drawer.waitFor()
          assert.equal(await drawer.getByRole('listitem').count(), 12)
          await drawer.getByRole('button', { name: /12 月藏品 12/ }).click()
          await p.getByRole('dialog', { name: '详情测试勋章勋章详情' }).waitFor()
          await p.keyboard.press('Escape')
          await drawer.waitFor()
          await p.goBack().catch(() => null)
          await drawer.waitFor({ state: 'hidden' })
          await p.getByRole('button', { name: '1 月，0 枚' }).click()
          const jan = p.getByRole('dialog', { name: '2026 年 1 月获得' })
          await jan.getByText('这个范围内暂无收藏。').waitFor()
          await jan.getByRole('button', { name: '关闭收藏明细' }).click()
          await jan.waitFor({ state: 'hidden' })
          await p.getByRole('button', { name: /当前完成系列 1 个/ }).click()
          const group = p.getByRole('dialog', { name: '已完成系列' })
          await group.locator('summary').filter({ hasText: '测试系列' }).click()
          assert.equal(await group.getByRole('listitem').count(), 2)
          if (out && (width === 390 || width === 1280)) await p.screenshot({ path: join(out, engine + '-' + width + '-series.png') })
        } finally { await context.close() }
      }
    } finally { await browser.close() }
  }
})