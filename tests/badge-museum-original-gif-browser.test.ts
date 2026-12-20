import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { BadgeExhibitionHall } from './components/BadgeExhibitionHall'
  import { BadgeMuseumPreview } from './components/BadgeMuseumPreview'
  const rows = Array.from({length: 12}, (_, index) => ({ id: 'asset-' + index, name: 'Museum ' + index, sortOrder: index,
    status: index === 2 ? 'HIDDEN' : 'OBTAINED', isGrayed: index === 3, isEnabled: true, isWearable: true, isEquipped: false,
    visibility: 'PUBLIC', imageUrl: '/asset-poster.png', hasMotion: index > 0, effectType: 'NONE', rarity: 'COMMON' }))
  const root = createRoot(document.getElementById('root'))
  root.render(<><button onClick={() => root.render(<BadgeMuseumPreview adminMotion motionBadgeId="hidden-admin-fixture" name="Admin preview" imageUrl="/asset-poster.png" />)}>Admin preview test</button>
    <BadgeExhibitionHall gallery={{ isAuthenticated: false, items: rows,
    series: [], collectibleTotal: rows.length, collectibleObtainedCount: 0, completionPercentage: 0 }} /></>)
`

test('gallery issues zero GIF requests; one visible detail requests one motion image and never upgrades static or grayed cards', {
  skip: process.env.BADGE_MUSEUM_ORIGINAL_GIF_QA !== '1', timeout: 120_000,
}, async () => {
  const hall = resolve('components/BadgeExhibitionHall.tsx')
  const source = (await readFile(hall, 'utf8')).replace("import './badgeMuseumHall.css'", '')
  const [bundle, css, hallCss, poster, gif] = await Promise.all([
    buildFixtureBundle(entry, new Map([[hall, source]])), productionCss(), readFile('components/badgeMuseumHall.css', 'utf8'),
    sharp({ create: { width: 24, height: 24, channels: 4, background: '#dd2222' } }).png().toBuffer(),
    sharp(Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]), { raw: { width: 1, height: 2, channels: 4, pageHeight: 1 } })
      .gif({ delay: [300, 300], loop: 0, dither: 0, keepDuplicateFrames: true }).toBuffer(),
  ])
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 800 }, reducedMotion: 'no-preference' })
    await serveShell(context, css + '\n' + bundle.css + '\n' + hallCss)
    const grants: string[] = [], images: string[] = [], posters: string[] = []
    let adminGrants = 0
    await context.route('**/api/admin/badges/hidden-admin-fixture/motion', route => {
      adminGrants++
      return route.fulfill({ json: { url: 'https://motion-qa.test/hidden-admin-fixture.gif' } })
    })
    await context.route('**/asset-poster.png', route => {
      posters.push(route.request().url())
      return route.fulfill({ body: poster, contentType: 'image/png' })
    })
    await context.route('**/api/badges/*/motion', route => {
      const id = new URL(route.request().url()).pathname.split('/')[3]
      grants.push(id)
      return route.fulfill({ json: { url: 'https://motion-qa.test/' + id + '.gif' } })
    })
    await context.route(/^https:\/\/motion-qa\.test\/[^/]+\.gif\?playback=/, route => {
      images.push(new URL(route.request().url()).pathname)
      return route.fulfill({ body: gif, contentType: 'image/gif' })
    })
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({ content: bundle.js })
    const cards = page.locator('.badge-museum-item')
    await cards.last().waitFor()
    await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLImageElement>('.badge-museum-item img'))
      .some(img => img.complete && img.naturalWidth > 0))
    assert.ok(posters.length > 0)
    assert.deepEqual(grants, [])
    assert.deepEqual(images, [])
    await cards.filter({ hasText: 'Museum 0' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.waitFor()
    assert.equal(await dialog.locator('[data-badge-museum-motion]').count(), 0)
    await dialog.getByRole('button', { name: /关闭/ }).click()
    await cards.filter({ hasText: 'Museum 3' }).click()
    await dialog.waitFor()
    assert.equal(await dialog.locator('[data-badge-museum-motion]').count(), 0)
    await dialog.getByRole('button', { name: /关闭/ }).click()
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await cards.getByText('Museum 1', { exact: true }).click()
    await dialog.waitFor()
    assert.deepEqual(grants, [])
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const motion = dialog.locator('[data-badge-museum-motion]')
    await motion.waitFor()
    assert.equal(await motion.count(), 1)
    const foil = dialog.locator('[data-badge-museum-motion-foil]')
    await foil.waitFor()
    assert.equal(await foil.getAttribute('src'), await motion.getAttribute('src'), 'foil uses the same animated image, not its still poster')
    assert.equal(await foil.getAttribute('aria-hidden'), 'true')
    assert.notEqual(await foil.evaluate(el => getComputedStyle(el).maskImage), 'none')
    const card = dialog.getByRole('group', { name: /浮雕收藏卡/ })
    await card.press('ArrowRight')
    await card.press('ArrowRight')
    await page.waitForFunction(() => {
      const shine = document.querySelector('[data-badge-museum-motion-foil]')
      return shine && Number(getComputedStyle(shine).opacity) > 0.22
    })
    // Check real rendered pixels while the foil overlay is still present.
    const box = await motion.boundingBox()
    assert.ok(box)
    const clip = { x: Math.round(box.x + box.width / 2) - 2, y: Math.round(box.y + box.height / 2) - 2, width: 4, height: 4 }
    const seen = new Set<string>()
    for (let attempt = 0; attempt < 20 && seen.size < 2; attempt++) {
      const pixels = await sharp(await page.screenshot({ clip })).removeAlpha().raw().toBuffer()
      let red = 0, green = 0
      for (let i = 0; i < pixels.length; i += 3) { red += pixels[i]; green += pixels[i + 1] }
      if (red > green + 300) seen.add('red')
      if (green > red + 300) seen.add('green')
      if (seen.size < 2) await page.waitForTimeout(45)
    }
    assert.deepEqual([...seen].sort(), ['green', 'red'])
    assert.deepEqual(grants, ['asset-1'])
    assert.deepEqual(images, ['/asset-1.gif'])
    const firstPlaybackUrl = await motion.getAttribute('src')
    await dialog.getByRole('button', { name: /关闭/ }).click()
    assert.equal(await page.locator('[data-badge-museum-motion]').count(), 0)
    await cards.getByText('Museum 1', { exact: true }).click()
    await motion.waitFor()
    assert.notEqual(await motion.getAttribute('src'), firstPlaybackUrl)
    assert.equal(await foil.getAttribute('src'), await motion.getAttribute('src'))
    assert.deepEqual(grants, ['asset-1', 'asset-1'])
    assert.deepEqual(images, ['/asset-1.gif', '/asset-1.gif'])
    await dialog.getByRole('button', { name: /关闭/ }).click()
    await page.getByRole('button', { name: 'Admin preview test' }).click()
    const adminMotion = page.locator('[data-badge-museum-motion]')
    const adminFoil = page.locator('[data-badge-museum-motion-foil]')
    await adminFoil.waitFor()
    assert.equal(await adminMotion.getAttribute('src'), await adminFoil.getAttribute('src'))
    assert.equal(adminGrants, 1)
    assert.deepEqual(grants, ['asset-1', 'asset-1'])
  } finally {
    await browser.close()
  }
})
