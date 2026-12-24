import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = (enabled: boolean) =>
  'import { createRoot } from "react-dom/client"; import { BadgeAdminManager } from "./app/admin/badges/BadgeAdminManager"; createRoot(document.getElementById("root")).render(<BadgeAdminManager initialBadges={[]} adminKey="synthetic" gifArtworkEnabled={' + enabled + '} />)'

test('new badge selects original GIF locally, uploads only for the returned ID, and requires explicit attach', {
  skip: process.env.BADGE_MUSEUM_ORIGINAL_GIF_QA !== '1', timeout: 120_000,
}, async () => {
  // The shared harness has no CSS output path; inject the actual global workspace CSS in the shell.
  const manager = resolve('app/admin/badges/BadgeAdminManager.tsx')
  const source = (await readFile(manager, 'utf8')).replace("import './badge-workspace.css'", '')
  const overrides = new Map([[manager, source]])
  const workspaceCss = await readFile('app/admin/badges/badge-workspace.css', 'utf8')
  const [bundle, disabledBundle, css, gif] = await Promise.all([
    buildFixtureBundle(entry(true), overrides), buildFixtureBundle(entry(false), overrides), productionCss(),
    sharp(Buffer.from([250, 0, 0, 255, 0, 250, 0, 255]), { raw: { width: 1, height: 2, channels: 4, pageHeight: 1 } })
      .gif({ delay: [30, 70], loop: 1, keepDuplicateFrames: true }).toBuffer(),
  ])
  const browser = await chromium.launch()
  const createdId = 'new-badge-fixture'
  const assetId = '1743b23b-5046-4435-9329-70a2d1e69029'
  const revision = '2026-12-25T00:00:00.000Z'
  const file = { name: 'synthetic.gif', mimeType: 'image/gif', buffer: gif }
  let createAttempts = 0, uploadAttempts = 0, attached = 0
  let created: Record<string, unknown> | null = null
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
    await serveShell(context, css + '\n' + workspaceCss + '\n' + bundle.css)
    await context.route('**/api/**', async route => {
      const req = route.request(), url = new URL(req.url()), method = req.method()
      if (url.pathname === '/api/admin/badges' && method === 'POST') {
        createAttempts++
        const body = req.postDataJSON()
        assert.equal(body.name, 'Synthetic GIF badge')
        assert.equal(body.imageUrl, null)
        assert.equal(JSON.stringify(body).includes('synthetic.gif'), false)
        if (createAttempts === 1) return route.fulfill({ status: 409, json: { message: 'synthetic-create-rejected' } })
        created = { ...body, id: createdId, code: 'badge-fixture', slug: 'badge-fixture', ownerCount: 0, createdAt: revision }
        return route.fulfill({ status: 201, json: { badge: created } })
      }
      if (url.pathname === '/api/admin/badges/motion') {
        assert.equal(url.searchParams.get('badgeId'), createdId)
        assert.ok(created)
        if (method === 'POST') {
          uploadAttempts++
          assert.equal(req.headers()['content-type'], 'image/gif')
          assert.deepEqual(req.postDataBuffer(), gif)
          if (uploadAttempts === 1) return route.fulfill({ status: 503, json: { code: 'BADGE_GIF_UPLOAD_BUSY' } })
          return route.fulfill({ status: 202, json: { assetId, state: 'QUEUED' } })
        }
        return route.fulfill({ json: { jobs: uploadAttempts > 1 ? [{ id: assetId, state: 'READY', sourceBytes: gif.length, displayBytes: gif.length,
          width: 1, height: 1, frameCount: 2, durationCs: 10, metBytesTarget: true }] : [] } })
      }
      if (url.pathname === '/api/admin/badges/' + createdId + '/motion') {
        if (method === 'GET') return route.fulfill({ json: { revision, assetId: null } })
        assert.deepEqual([url.searchParams.get('assetId'), url.searchParams.get('revision')], [assetId, revision])
        attached++
        return route.fulfill({ json: { code: 'ATTACHED', revision, iconUrl: null } })
      }
      assert.equal(method, 'GET', 'unexpected write: ' + url.pathname)
      return route.fulfill({ json: { badges: created ? [created] : [], series: [], tours: [], activities: [], bindings: [] } })
    })
    const page = await context.newPage()
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('dialog', dialog => void dialog.accept())
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({ content: bundle.js })
    await page.getByRole('button', { name: '新建勋章', exact: true }).click()
    await page.getByLabel('添加勋章 GIF').setInputFiles(file)
    await page.getByText(/synthetic.gif.*保存后上传/).waitFor()
    assert.equal(uploadAttempts, 0)
    await page.getByRole('button', { name: '返回列表' }).click()
    await page.getByRole('button', { name: '新建勋章', exact: true }).click()
    assert.equal(await page.getByText(/synthetic.gif.*保存后上传/).count(), 0)
    await page.getByLabel('勋章名称', { exact: true }).fill('Synthetic GIF badge')
    await page.getByLabel('添加勋章 GIF').setInputFiles(file)
    await page.getByRole('button', { name: '保存勋章' }).click()
    await page.getByText('synthetic-create-rejected').waitFor()
    assert.equal(uploadAttempts, 0)
    await page.getByText(/synthetic.gif.*保存后上传/).waitFor()
    await page.getByRole('button', { name: '保存勋章' }).click()
    await page.getByRole('heading', { name: '编辑勋章' }).waitFor()
    await page.getByRole('button', { name: '重新上传已选 GIF' }).click()
    await page.getByText(/已通过原画质验证/).waitFor()
    assert.equal(createAttempts, 2)
    assert.equal(uploadAttempts, 2)
    assert.equal(attached, 0)
    await page.getByRole('button', { name: '用此动图替换当前素材' }).click()
    await page.getByRole('button', { name: '当前动图' }).waitFor()
    assert.equal(attached, 1)
    assert.deepEqual(errors, [])
    const off = await context.newPage()
    await off.goto('http://post-qa.test/')
    await off.addScriptTag({ content: disabledBundle.js })
    await off.getByRole('button', { name: '新建勋章', exact: true }).click()
    assert.equal(await off.getByLabel('添加勋章 GIF').count(), 0)
  } finally {
    await browser.close()
  }
})
