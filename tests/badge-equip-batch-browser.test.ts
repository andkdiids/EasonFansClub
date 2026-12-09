import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

const run = promisify(execFile)
const entry = `
  import React, { useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import { BadgeCollectionPanel } from './components/BadgeCollectionPanel'
  import { UserDisplayName } from './components/UserDisplayName'
  import { restoreWarmPublicBadgeEquipment, observeFreshPublicBadgeEquipment } from './lib/public-badge-equipment-memory'
  function Screen() {
   const [source, setSource] = useState('none')
   window.badgeFixtureNavigation = setSource
   const account = source === 'other' ? 'other-account' : 'owner'
   const warm = source === 'older' || source === 'other'
   if (source === 'fresh') observeFreshPublicBadgeEquipment('owner', [1696], Date.now())
   const snapshot = warm ? restoreWarmPublicBadgeEquipment(account, 1696, Date.now() - 120000) : undefined
   return <>
    <header>
      <h1 id="public-wearing" className="mt-2 min-h-[76px] text-2xl font-black text-brand-950">
        <UserDisplayName name="Owner" uid={1696} badges={[]} maxDisplay={7} showBadgeName /> 的勋章
      </h1>
      <span id="roomy" style={{ position: 'fixed', left: -20000 }}><UserDisplayName name="Roomy" uid={1696} badges={[]} compact /></span>
      <span id="unidentified"><UserDisplayName name="Anonymous" badges={[]} compact /></span>
    </header>
    <main><BadgeCollectionPanel uid="01696" isSelf previewOnly={false} /></main>
    {source !== 'none' ? <span id="navigated-projection" style={{ position: 'fixed', left: -20000 }} key={source}><UserDisplayName name="After navigation" uid={1696} badges={snapshot || []} maxDisplay={4} /></span> : null}
   </>
  }
  createRoot(document.getElementById('root')).render(<Screen />)
`

