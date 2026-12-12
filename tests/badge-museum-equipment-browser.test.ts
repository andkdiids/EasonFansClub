import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import { BadgeExhibitionHall } from './components/BadgeExhibitionHall'
  const rows = Array.from({ length: 80 }, (_, i) => ({ id: 'b' + i, name: 'Museum ' + i, sortOrder: i, status: i === 1 ? 'NOT_OBTAINED' : 'OBTAINED', isGrayed: i === 2, isEnabled: true, isWearable: true, isEquipped: false, visibility: 'PUBLIC', imageUrl: null, effectType: 'NONE', rarity: 'COMMON' }))
  createRoot(document.getElementById('root')).render(<BadgeExhibitionHall publicCollection={location.search.includes('foreign')} equipmentOwner={location.search.includes('foreign') ? undefined : { id: 'fixture-owner', uid: 1696 }} gallery={{ isAuthenticated: true, items: rows, series: [], collectibleTotal: 80, collectibleObtainedCount: 79, completionPercentage: 98 }} />)
`

test('museum owner updates an owned badge in place, rejects failure and does not offer foreign/invalid writes', { skip: process.env.BADGE_EQUIP_QA !== '1', timeout: 100_000 }, async () => {
  const hall = resolve('components/BadgeExhibitionHall.tsx')
  const source = (await readFile(hall, 'utf8')).replace("import './badgeMuseumHall.css'", '')
  const bundle = await buildFixtureBundle(entry, new Map([[hall, source]]))
  const hallCss = await readFile('components/badgeMuseumHall.css', 'utf8')
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 750 }, reducedMotion: 'reduce' })
      await serveShell(context, bundle.css + hallCss + '.badge-museum-compact-grid {grid-template-columns:1fr!important}.badge-museum-item {display:block;height:36px}.badge-detail-backdrop{position:fixed;inset:0;background:white;overflow:auto;z-index:10}')
      const calls: string[] = []
      await context.route('http://post-qa.test/api/users/me/badge/equip', (route) => {
        const method = route.request().method()
        const { badgeId } = route.request().postDataJSON()
        calls.push(method + ':' + badgeId)
        if (calls.length === 1) return route.fulfill({ status: 409, json: { message: 'fixture retry' } })
        const equippedBadges = method === 'POST' ? [{ id: badgeId }] : []
        return route.fulfill({ json: { equippedBadges } })
      })
      await context.route('http://post-qa.test/api/users/me/badges/**', (route) => route.fulfill({ status: 404, json: {} }))
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const dialog = page.getByRole('dialog')
      for (const id of [1, 2]) {
        await page.getByRole('button', { name: 'Museum ' + id + '详情', exact: true }).click()
        assert.equal(await dialog.getByRole('button', { name: '佩戴', exact: true }).count(), 0)
        await dialog.getByRole('button', { name: /关闭/ }).click()
      }
      const badge = page.getByRole('button', { name: 'Museum 70详情', exact: true })
      await badge.evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await badge.click()
      const before = await page.evaluate(() => window.scrollY)
      assert.ok(before > 600)
      await dialog.getByRole('button', { name: '佩戴', exact: true }).click()
      await dialog.getByRole('alert').filter({ hasText: 'fixture retry' }).waitFor()
      await dialog.getByRole('button', { name: '佩戴', exact: true }).click()
      await dialog.getByRole('button', { name: '取消佩戴', exact: true }).click()
      await dialog.getByRole('button', { name: '佩戴', exact: true }).waitFor()
      await dialog.getByRole('button', { name: /关闭/ }).click()
      assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - before) <= 2)
      await page.goto('http://post-qa.test/')
      await page.evaluate(() => history.replaceState(null, '', '/?foreign=1'))
      await page.addScriptTag({ content: bundle.js })
      await page.getByLabel('公开获勋').waitFor()
      assert.equal(await page.getByRole('link', { name: /天使的礼物/ }).count(), 0)
      await page.getByRole('button', { name: 'Museum 4详情', exact: true }).click()
      assert.equal(await dialog.getByRole('button', { name: '佩戴', exact: true }).count(), 0)
      assert.deepEqual(calls, ['POST:b70', 'POST:b70', 'DELETE:b70'])
    } finally { await browser.close() }
  }
})

const recentEntry = `
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import { BadgeCollectionPanel } from './components/BadgeCollectionPanel'
  createRoot(document.getElementById('root')).render(<BadgeCollectionPanel uid="01696" isSelf />)
