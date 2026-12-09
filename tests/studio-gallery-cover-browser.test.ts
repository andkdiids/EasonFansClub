import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

const entry = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { StudioProjectCover } from './components/studio/StudioProjectCover';
const cover = (title, physical, thumbnail) => <article><h2>{title}</h2><div className="card"><StudioProjectCover project={{toolSlug:'beads', physicalCoverImage:physical, thumbnailUrl:thumbnail}} alt={title} imageClassName="image" patternClassName="placeholder" patternCellClassName="cell" /></div></article>;
function Gallery(){
  const [version, setVersion] = useState('/broken-thumbnail.png');
  return <><h1>贝多芬与我 · 作品广场</h1><div className="grid">
    {cover('横版作品',null,'/landscape.svg')}
    {cover('竖版作品',null,'/portrait.svg')}
    {cover('真实实物封面','/photo.svg','/portrait.svg')}
    {cover('实物封面失败','/broken-photo.png','/portrait.svg')}
    {cover('保存新版',null,version)}
    {cover('缺少原图',null,null)}
  </div><button id="save" onClick={()=>setVersion('/new.svg')}>保存新版</button></>
}
createRoot(document.getElementById('root')).render(<Gallery />);
`

test('uses the work-specific preview, falls back in order, then retries a new version', { skip: process.env.STUDIO_COVER_QA !== '1', timeout: 120_000 }, async () => {
  const baseline = process.env.STUDIO_COVER_QA_BASELINE_SOURCE
  const bundle = await buildFixtureBundle(entry, baseline ? new Map([[resolve('components/studio/StudioProjectCover.tsx'), await readFile(baseline, 'utf8')]]) : undefined)
  const output = process.env.STUDIO_COVER_QA_OUTPUT
  if (output) await mkdir(output, { recursive: true })
  for (const [name, provider, width, dark] of [['desktop', chromium, 1280, false], ['mobile', webkit, 390, true]] as const) {
    const browser = await provider.launch()
    const context = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: dark ? 'dark' : 'light' })
    try {
      await serveShell(context, '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(155px,100%),1fr));gap:12px}.card{aspect-ratio:1;background:#bfc2ca}.image{width:100%;height:100%;object-fit:cover}.placeholder{display:grid;grid-template-columns:repeat(10,1fr);height:100%;background:#dfdfe8}.cell:nth-child(3n){background:#b2bee1}body{padding:18px;color-scheme:light dark}')
      const page = await context.newPage()
      await page.route('**/*.svg', async (route) => {
        const address = new URL(route.request().url()).pathname
        const w = address === '/landscape.svg' ? 48 : 20
        const h = address === '/landscape.svg' ? 20 : 48
        return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '" viewBox="0 0 ' + w + ' ' + h + '"><path fill="' + (address === '/landscape.svg' ? 'navy' : 'red') + '" d="M0 0h' + w + 'v' + h + 'H0z"/><path fill="#fff" d="M0 0h4v4H0z"/></svg>' })
      })
      await page.route('**/broken-*.png', (route) => route.fulfill({ status: 404 }))
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      if (baseline) {
        await page.getByRole('heading', { name: '横版作品' }).waitFor()
        assert.equal(await page.getByRole('img', { name: '横版作品' }).count(), 0)
        assert.equal(await page.getByRole('img', { name: '竖版作品' }).count(), 0)
        assert.equal(await page.locator('article').filter({ hasText: '横版作品' }).locator('.placeholder').count(), 1)
        assert.equal(await page.locator('article').filter({ hasText: '竖版作品' }).locator('.placeholder').count(), 1)
        if (output) await page.screenshot({ path: join(output, 'studio-cover-before-' + name + '.png'), fullPage: true })
        continue
      }
      await page.getByRole('img', { name: '横版作品' }).waitFor()
      await page.waitForFunction(() => Array.from(document.querySelectorAll('img')).filter((element) => element.complete && element.naturalWidth > 0).length === 4)
      const images = await page.locator('img').evaluateAll((nodes) => nodes.map((node) => {
        const image = node as HTMLImageElement
        const style = getComputedStyle(image)
        return { src: image.getAttribute('src'), alt: image.alt, ratio: image.naturalWidth / image.naturalHeight, fit: style.objectFit, rendering: style.imageRendering, loading: image.loading }
      }))
      assert.deepEqual(images.map(({ src }) => src), ['/landscape.svg', '/portrait.svg', '/photo.svg', '/portrait.svg'])
      assert.equal(images[0].ratio, 2.4)
      assert.equal(images[1].ratio, 20 / 48)
      for (const image of images) { assert.equal(image.fit, 'contain'); assert.equal(image.loading, 'lazy') }
      assert.equal(images[0].rendering, 'pixelated')
      assert.equal(await page.locator('.placeholder').count(), 2)
      await page.getByRole('button', { name: '保存新版' }).click()
      assert.equal(await page.getByRole('img', { name: '保存新版' }).getAttribute('src'), '/new.svg')
      assert.equal(await page.locator('.placeholder').count(), 1)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      if (output) await page.screenshot({ path: join(output, 'studio-cover-after-' + name + '.png'), fullPage: true })
    } finally {
      await context.close()
      await browser.close()
    }
  }
})
