import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const titles = [
  '晚风有信', '不如我们从头来过', '葡萄成熟时', '无尽冬日', '全世界失眠', '最后派对',
  '下一场演唱会', '今天吃什么？', '老头你没有自己的演唱会吗？', '一场蓝色的雨',
  'In a quieter light', 'Days Without a Map', '给未来的我 · Side B', '把今天收进唱片里 🎙️',
  '回程的車窗外是連下三天的雨，微亮的街道和留到最後一首歌的朋友。',
]

const galleryEntry = [
  "import { createRoot } from 'react-dom/client'",
  "import { ArtisticTextPostCover } from './components/ArtisticTextPostCover'",
  "import { TEXT_COVER_V2, textCoverForPost } from './lib/text-post-artistic-cover'",
  "const ids = new Map()",
  "for(let i=0;ids.size<30 && i<3000;i++){ const id='music-history-'+i; const [slot]=textCoverForPost(id); if(!ids.has(slot)) ids.set(slot,id) }",
  "const titles = " + JSON.stringify(titles),
  "createRoot(document.getElementById('root')).render(<main className='music-qa-gallery'>" +
  "{TEXT_COVER_V2.map(([slot,family],i)=><section key={slot} data-qa-family={family}><ArtisticTextPostCover postId={ids.get(slot)} title={titles[i % titles.length]} publishedAt='2026-12-06T17:24:00Z' priority /></section>)}</main>)",
].join('\n')

test('real cover component renders 30 stable, accessible music designs without altering the gallery card size', {
  skip: process.env.MUSIC_COVER_QA !== '1', timeout: 120000,
}, async () => {
  const out = process.env.MUSIC_COVER_EVIDENCE
  if (out) await mkdir(out, { recursive: true })
  const bundle = await buildFixtureBundle(galleryEntry)
  const css = await productionCss()
  const fixtureCss = '.music-qa-gallery{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:12px;padding:20px;max-width:1400px;margin:auto}.music-qa-gallery section{min-width:0}@media(max-width:600px){.music-qa-gallery{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:9px}}'
  for (const [engine, width, theme] of [[chromium, 1440, 'light'], [chromium, 390, 'midnight'], [webkit, 390, 'light']] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: {width,height:900} })
      await serveShell(context, css + '\n' + bundle.css + fixtureCss)
      const page = await context.newPage()
      await page.route('**/text-covers/v2/*.svg', async (route) => {
        const name = new URL(route.request().url()).pathname.split('/').at(-1)!
        assert.match(name, /^[a-z-]+\.svg$/)
        return route.fulfill({contentType:'image/svg+xml',body:await readFile(join('public/text-covers/v2',name))})
      })
      await page.goto('http://post-qa.test/')
      await page.evaluate((value) => { document.documentElement.dataset.theme = value }, theme)
      await page.addScriptTag({ content:bundle.js })
      const cards = page.locator('.art-post-cover')
      await cards.nth(29).waitFor()
      await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete && image.naturalWidth === 360))
      const measured = await cards.evaluateAll((nodes) => nodes.map((node) => {
        const cover = node.getBoundingClientRect()
        const title = node.querySelector('.art-post-cover-title')!.getBoundingClientRect()
        const brand = node.querySelector('.art-post-cover-brand')!.getBoundingClientRect()
        const date = node.querySelector('.art-post-cover-date')!.getBoundingClientRect()
        return {
          id: node.getAttribute('data-template'),
          ratio: cover.width/cover.height,
          safe: title.top >= brand.bottom - .5 && title.bottom <= date.top + .5 && title.width <= cover.width,
          text: [node.querySelector('.art-post-cover-brand')!.textContent, node.querySelector('.art-post-cover-title')!.textContent, node.querySelector('.art-post-cover-date')!.textContent],
        }
      }))
      assert.equal(new Set(measured.map(({ id }) => id)).size, 30)
      assert.ok(measured.every(({ratio}) => Math.abs(ratio - .75) < .002))
      assert.deepEqual(measured.filter(({safe})=>!safe).map(({id})=>id), [])
      assert.deepEqual(measured.map(({text})=>text), Array.from({length:30},(_,i)=>['私家E院ECFC',titles[i%titles.length],'2026.12.07']))
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      if (out) {
        await page.screenshot({ path:join(out, 'music-gallery-'+engine.name()+'-'+width+'.png'), fullPage:true })
        if (width === 1440) {
          for (const family of ['vinyl','cd','cassette','sleeve','wave','ticket','stylus','score','stage']) {
            await page.evaluate((key) => {
              for (const card of document.querySelectorAll<HTMLElement>('[data-qa-family]')) card.hidden = card.dataset.qaFamily !== key
            }, family)
            await page.locator('.music-qa-gallery').screenshot({ path: join(out, 'series-' + family + '.png') })
          }
        }
      }
      await context.close()
    } finally { await browser.close() }
  }
  if (out && process.env.MUSIC_COVER_COMPARE === '1') {
    const component = 'components/ArtisticTextPostCover.tsx'
    const source = (await readFile(component, 'utf8'))
      .replace('TEXT_COVER_VERSION, ', '')
      .replace('type ArtisticTextPostCoverProps', 'const TEXT_COVER_VERSION = 1\n\ntype ArtisticTextPostCoverProps')
      .replace('textCoverForPost(postId)', 'textCoverForPost(postId, 1)')
    const previous = await buildFixtureBundle(galleryEntry, new Map([[resolve(component), source]]))
    const browser = await chromium.launch()
    try {
      const context = await browser.newContext({ viewport: {width:1440,height:900} })
      await serveShell(context, css + '\n' + previous.css + fixtureCss)
      const page = await context.newPage()
      await page.route('**/text-covers/v1/*.svg', async (route) => {
        const name = new URL(route.request().url()).pathname.split('/').at(-1)!
        assert.match(name, /^[a-z-]+\.svg$/)
        return route.fulfill({contentType:'image/svg+xml',body:await readFile(join('public/text-covers/v1',name))})
      })
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content:previous.js })
      await page.locator('.art-post-cover[data-art-version="1"]').nth(29).waitFor()
      await page.waitForFunction(() => Array.from(document.images).every((image) => image.complete && image.naturalWidth > 0))
      await page.screenshot({ path:join(out,'music-gallery-before-same-titles.png'),fullPage:true })
      await context.close()
    } finally { await browser.close() }
  }

})
