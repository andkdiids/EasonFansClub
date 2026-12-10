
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
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import { BadgeCollectionPanel } from './components/BadgeCollectionPanel'
  import { UserDisplayName } from './components/UserDisplayName'
  createRoot(document.getElementById('root')).render(<>
    <header id="viewer-badge"><UserDisplayName name="Owner" uid={1696} badges={[]} maxDisplay={3} /></header>
    <main><BadgeCollectionPanel uid="01696" isSelf previewOnly={false} /></main>
  </>)
`

test('equipment retains a deep scroll position and DOM even if an older collection response arrives later', {
  skip: process.env.BADGE_EQUIP_QA !== '1', timeout: 90_000,
}, async () => {
  const temporary = await mkdtemp(join(tmpdir(), 'ecfc-badge-equip-'))
  const cssPath = join(temporary, 'badge-equip.css')
  await run(process.execPath, [
    join(process.cwd(), 'node_modules/tailwindcss/lib/cli.js'), '-i', 'app/globals.css', '-o', cssPath,
    '--content', 'components/BadgeCollectionPanel.tsx,components/UserDisplayName.tsx',
  ], { cwd: process.cwd(), maxBuffer: 8 * 1024 * 1024 })
  const bundle = await buildFixtureBundle(entry)
  const css = await readFile(cssPath, 'utf8')
  const rows = Array.from({ length: 86 }, (_, index) => ({
    id: 'b' + index, name: 'badge-' + index, status: 'OBTAINED', isWearable: true, isEnabled: true,
    imageUrl: null, rarity: 'COMMON', effectType: 'NONE', nicknameEffect: 'NONE', sortOrder: index,
    obtainedAt: '2026-01-01T00:00:00.000Z', visibility: 'PUBLIC', grantType: 'AUTO',
  }))
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 770 }, reducedMotion: 'reduce' })
      await serveShell(context, css + bundle.css)
      let equipped = ['b0']
      let reads = 0
      const actions: string[] = []
      const view = () => {
        const order = new Map(equipped.map((id, index) => [id, index]))
        const equippedBadges = equipped.flatMap((id) => rows.filter((row) => row.id === id).map((row) => ({ ...row, position: order.get(id) })))
        const items = rows.map((row) => ({ ...row, position: order.get(row.id), isEquipped: order.has(row.id) }))
          .sort((left, right) => Number(right.isEquipped) - Number(left.isEquipped) || left.sortOrder - right.sortOrder)
        return { target: { id: 'owner', uid: 1696 }, isSelf: true, obtainedCount: 86, visibleTotal: 86,
          equippedBadges, equippedBadgeId: equipped[0] ?? null, items }
      }
      const oldGate: { release?: () => void } = {}
      let markOldRequest: (() => void) | undefined
      const oldRequestStarted = new Promise<void>((resolve) => { markOldRequest = resolve })
      await context.route('http://post-qa.test/api/users/01696/badges', async (route) => {
        const data = view()
        if (++reads === 2) {
          await new Promise<void>((resolve) => {
            oldGate.release = resolve
            markOldRequest?.()
          })
        }
        await route.fulfill({ json: data })
      })
      await context.route('http://post-qa.test/api/users/me/badge/equip', async (route) => {
        const method = route.request().method()
        const body = route.request().postDataJSON() as { badgeId: string }
        actions.push(method + ':' + body.badgeId)
        if (method === 'POST') equipped = [...new Set([...equipped, body.badgeId])]
        else if (method === 'DELETE') equipped = equipped.filter((id) => id !== body.badgeId)
        else throw new Error('unexpected equipment action')
        await route.fulfill({ json: { equippedBadges: view().equippedBadges } })
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const tab = page.getByRole('tab', { name: '已获得', exact: true })
      await tab.click()
      const card = page.locator('.badge-collection-card').filter({ hasText: 'badge-70' })
      const action = card.locator('.badge-collection-action')
      await card.evaluate((node) => {
        node.setAttribute('data-scroll-test-identity', 'initial')
        node.scrollIntoView({ block: 'center', behavior: 'instant' })
      })
      const before = await page.evaluate(() => window.scrollY)
      assert.ok(before > 900)
      const cardOrder = () => page.locator('.badge-collection-card-main').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')))
      const beforeOrder = await cardOrder()
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('eason-badge-collection-updated', { detail: { uid: 1696 } })))
      await oldRequestStarted
      await action.click()
      await page.locator('[data-scroll-test-identity] .badge-collection-action.is-equipped').waitFor()
      assert.equal(reads, 2, 'local equip should not request a collection refresh')
      assert.equal(await page.locator('#viewer-badge .user-display-badge').count(), 2)
      const fromOld = page.waitForResponse((response) => response.url().endsWith('/api/users/01696/badges'))
      oldGate.release?.()
      await (await fromOld).finished()
      // Allow the already completed network response to commit its React state.
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      assert.match(await action.getAttribute('class') || '', /is-equipped/)
      assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - before) <= 2)
      await action.click()
      await page.waitForFunction(() => !document.querySelector('[data-scroll-test-identity] .badge-collection-action')?.classList.contains('is-equipped'))
      assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - before) <= 2)
      assert.equal(await card.getAttribute('data-scroll-test-identity'), 'initial')
      assert.equal(await tab.getAttribute('aria-selected'), 'true')
      assert.deepEqual(await cardOrder(), beforeOrder)
      assert.equal(reads, 2, 'local unequip should not request a collection refresh')
      assert.deepEqual(actions, ['POST:b70', 'DELETE:b70'])
      console.log(`badge equip scroll: ${engine.name()} ${width}px ${before}px preserved; GETs on mutations 0`)
      await context.close()
    } finally { await browser.close() }
  }
})
