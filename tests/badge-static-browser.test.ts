import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
import { createRoot } from 'react-dom/client'
import { UserDisplayName } from './components/UserDisplayName'
const badgesFor = (user) => Array.from({ length: 24 }, (_, i) => ({
  id: 'badge-' + user + '-' + i, position: i, name: 'Badge ' + i,
  imageUrl: 'https://media.ecfc.fans/media/badges/author-' + user + '/badge-' + i + '.webp',
  effectType: i % 2 ? 'SHINE' : 'SPARKLE', nicknameEffect: 'GOLD',
  nicknameColor: null, nicknameGradientStart: null, nicknameGradientEnd: null,
}))
const mode = window.__fixtureMode
const count = window.__fixtureCount
createRoot(document.getElementById('root')).render(<main style={{maxWidth: 420}}>
  {Array.from({length:count}, (_, index) => <article key={index} style={{height:44}}>
    <UserDisplayName name={'Fixture author ' + index} badges={badgesFor(index % 5)} compact maxDisplay={4}
      badgePresentation={mode === 'summary' ? 'summary' : undefined} />
  </article>)}
</main>)
`

test('social badge DOM and animations in 50/100-row Chromium and mobile WebKit fixtures', { skip: process.env.BADGE_STATIC_BROWSER_QA !== '1', timeout: 60000 }, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')
  for (const [name, engine, width] of [['Chromium', chromium, 1280], ['WebKit simulated mobile', webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      for (const rows of [50, 100]) {
        const metrics = []
        for (const mode of ['original', 'summary']) {
          const context = await browser.newContext({ viewport: { width, height: 780 }, hasTouch: width < 400 })
          try {
            await serveShell(context, css)
            const downloads = new Set<string>()
            const tracker = async (route: import('playwright').Route) => {
              downloads.add(route.request().url())
              await route.fulfill({ contentType: 'image/png', body: png, headers: {'Cache-Control': 'public, max-age=100'} })
            }
            await context.route('https://media.ecfc.fans/**', tracker)
            await context.route('http://post-qa.test/api/badge-static?*', tracker)
            const page = await context.newPage()
            await page.goto('http://post-qa.test/')
            await page.evaluate(({mode, rows}) => {
              Object.assign(window, { __fixtureMode: mode, __fixtureCount: rows })
            }, {mode, rows})
            const renderStart = Date.now()
            await page.addScriptTag({ content: bundle.js })
            await page.locator('article').nth(rows - 1).waitFor()
            const readyMs = Date.now() - renderStart
            await page.waitForFunction(() => [...document.images].some(image => image.complete && image.naturalWidth > 0))
            const values = await page.evaluate(async () => {
              const scope = document.querySelector('main')!
              const frames: number[] = []
              for (let i = 0; i < 8; i++) {
                window.scrollTo(0, i * 350)
                frames.push(await new Promise<number>(resolve => requestAnimationFrame(resolve)))
              }
              return {
                nodes: scope.querySelectorAll('*').length,
                images: scope.querySelectorAll('img').length,
                animations: scope.getAnimations({ subtree: true }).length,
                badgeSlots: scope.querySelectorAll('.user-display-badge').length,
                nonStaticAssets: [...scope.querySelectorAll('img')].filter(img => !img.getAttribute('src')?.startsWith('/api/badge-static?')).length,
                framedMs: frames[frames.length-1] - frames[0],
              }
            })
            metrics.push({ ...values, requests: downloads.size, readyMs })
          } finally {
            await context.close()
          }
        }
        const [old, next] = metrics
        assert.equal(old.badgeSlots, rows * 4)
        assert.ok(old.animations > 0)
        assert.equal(next.badgeSlots, rows)
        assert.equal(next.images, rows)
        assert.equal(next.animations, 0)
        assert.equal(next.nonStaticAssets, 0)
        assert.ok(next.requests > 0 && next.requests <= 5)
        assert.ok(old.requests > next.requests)
        assert.ok(next.nodes < old.nodes)
        console.log(JSON.stringify({ fixture: name, rows, baseline: old, summary: next }))
      }
    } finally {
      await browser.close()
    }
  }
})
