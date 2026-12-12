import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import { BadgeExhibitionHall } from './components/BadgeExhibitionHall'
  const rows = Array.from({ length: 80 }, (_, i) => ({ id: 'b' + i, name: 'Museum ' + i, sortOrder: i, status: i === 1 ? 'UNOBTAINED' : 'OBTAINED', isGrayed: i === 2, isEnabled: true, isWearable: true, isEquipped: false, visibility: 'PUBLIC', imageUrl: null, effectType: 'NONE', rarity: 'COMMON' }))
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