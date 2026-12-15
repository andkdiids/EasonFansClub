import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { christmasDecorationDraft } from '../lib/site-decoration-christmas'
import { builtinDecorationAssets, toPublicDecorationPack } from '../lib/site-decoration'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const enabled = process.env.HOME_STATUS_BROWSER_QA === '1'
const entry = [
  "import { createElement } from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import { HomeLayoutSurface } from './components/HomeLayoutSurface'",
  "import { MusicPlayerProvider } from './components/music/MusicPlayerProvider'",
  "import { mergeSiteAppearanceConfig } from './lib/site-config'",
  "import { DecorationProvider } from './components/decorations/DecorationProvider'",
  "const root = createRoot(document.getElementById('root'))",
  "window.__mountHome = (initial) => root.render(createElement(DecorationProvider, { initial, preview: true, sitewide: true, viewerId: null }, createElement(MusicPlayerProvider, null, createElement(HomeLayoutSurface, { siteConfig: mergeSiteAppearanceConfig({}), slides: [], announcement: null, viewerScope: 'home-status-fixture' }))))",
  "window.__mountHome(null)",
].join('\n')

test('首页移动状态卡单行四列，真实状态事件更新且不会改变卡片高度', { skip: !enabled }, async () => {
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
  try {
    const out = process.env.HOME_STATUS_QA_OUTPUT
    if (out) await mkdir(out, { recursive: true })
    const context = await browser.newContext({ viewport: { width: 390, height: 900 }, hasTouch: true, deviceScaleFactor: 1, ...(out ? { recordVideo: { dir: out, size: { width: 390, height: 900 } } } : {}) })
    const [base, bundle] = await Promise.all([productionCss(), buildFixtureBundle(entry)])
    const decorationCss = await Promise.all(['app/site-decoration.css', 'app/christmas-v4.css'].map(path => readFile(path, 'utf8')))
    await serveShell(context, [base, ...decorationCss, bundle.css].join('\n'))
    let checked = false
    let reward: number | null = null
    let homeReads = 0
    let writes = 0
    await context.route('http://post-qa.test/api/**', route => {
      const p = new URL(route.request().url()).pathname
      if (route.request().method() !== 'GET') writes++
      if (p === '/api/home') {
        homeReads++
        return route.fulfill({ json: {
          activities: [], anywhereDoor: null, salonPosts: [], albums: [], stats: null, dailyMusic: null,
          siteStats: { memberCount: 127456, todayBirthdays: 18, todayCheckIns: 4273 },
          checkedInToday: checked, todayCheckInCount: 4273, todayEvents: [], dailyPrescriptionReward: reward,
        } })
      }
      return route.fulfill({ json: {} })
    })
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({ content: bundle.js })
    const section = page.getByRole('region', { name: 'E院数据与挂号状态' })
    await section.getByText('去挂号', { exact: true }).filter({ visible: true }).waitFor()
    await section.getByText('待领取', { exact: true }).waitFor()
    const cell = section.locator(':scope > :is(div,a)')
    assert.equal(await cell.count(), 4)
    assert.equal(await cell.nth(1).getAttribute('href'), '/checkin')
    assert.equal(await cell.nth(3).getAttribute('href'), '/games/daily-prescription')
    assert.equal((await cell.nth(1).innerText()).trim().split(/\s+/).join(' '), '今日挂号 去挂号')
    assert.equal((await cell.nth(3).innerText()).trim().split(/\s+/).join(' '), '每日处方 待领取')
    if (out) await page.screenshot({ path: join(out, 'home-status-before.png') })
    for (const width of [320, 360, 375, 390, 414, 430]) {
      await page.setViewportSize({ width, height: 900 })
      const boxes = await Promise.all((await cell.all()).map(item => item.boundingBox()))
      assert.ok(boxes.every(box => box && Math.abs(box.y - boxes[0]!.y) < 1 && Math.abs(box.width - boxes[0]!.width) < 1))
      const card = (await section.boundingBox())!
      assert.equal(card.height, 98)
      const door = (await page.getByRole('region', { name: '随意门' }).boundingBox())!
      assert.ok(Math.abs(door.x - card.x) < 1 && Math.abs(door.width - card.width) < 1)
      const hero = (await page.locator('.community-content').boundingBox())!
      assert.ok(Math.abs(card.y - hero.y - 12) < 1)
      assert.ok(Math.abs(door.y - card.y - card.height - 12) < 1)
      for (const item of await cell.all()) {
        const icon = (await item.locator(".home-status-icon svg").boundingBox())!
        const value = (await item.locator("strong").boundingBox())!
        assert.ok(icon.y - card.y >= 15)
        assert.ok(card.y + card.height - value.y - value.height >= 15)
      }
      const corners = await page.locator('.community-content :is(.home-mobile-status-overview,.community-panel,.community-announcement)').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).borderTopLeftRadius))
      assert.deepEqual([...new Set(corners)], ['0px'])
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      for (const item of await cell.all()) {
        const overflow = await item.evaluate(el => el.scrollWidth > el.clientWidth + 1)
        assert.equal(overflow, false)
      }
    }
    await page.setViewportSize({ width: 390, height: 900 })
    const before = (await section.boundingBox())!
    const initialHomeReads = homeReads
    if (out) await page.waitForTimeout(600)
    checked = true
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('checkin:completed')))
    await section.getByText('4,273', { exact: true }).waitFor()
    assert.equal((await cell.nth(1).innerText()).trim().split(/\s+/).join(' '), '今日挂号 4,273')
    assert.equal(homeReads, initialHomeReads + 1)
    assert.equal((await section.boundingBox())!.height, before.height)
    if (out) await page.waitForTimeout(600)
    reward = 74
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('user:points-updated')))
    await page.waitForFunction(() => document.querySelector<HTMLElement>('.home-mobile-status-overview .stat-prescription strong')?.innerText.trim() === '+74')
    assert.equal((await cell.nth(3).innerText()).trim().split(/\s+/).join(' '), '每日处方 +74')
    assert.equal(await cell.nth(1).getAttribute('href'), '/checkin')
    assert.equal(await cell.nth(3).getAttribute('href'), '/games/daily-prescription')
    await page.evaluate(() => {
      const overview = document.querySelector('.home-mobile-status-overview')!
      const destinations: string[] = []
      overview.addEventListener('click', event => {
        const link = (event.target as Element | null)?.closest('a')
        if (!link) return
        event.preventDefault()
        destinations.push(link.getAttribute('href') ?? '')
        overview.setAttribute('data-tested-links', destinations.join(','))
      })
    })
    await cell.nth(1).click({ position: { x: 8, y: 8 } })
    await cell.nth(3).click({ position: { x: 8, y: 8 } })
    assert.equal(await section.getAttribute('data-tested-links'), '/checkin,/games/daily-prescription')
    assert.equal((await section.boundingBox())!.height, before.height)
    assert.equal(homeReads, initialHomeReads + 2)
    assert.equal(writes, 0)
    assert.match(await cell.nth(3).locator('strong').evaluate(el => getComputedStyle(el).animationName), /home-status-confirmed/)
    const normal = await section.evaluate(el => getComputedStyle(el).backgroundColor)
    await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
    await page.waitForFunction(normalColor => getComputedStyle(document.querySelector('.home-mobile-status-overview')!).backgroundColor !== normalColor, normal)
    if (out) await page.screenshot({ path: join(out, 'home-status-after-dark.png') })
    if (out) await page.waitForTimeout(550)
    const pack = { ...christmasDecorationDraft(new Date(Date.now() - 60_000)), endsAt: new Date(Date.now() + 3_600_000).toISOString(), status: 'PUBLISHED' as const, revision: 1 }
    const id = 'christmas-v2-hero'
    const url = builtinDecorationAssets[id]
    await context.route('http://post-qa.test' + url, async route => route.fulfill({ contentType: 'image/svg+xml', body: await readFile('public' + url, 'utf8') }))
    await page.evaluate(({ activePack, asset }) => {
      const target = window as unknown as { __mountHome: (initial: unknown) => void }
      target.__mountHome({ preference: { mode: 'AUTO', snow: true, lights: true, nav: true, density: 'STANDARD' }, activePack, availablePacks: [], assets: [asset], nextBoundaryAt: null })
    }, { activePack: toPublicDecorationPack(pack), asset: { id, url } })
    await page.locator('[data-decoration-slot="home"] img').evaluate(async img => { await (img as HTMLImageElement).decode() }, undefined, { timeout: 5000 })
    assert.equal((await section.boundingBox())!.height, before.height)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await cell.nth(3).locator('strong').evaluate(el => getComputedStyle(el).animationName), 'none')
    await page.setViewportSize({ width: 1280, height: 900 })
    const [first, third] = await Promise.all([cell.nth(0).boundingBox(), cell.nth(2).boundingBox()])
    assert.ok(first && third && third.y > first.y && Math.abs(third.x - first.x) < 1)
    assert.equal(await cell.nth(0).locator('.home-status-icon').isVisible(), false)
    const desktopCorners = await page.locator('.community-content :is(.home-mobile-status-overview,.community-panel,.community-announcement)').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).borderTopLeftRadius))
    assert.deepEqual([...new Set(desktopCorners)], ['0px'])
    assert.match(await cell.nth(3).innerText(), /已领取.*查看处方/)
    assert.match(await cell.nth(3).innerText(), /\+74\s*挂号费/)
    await context.close()
    if (out) await page.video()?.saveAs(join(out, 'home-status-transition.webm'))
  } finally {
    await browser.close()
  }
})
