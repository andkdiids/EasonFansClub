import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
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
  "window.__mountHome = (initial) => root.render(createElement(DecorationProvider, { initial, preview: true, sitewide: true, viewerId: null }, createElement(MusicPlayerProvider, null, createElement(HomeLayoutSurface, { siteConfig: mergeSiteAppearanceConfig({}), slides: window.__homeTestHeroSlides || [], announcement: null, viewerScope: 'home-status-fixture' }))))",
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
      const salon = (await page.getByRole('region', { name: '沙龙' }).boundingBox())!
      assert.ok(Math.abs(door.x - card.x) < 1 && Math.abs(door.width - card.width) < 1)
      assert.ok(Math.abs(salon.x - door.x) < 1 && salon.y >= door.y + door.height)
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
    const desktopCells = await cell.evaluateAll(nodes => nodes.map(el => {
      const rect=el.getBoundingClientRect()
      return {x:rect.x,y:rect.y,height:rect.height,overflow:el.scrollWidth>el.clientWidth+1}
    }))
    const desktopHeight=(await section.boundingBox())!.height
    assert.equal(desktopCells.length,4)
    assert.ok(desktopHeight<=86)
    assert.ok(desktopCells.every((rect,i)=>Math.abs(rect.y-desktopCells[0].y)<1&&rect.height<=desktopHeight&&!rect.overflow&&(i===0||rect.x>desktopCells[i-1].x)))
    assert.equal(await cell.nth(0).locator('.home-status-icon').isVisible(), true, 'desktop adopts the mobile-style status icons')
    const desktopCorners = await page.locator('.community-content :is(.home-mobile-status-overview,.community-panel,.community-announcement)').evaluateAll(nodes => nodes.map(node => getComputedStyle(node).borderTopLeftRadius))
    assert.deepEqual([...new Set(desktopCorners)], ['0px'])
    assert.match(await cell.nth(3).textContent() || '', /已领取[\s\S]*查看处方/)
    assert.match(await cell.nth(3).textContent() || '', /\+74\s*挂号费/)
    assert.match(await cell.nth(3).locator('strong').innerText(), /^\+74\s*$/)
    assert.equal(await cell.nth(3).getAttribute('href'), '/games/daily-prescription')
    await context.close()
    if (out) await page.video()?.saveAs(join(out, 'home-status-transition.webm'))
  } finally {
    await browser.close()
  }
})

