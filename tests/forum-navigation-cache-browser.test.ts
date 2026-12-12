import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { ForumDiscoveryHome } from './components/ForumDiscoveryHome'
  const root = createRoot(document.getElementById('root'))
  window.__render = (scope) => root.render(scope ? <ForumDiscoveryHome key={scope} viewerScope={scope} /> : <div data-away />)
  window.__ready = true
`

test('forum warm back skips repeat calls without keeping other accounts or persisted rows', {
  skip: process.env.PROFILE_QA !== '1',
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const output = process.env.WEB_CACHE_QA_VIDEO_OUTPUT
      if (output) await mkdir(output, { recursive: true })
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        ...(output ? { recordVideo: { dir: output, size: { width, height: 844 } } } : {}),
      })
      await serveShell(context, css + '\n' + bundle.css)
      const page = await context.newPage()
      let apiCalls = 0
      let incoming = 'ACCOUNT_A_BOARD'
      await page.route('**/api/forum/discover', async (route) => {
        apiCalls++
        await new Promise((resolve) => setTimeout(resolve, 170))
        await route.fulfill({ json: {
          posts: [], boards: [{ id: 'test', slug: 'sandbox', name: incoming, count: 1 }], trendingTopics: [],
          permissions: { canCreatePost: false, canCreateAnnouncement: false }, nextCursor: null, hasMore: false,
          feedSeed: 'server-fixture',
        } })
      })
      await page.goto('http://post-qa.test/')
      await page.evaluate(() => sessionStorage.setItem('forum-discovery-session:/', '{"posts":[{"title":"STALE_LEGACY"}],"boards":[]}'))
      await page.addScriptTag({ content: bundle.js })
      const start = async (scope: string, expectedText: string) => {
        const time = performance.now()
        await page.evaluate((viewer) => (window as unknown as { __render: (id: string) => void }).__render(viewer), scope)
        await page.getByText(expectedText, { exact: true }).first().waitFor({ state: 'attached' })
        return Math.round(performance.now() - time)
      }
      const coldMs = await start('viewer:alpha', 'ACCOUNT_A_BOARD')
      assert.equal(apiCalls, 1)
      assert.equal(await page.evaluate(() => sessionStorage.getItem('forum-discovery-session:/')), null)
      await page.evaluate(() => (window as unknown as { __render: (id: null) => void }).__render(null))
      await page.locator('[data-away]').waitFor({ state: 'attached' })
      const backMs = await start('viewer:alpha', 'ACCOUNT_A_BOARD')
      assert.equal(apiCalls, 1, 'warm back does not make another network request')
      if (output) {
        await page.screenshot({ path: join(output, 'forum-return-' + engine.name() + '-' + width + '.png') })
        await page.waitForTimeout(500)
      }
      incoming = 'ACCOUNT_B_BOARD'
      await start('viewer:beta', incoming)
      assert.equal(apiCalls, 2, 'different account reads the server independently')
      assert.equal(await page.getByText('ACCOUNT_A_BOARD', { exact: true }).count(), 0)
      assert.equal(await page.getByText('STALE_LEGACY', { exact: true }).count(), 0)
      console.log(JSON.stringify({ engine: engine.name(), width, syntheticOriginLatencyMs: 170, coldMs, backMs, coldApiCalls: 1, warmApiCalls: 0 }))
      const video = page.video()
      await context.close()
      if (output) await video?.saveAs(join(output, 'forum-return-' + engine.name() + '-' + width + '.webm'))
    } finally { await browser.close() }
  }
})

const baselineCommit = process.env.WEB_CACHE_COMPARE_BASELINE

test('measure base and candidate on the same browser, viewport and fixed read latency', {
  skip: !baselineCommit, timeout: 120000,
}, async () => {
  assert.match(baselineCommit!, /^[0-9a-f]{40}$/)
  const overrides = new Map([
    'components/ForumDiscoveryHome.tsx',
    'lib/forum-discovery-session.ts',
  ].map((path) => [resolve(path), execFileSync('git', ['show', baselineCommit + ':' + path], { encoding: 'utf8' })]))
  const builds = await Promise.all([buildFixtureBundle(entry, overrides), buildFixtureBundle(entry)])
  const css = await productionCss()
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      for (const [i, bundle] of builds.entries()) {
        const context = await browser.newContext({ viewport: {width, height:844} })
        await serveShell(context, css + '\n' + bundle.css)
        let requests = 0
        let bytes = 0
        const data = JSON.stringify({
          posts: [], boards: [{ id: 'test', slug: 'sandbox', name: 'CACHE_PERFORMANCE_SAMPLE', count: 1 }], trendingTopics: [],
          permissions: { canCreatePost: false, canCreateAnnouncement: false }, nextCursor: null, hasMore: false, feedSeed: 'server-fixture',
        })
        await context.route('**/api/forum/discover', async route => {
          requests++
          await new Promise(resolve => setTimeout(resolve, 170))
          bytes += Buffer.byteLength(data)
          await route.fulfill({ contentType: 'application/json', body: data })
        })
        const page = await context.newPage()
        const output = []
        async function enter() {
          const time = performance.now()
          const before = { requests, bytes }
          await page.evaluate(() => (window as unknown as { __render: (id: string) => void }).__render('viewer:alpha'))
          await page.getByText('CACHE_PERFORMANCE_SAMPLE', { exact: true }).first().waitFor({ state: 'attached' })
          return { ms: Math.round(performance.now() - time), apiRequests: requests - before.requests, responsePayloadBytes: bytes - before.bytes }
        }
        async function away() {
          await page.evaluate(() => (window as unknown as { __render: (id: null) => void }).__render(null))
          await page.locator('[data-away]').waitFor({ state: 'attached' })
        }
        for (let repeat = 0; repeat < 3; repeat++) {
          await page.goto('http://post-qa.test/')
          await page.evaluate(() => sessionStorage.clear())
          await page.addScriptTag({content:bundle.js})
          const cold = await enter()
          await away()
          const back = await enter()
          await page.reload()
          await page.addScriptTag({content:bundle.js})
          const reload = await enter()
          output.push({ cold, back, reload })
        }
        console.log(JSON.stringify({ comparison: i ? 'candidate' : 'base', engine: engine.name(), width, syntheticOriginLatencyMs: 170, runs: output }))
        await context.close()
      }
    } finally { await browser.close() }
  }
})

test('forum recovers an interrupted fresh read after the browser reconnects', {
  skip: process.env.PROFILE_QA !== '1', timeout: 30_000,
}, async () => {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext()
    await serveShell(context, '')
    const { js } = await buildFixtureBundle(entry)
    const page = await context.newPage()
    let attempts = 0
    await page.route('**/api/forum/discover', async route => {
      if (++attempts === 1) return route.abort('internetdisconnected')
      return route.fulfill({json:{
        posts: [], boards: [{ id:'network',slug:'network',name:'RECOVERED_BOARD',count:0 }], trendingTopics: [],
        permissions: {canCreatePost:false,canCreateAnnouncement:false}, nextCursor:null,hasMore:false,feedSeed:'recovery-fixture',
      }})
    })
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content:js})
    await context.setOffline(true)
    await page.evaluate(() => (window as unknown as { __render: (id: string) => void }).__render('viewer:recovery'))
    await page.getByRole('button', {name:'重试',exact:true}).waitFor()
    await context.setOffline(false)
    await page.getByText('RECOVERED_BOARD', {exact:true}).first().waitFor()
    assert.equal(attempts, 2)
    await context.close()
  } finally { await browser.close() }
})