test('batch confirms global totals, preserves deep scroll, and projects only public equipment', {
  skip: process.env.BADGE_EQUIP_QA !== '1', timeout: 90_000,
}, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'ecfc-badge-batch-'))
  const cssPath = join(temporary, 'badge-batch.css')
  await run(process.execPath, [
    join(process.cwd(), 'node_modules/tailwindcss/lib/cli.js'), '-i', 'app/globals.css', '-o', cssPath,
    '--content', 'components/BadgeCollectionPanel.tsx,components/UserDisplayName.tsx,app/user/*/badges/page.tsx',
  ], { cwd: process.cwd(), maxBuffer: 8 * 1024 * 1024 })
  const bundle = await buildFixtureBundle(entry)
  const css = await readFile(cssPath, 'utf8')
  const complete = Array.from({ length: 310 }, (_, i) => ({
    id: 'b' + i, name: i === 4 ? 'Owner-only test art' : 'badge-' + i,
    status: i < 308 ? 'OBTAINED' : 'NOT_OBTAINED',
    isWearable: i !== 307, isEnabled: i !== 306, isGrayed: i === 305,
    sortOrder: i, visibility: i === 4 ? 'SECRET' : 'PUBLIC', imageUrl: null, effectType: 'NONE',
    nicknameEffect: 'NONE', obtainedAt: '2026-01-01T00:00:00.000Z', rarity: 'COMMON',
  }))
  const eligible = complete.filter((row) => row.status === 'OBTAINED' && row.isWearable && row.isEnabled && !row.isGrayed)
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 780 }, reducedMotion: 'reduce' })
      await serveShell(context, css + bundle.css)
      // The UI receives fewer rows than the full authoritative account total.
      const displayed = complete.slice(0, 94)
      let readCollection = 0
      let previewRequests = 0
      let writes = 0
      let countChanged = true
      let worn = ['b0', 'b3']
      const summary = () => ({ obtained: 308, equipped: worn.length, unequipped: 308 - worn.length, eligibleUnequipped: eligible.length - worn.length })
      const projection = () => {
        const equippedBadges = worn.map((id, position) => ({ ...complete.find((row) => row.id === id)!, position }))
        return { equippedBadges, publicEquippedBadges: equippedBadges.filter((row) => row.id !== 'b4'), summary: summary() }
      }
      await context.route('http://post-qa.test/api/users/01696/badges', (route) => {
        readCollection++
        return route.fulfill({ json: {
          ...projection(), isSelf: true, target: { id: 'owner', uid: 1696 }, obtainedCount: 308, visibleTotal: 310,
          equipmentSummary: summary(), items: displayed.map((row) => ({ ...row, isEquipped: worn.includes(row.id) })),
        } })
      })
      await context.route((url) => url.origin === 'http://post-qa.test' && url.pathname === '/api/users/me/badge/equip/batch', (route) => {
        if (route.request().method() === 'GET') {
          assert.equal(new URL(route.request().url()).searchParams.get('ownerUid'), '1696')
          previewRequests++
          return route.fulfill({ json: { summary: summary() } })
        }
        writes++
        const payload = route.request().postDataJSON() as { action: string; expectedCount: number; ownerUid: number }
        assert.deepEqual(Object.keys(payload).sort(), ['action', 'expectedCount', 'ownerUid'])
        assert.equal(payload.ownerUid, 1696)
        if (countChanged) {
          countChanged = false
          return route.fulfill({ status: 409, json: { ...projection(), message: '请重新确认' } })
        }
        if (payload.action === 'equip-all') {
          assert.equal(payload.expectedCount, eligible.length - worn.length)
          const add = eligible.filter((badge) => !worn.includes(badge.id))
          worn.push(...add.map((badge) => badge.id))
          return route.fulfill({ json: { ...projection(), applied: add.length } })
        }
        assert.equal(payload.action, 'unequip-all')
        const applied = worn.length
        assert.equal(payload.expectedCount, applied)
        worn = []
        return route.fulfill({ json: { ...projection(), applied } })
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const launch = page.getByRole('button', { name: '一键佩戴', exact: true })
      const dialog = page.getByRole('alertdialog')
      await launch.click()
      assert.match(await dialog.innerText(), /303 枚/)
      await dialog.getByRole('button', { name: '取消', exact: true }).click()
      assert.equal(writes, 0)
      await launch.click()
      await dialog.getByRole('button', { name: '全部佩戴', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: '请重新确认' }).waitFor()
      assert.equal(worn.length, 2)
      const card = page.locator('.badge-collection-card').filter({ hasText: 'badge-70' })
      const before = await card.evaluate((node) => {
        node.setAttribute('data-badge-batch-card', 'initial')
        node.scrollIntoView({ block: 'center', behavior: 'instant' })
        return scrollY
      })
      assert.ok(before > 900)
      // DOM activation doesn't move the toolbar into view before measuring.
      await launch.evaluate((node: HTMLButtonElement) => node.click())
      await dialog.getByRole('button', { name: '全部佩戴', exact: true }).evaluate((node: HTMLButtonElement) => node.click())
      const finished = page.getByRole('button', { name: '已全部佩戴', exact: true })
      await finished.waitFor()
      assert.ok(await finished.isDisabled())
      assert.equal(worn.length, 305)
      assert.deepEqual(worn.slice(0, 2), ['b0', 'b3'])
      assert.equal(await card.getAttribute('data-badge-batch-card'), 'initial')
      assert.ok(Math.abs(await page.evaluate(() => scrollY) - before) <= 2)
      assert.doesNotMatch(await page.locator('#public-wearing').innerText(), /Owner-only test art/)
      assert.equal(await page.locator('#public-wearing .user-display-badge').count(), 7)
      assert.equal(await page.locator('#roomy .user-display-badge').count(), 304, 'compact formatting without explicit cap remains unlimited')
      assert.equal(await page.locator('#unidentified .user-display-badge').count(), 0)
      const navigate = (source: string) => page.evaluate((mode) => Reflect.get(window, 'badgeFixtureNavigation')(mode), source)
      await navigate('older')
      await page.waitForFunction(() => document.querySelectorAll('#navigated-projection .user-display-badge').length === 4)
      assert.doesNotMatch(await page.locator('#navigated-projection').innerText(), /Owner-only test art/)
      await navigate('other')
      await page.waitForFunction(() => document.querySelector('#navigated-projection') && !document.querySelector('#navigated-projection .user-display-badge'))
      await navigate('fresh')
      assert.equal(await page.locator('#navigated-projection .user-display-badge').count(), 0)
      await navigate('none')
      await page.getByRole('button', { name: '全部卸下', exact: true }).evaluate((node: HTMLButtonElement) => node.click())
      await dialog.getByRole('button', { name: '全部卸下', exact: true }).evaluate((node: HTMLButtonElement) => node.click())
      await page.getByRole('status').filter({ hasText: '已成功卸下 305 枚' }).waitFor()
      assert.equal(await page.locator('#public-wearing .user-display-badge').count(), 0)
      assert.ok(Math.abs(await page.evaluate(() => scrollY) - before) <= 2)
      assert.equal(readCollection, 1)
      assert.equal(previewRequests, 4)
      assert.equal(writes, 3)
      await page.getByRole('tab', { name: '未佩戴', exact: true }).click()
      assert.equal(await page.locator('.badge-collection-card').count(), displayed.length)
      await page.getByRole('tab', { name: '已佩戴', exact: true }).click()
      assert.equal(await page.locator('.badge-collection-card').count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      console.log(`${engine.name()} ${width}px: 305 equip/unequip results; only 94 cards loaded; ${before}px scroll kept; 0 mutation collection GET`)
      await context.close()
    } finally { await browser.close() }
  }
})