test('单列随机轮播、真实视频播放不切换，Hero 去圆点保留箭头', { skip: !enabled, timeout: 90000 }, async () => {
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
  const scratch = await mkdtemp(join(tmpdir(), 'ecfc-home-rotation-'))
  try {
    const fixturePath = join(scratch, 'clip.mp4')
    const { path: ffmpeg } = createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg') as { path: string }
    execFileSync(ffmpeg, ['-f','lavfi','-i','color=c=blue:s=160x90:r=12','-t','8','-pix_fmt','yuv420p','-c:v','libx264','-movflags','+faststart','-y',fixturePath], { stdio:'ignore' })
    const clip = await readFile(fixturePath)
    const context = await browser.newContext({ viewport: { width: 390, height: 1500 }, hasTouch: true, deviceScaleFactor: 1 })
    const [base, bundle] = await Promise.all([productionCss(), buildFixtureBundle(entry)])
    await serveShell(context, base + '\n' + bundle.css)
    let reads = 0
    let videoRequests = 0
    const cover = (hue: number) => 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="320" viewBox="0 0 420 320"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="hsl(' + hue + ',38%,70%)"/><stop offset="1" stop-color="hsl(' + hue + ',35%,25%)"/></linearGradient></defs><path fill="url(#s)" d="M0 0h420v320H0z"/><circle cx="294" cy="99" r="42" fill="#f8dfb6"/><path d="M0 251l137-141 72 88 56-36 155 108v50H0z" fill="#212c3d" opacity=".65"/><path d="M0 282l116-59 70 23 42-11 192 46v39H0z" fill="#111d2a"/></svg>',
    )
    const door = ['巡演路上的一张照片', '彩排的一段随手拍', '今天的日落'].map((title, i) => {
      return { id: 'door-' + i, href: '/anywhere-door/door-' + i, title, authorUsername: 'eason', publishedAt: '2026-12-15T08:00:00Z', mediaCount: 1,
        media: [{ id:'media-' + i, type: i===2 ? 'VIDEO' : 'IMAGE', url: i===2 ? '/spotlight-check-video.mp4' : cover(205 + i * 25), thumbnailUrl: cover(205 + i * 25), width:420,height:320,durationMs:null,sortOrder:0 }],
      }
    })
    const salon = ['演唱会海报收藏', '冬日色彩', '值得收藏的一张封面'].map((title,i) => ({
      id:'salon-' + i, category: 'CONCERT', title, approvedAt:'2026-12-15T09:00:00Z', thumbnailUrl:cover(12 + i * 36),
    }))
    await context.route('http://post-qa.test/api/**', route => {
      if (new URL(route.request().url()).pathname !== '/api/home') return route.fulfill({ json:{} })
      reads++
      return route.fulfill({ json:{ activities:[], albums:[], stats:null, dailyMusic:null, siteStats:{memberCount:127456,todayBirthdays:18}, checkedInToday:false, todayCheckInCount:0, todayEvents:[], dailyPrescriptionReward:null, anywhereDoor:door[0], anywhereDoorItems:door, salonPosts:salon } })
    })
    await context.route('**/spotlight-check-video.mp4', route => { videoRequests++; return route.fulfill({ contentType:'video/mp4', body:clip }) })
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.evaluate(() => {
      const fixture = window as unknown as { __homeTestHeroSlides: unknown[] }
      fixture.__homeTestHeroSlides = [{ title:'首页第一张', subtitle:'', isVisible:true, sortOrder:0, id:'first' }, { title:'首页第二张', subtitle:'', isVisible:true, sortOrder:1, id:'second' }]
    })
    await page.addScriptTag({ content: bundle.js })
    await page.evaluate(() => { Math.random = () => 0.96 })
    const hero = page.locator('.community-hero')
    await hero.getByText('首页第一张', { exact:true }).waitFor()
    assert.equal(await hero.locator('.homepage-hero-indicator').count(),0)
    await hero.getByRole('button',{ name:'下一张主视觉' }).click()
    await hero.getByText('首页第二张', { exact:true }).waitFor()
    await hero.getByRole('button',{ name:'上一张主视觉' }).click()
    await hero.getByText('首页第一张', { exact:true }).waitFor()
    const d = page.getByRole('group', { name:'随意门轮播', exact:true })
    const s = page.getByRole('group', { name:'沙龙轮播', exact:true })
    await d.locator('[data-active-slide="door-0"]').waitFor()
    await s.locator('[data-active-slide="salon-0"]').waitFor()
    for (const width of [320, 390, 430]) {
      await page.setViewportSize({ width, height:1500 })
      const [a,b] = await Promise.all([d.boundingBox(),s.boundingBox()])
      assert.ok(a && b && b.y > a.y && Math.abs(a.x-b.x)<1 && Math.abs(a.width-b.width)<1)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
    }
    await page.setViewportSize({ width:390,height:1500 })
    const out = process.env.HOME_DISCOVERY_QA_OUTPUT
    if (out) {
      await mkdir(out,{recursive:true})
      await Promise.all([d.locator('img').first().evaluate(async img => { await (img as HTMLImageElement).decode() }).catch(() => {}), s.locator('img').first().evaluate(async img => { await (img as HTMLImageElement).decode() }).catch(() => {})])
      await page.screenshot({ path:join(out,'discovery-first.png') })
    }
    const initialReads = reads
    await d.locator('[data-active-slide="door-2"]').waitFor({timeout:7500})
    await s.locator('[data-active-slide="salon-2"]').waitFor({timeout:7500})
    assert.equal(await d.locator('a[href="/anywhere-door/door-2"]').count(), 1)
    assert.equal(await s.locator('a[href="/salon/salon-2"]').count(), 1)
    assert.equal(videoRequests, 0)
    assert.equal(reads, initialReads)
    await d.getByRole('button', { name:'播放 视频 1' }).click({ timeout:3000 })
    await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('.home-anywhere-door-section video')?.currentTime ?? 0) > 0.15)
    await page.mouse.move(1, 250)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.waitForTimeout(5100)
    assert.equal(await d.locator('[data-active-slide="door-2"]').count(), 1)
    assert.equal(await s.locator('[data-active-slide="salon-1"]').count(), 1)
    await d.locator('[data-active-slide="door-1"]').waitFor({ timeout:9500 })
    assert.equal(reads, initialReads)
    if (out) await page.screenshot({ path:join(out,'discovery-next.png') })
    await page.emulateMedia({ reducedMotion:'reduce' })
    await s.getByRole('button',{name:'沙龙第3项',exact:true}).click()
    await s.locator('[data-active-slide="salon-2"]').waitFor()
    assert.equal(await s.locator('.home-spotlight-slide').evaluate(el=>getComputedStyle(el).animationName),'none')
    await d.getByRole('button',{name:'暂停随意门自动轮播'}).click()
    await d.getByRole('button',{name:'继续随意门自动轮播'}).waitFor()
  } finally {
    await browser.close()
    await rm(scratch, { recursive:true, force:true })
  }
})
