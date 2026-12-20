import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { BadgeGifArtworkAdmin } from './app/admin/badges/BadgeGifArtworkAdmin'
  createRoot(document.getElementById('root')).render(<BadgeGifArtworkAdmin badgeId="fixture" onApplied={poster => { document.body.dataset.poster = poster }} />)
`

test('GIF admin sends exact source and only replaces artwork after explicit verified selection', {
  skip: process.env.BADGE_MUSEUM_ORIGINAL_GIF_QA !== '1', timeout: 90_000,
}, async () => {
  const [bundle, css, gif] = await Promise.all([
    buildFixtureBundle(entry), productionCss(),
    sharp(Buffer.from([250, 0, 0, 255, 0, 250, 0, 255]), { raw: { width: 1, height: 2, channels: 4, pageHeight: 1 } })
      .gif({ delay: [30, 70], loop: 1, keepDuplicateFrames: true }).toBuffer(),
  ])
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 700 } })
    await serveShell(context, css + '\n' + bundle.css)
    const id = '1743b23b-5046-4435-9329-70a2d1e69029'
    const obsoleteId = '1743b23b-5046-4435-9329-70a2d1e69030'
    const revision = '2026-12-19T00:00:00.000Z'
    let queued = false
    let attached = 0
    const poster = 'https://poster.example.invalid/verified.webp'
    await context.route('**/api/admin/badges/motion?badgeId=fixture', route => {
      const req = route.request()
      if (req.method() === 'POST') {
        assert.equal(req.headers()['content-type'], 'image/gif')
        assert.deepEqual(req.postDataBuffer(), gif)
        queued = true
        return route.fulfill({ status: 202, json: { assetId: id, state: 'QUEUED' } })
      }
      return route.fulfill({ json: { jobs: queued ? [{ id, state: 'READY', sourceBytes: gif.byteLength,
        displayBytes: gif.byteLength, width: 1, height: 1, frameCount: 2, durationCs: 10, metBytesTarget: false }, { id: obsoleteId, state: 'READY', sourceBytes: 42,
        displayBytes: 42, width: 1, height: 1, frameCount: 2, durationCs: 10, metBytesTarget: true }] : [] } })
    })
    await context.route('**/api/admin/badges/fixture/motion*', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { revision, assetId: null } })
      const params = new URL(route.request().url()).searchParams
      assert.deepEqual([params.get('assetId'), params.get('revision')], [id, revision])
      attached++
      return route.fulfill({ json: { code: 'ATTACHED', iconUrl: poster, revision } })
    })
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({ content: bundle.js })
    await page.getByText('动态 GIF 勋章', { exact: true }).click()
    await page.getByLabel('添加勋章 GIF').setInputFiles({ name: 'synthetic.gif', mimeType: 'image/gif', buffer: gif })
    await page.getByText(/已通过原画质验证/).waitFor()
    assert.equal(await page.getByRole('button', { name: '用此动图替换当前素材' }).count(), 1)
    assert.equal(attached, 0)
    assert.equal(await page.evaluate(() => document.body.dataset.poster), undefined)
    await page.getByRole('button', { name: '用此动图替换当前素材' }).click()
    await page.getByRole('button', { name: '当前动图' }).waitFor()
    assert.equal(attached, 1)
    assert.equal(await page.evaluate(() => document.body.dataset.poster), poster)
  } finally {
    await browser.close()
  }
})