`
test('profile recent acquisitions form two compact columns and display at most six', {
  skip: process.env.BADGE_EQUIP_QA !== '1', timeout: 90_000,
}, async () => {
  const bundle = await buildFixtureBundle(recentEntry)
  const css = await productionCss()
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: 'r' + i, name: 'Recent ' + i, status: 'OBTAINED',
    isWearable: true, isEnabled: true, imageUrl: null, rarity: 'COMMON', effectType: 'NONE', nicknameEffect: 'NONE',
    obtainedAt: '2026-12-01T00:00:00.000Z', visibility: 'PUBLIC', grantType: 'AUTO' }))
  for (const [engine, width] of [[chromium, 1280], [webkit, 320]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 750 } })
      await serveShell(context, css + bundle.css)
      await context.route('http://post-qa.test/api/users/01696/badges?preview=1', route => route.fulfill({
        json: { target: { id: 'fixture-owner', uid: 1696 }, isSelf: true, visibleTotal: 8, obtainedCount: 8,
          equippedBadges: [], items: rows, recent: rows },
      }))
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const grid = page.locator('[data-badge-recent-grid]')
      await grid.waitFor()
      const cards = grid.getByRole('button')
      assert.equal(await cards.count(), 6)
      const a = await cards.nth(0).boundingBox(), b = await cards.nth(1).boundingBox(), c = await cards.nth(2).boundingBox()
      assert.ok(a && b && c && Math.abs(a.y - b.y) < 2 && b.x > a.x && c.y > a.y)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    } finally { await browser.close() }
  }
})

test('badge acquisition history appends a second page and permits only owner equipment', {
  skip: process.env.BADGE_EQUIP_QA !== '1', timeout: 90_000,
}, async () => {
  const entry = [
    "import React from 'react'",
    "import { createRoot } from 'react-dom/client'",
    "import { BadgeAcquisitionHistory } from './components/BadgeAcquisitionHistory'",
    "createRoot(document.getElementById('root')).render(<BadgeAcquisitionHistory uid={1696} ownerId={location.search.includes('public') ? undefined : 'fixture-owner'} />)",
  ].join('\n')
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  const rows = Array.from({ length: 28 }, (_, i) => ({ recordId: 'r' + i, status: i === 25 ? 'EXPIRED' : 'ACTIVE',
    badge: { id: 'b' + i, name: 'History ' + i, status: 'OBTAINED', isWearable: i !== 25, isEnabled: true,
      obtainedAt: '2026-12-01T00:00:00.000Z', visibility: 'PUBLIC', rarity: 'COMMON', effectType: 'NONE' } }))
  for (const [engine, width] of [[chromium, 1280], [webkit, 320]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 750 } })
      await serveShell(context, css + bundle.css)
      const calls: string[] = []
      await context.route(/\/api\/users\/1696\/badges\?/, (route) => {
        const query = new URL(route.request().url()).searchParams
        const second = query.get('cursor') === 'page-2'
        calls.push(query.get('scope') + (second ? '-2' : '-1'))
        assert.equal(query.get('view'), 'history')
        return route.fulfill({ json: { items: second ? rows.slice(24) : rows.slice(0, 24), nextCursor: second ? null : 'page-2' } })
      })
      await context.route('http://post-qa.test/api/users/me/badge/equip', (route) => {
        assert.deepEqual(route.request().postDataJSON(), { badgeId: 'b26', expectedUid: 1696 })
        calls.push('equip')
        return route.fulfill({ json: { equippedBadges: [{ id: 'b26' }] } })
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const grid = page.locator('[data-badge-history-grid]')
      await page.getByRole('button', { name: '加载更多' }).click()
      await grid.getByRole('button', { name: /History 27/ }).waitFor()
      assert.equal(await grid.getByRole('button').count(), 28)
      const modal = page.getByRole('dialog')
      await grid.getByRole('button', { name: /History 25/ }).click()
      assert.equal(await modal.getByRole('button', { name: '佩戴', exact: true }).count(), 0)
      await modal.getByRole('button', { name: /关闭/ }).click()
      await grid.getByRole('button', { name: /History 26/ }).click()
      const before = await page.evaluate(() => scrollY)
      await modal.getByRole('button', { name: '佩戴', exact: true }).click()
      await modal.getByRole('button', { name: '取消佩戴', exact: true }).waitFor()
      await modal.getByRole('button', { name: /关闭/ }).click()
      assert.ok(Math.abs(await page.evaluate(() => scrollY) - before) <= 2)
      await page.goto('http://post-qa.test/')
      await page.evaluate(() => history.replaceState(null, '', '/?public=1'))
      await page.addScriptTag({ content: bundle.js })
      await grid.getByRole('button', { name: /History 0/ }).click()
      assert.equal(await modal.getByRole('button', { name: '佩戴', exact: true }).count(), 0)
      assert.deepEqual(calls, ['owner-1', 'owner-2', 'equip', 'public-1'])
    } finally { await browser.close() }
  }
})

test('museum badge art and name pause offscreen and while the tab is hidden', {
  skip: process.env.BADGE_EQUIP_QA !== '1', timeout: 90_000,
}, async () => {
  const sourcePath = resolve('components/BadgeExhibitionHall.tsx')
  const source = (await readFile(sourcePath, 'utf8')).replace("import './badgeMuseumHall.css'", '')
  const motionEntry = entry.replace("imageUrl: null, effectType: 'NONE'", "imageUrl: '/badge-motion-test.svg', effectType: 'SPARKLE'")
  const bundle = await buildFixtureBundle(motionEntry, new Map([[sourcePath, source]]))
  const css = (await productionCss()) + (await readFile('components/badgeMuseumHall.css', 'utf8'))
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 650 }, reducedMotion: 'no-preference' })
      await serveShell(context, css + bundle.css + '.badge-museum-compact-grid{grid-template-columns:1fr!important}.badge-museum-item{min-height:80px}')
      await context.route('http://post-qa.test/badge-motion-test.svg', (route) => route.fulfill({
        contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle fill="gold" cx="10" cy="10" r="10"/></svg>',
      }))
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const first = page.getByRole('button', { name: 'Museum 0详情', exact: true })
      const far = page.getByRole('button', { name: 'Museum 74详情', exact: true })
      await first.scrollIntoViewIfNeeded()
      await first.locator('.badge-visual[data-badge-motion=play]').waitFor()
      assert.notEqual(await first.locator('.badge-name-display').evaluate((node) => getComputedStyle(node, '::after').animationName), 'none')
      assert.equal(await far.locator('.badge-visual').getAttribute('data-badge-motion'), 'pause')
      const art = first.locator('.badge-visual-sparkles i').first()
      assert.equal(await art.evaluate((node) => getComputedStyle(node).animationPlayState), 'running')
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      assert.equal(await art.evaluate((node) => getComputedStyle(node).animationPlayState), 'paused')
      assert.equal(await first.locator('.badge-name-display').evaluate((node) => getComputedStyle(node, '::after').animationPlayState), 'paused')
      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await first.locator('.badge-visual[data-badge-motion=play]').waitFor()
      await far.scrollIntoViewIfNeeded()
      await far.locator('.badge-visual[data-badge-motion=play]').waitFor()
      await first.locator('.badge-visual[data-badge-motion=pause]').waitFor()
      assert.equal(await art.evaluate((node) => getComputedStyle(node).animationPlayState), 'paused')
    } finally { await browser.close() }
  }
})
