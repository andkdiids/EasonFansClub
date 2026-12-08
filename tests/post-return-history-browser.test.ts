import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import test from 'node:test'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'
import type { ForumDiscoveryPost, ForumDiscoveryResponse } from '../lib/forum-discovery'

const routeStub = `
import { useMemo, useSyncExternalStore } from 'react'
const subscribe = (fn) => {
  window.addEventListener('popstate', fn)
  window.addEventListener('fixture:navigate', fn)
  return () => { window.removeEventListener('popstate', fn); window.removeEventListener('fixture:navigate', fn) }
}
const getUrl = () => location.pathname + location.search
const navigate = (method, href) => {
  history[method]({}, '', href)
  window.scrollTo(0, 0)
  window.dispatchEvent(new Event('fixture:navigate'))
}
export const useFixtureUrl = () => useSyncExternalStore(subscribe, getUrl, getUrl)
export const usePathname = () => new URL(useFixtureUrl(), location.origin).pathname
export const useSearchParams = () => {
  const input = useFixtureUrl()
  return useMemo(() => new URL(input, location.origin).searchParams, [input])
}
export const useRouter = () => useMemo(() => ({
  push: (href) => navigate('pushState', href),
  replace: (href) => navigate('replaceState', href),
  back: () => history.back(), refresh: () => {}, prefetch: () => {},
}), [])
`

const entry = `
  import { createRoot } from 'react-dom/client'
  import { usePathname, useRouter } from 'next/navigation'
  import { ForumDiscoveryHome } from './components/ForumDiscoveryHome'
  import { ForumDiscoveryDetailTopbar } from './components/ForumDiscoveryDetailTopbar'
  import { PostReturnBoundary } from './components/PostReturnBoundary'
  function Page() {
    const path = usePathname()
    const router = useRouter()
    const detail = path.startsWith('/posts/')
    return <><PostReturnBoundary viewerScope="viewer:post-return-test" /><div className="app-page-content">
      {detail ? <main data-detail style={{minHeight: '155vh'}}>
        <ForumDiscoveryDetailTopbar backHref="/forum?sort=latest" />
        <button type="button" onClick={() => router.push('/forum?sort=latest')}>主动打开广场</button>
      </main> : <ForumDiscoveryHome viewerScope="viewer:post-return-test" />}
    </div></>
  }
  history.replaceState({}, '', '/forum?sort=latest')
  history.scrollRestoration = 'manual'
  createRoot(document.getElementById('root')).render(<Page />)
`

const date = '2026-12-04T04:00:00.000Z'
const posts: ForumDiscoveryPost[] = Array.from({ length: 32 }, (_, i) => ({
  id: 'return-' + i, title: 'Anchor row ' + i, contentPreview: '', contentImages: [], ipRegion: null,
  viewCount: 2, likeCount: 0, favoriteCount: 0, replyCount: 0, isPinned: false, isFeatured: false,
  createdAt: date, publishedAt: date, updatedAt: date, expiresAt: null, topics: [], likedByMe: false,
  favoritedByMe: false, media: [], sticker: null,
  mediaSummary: { imageCount: 0, gifCount: 0, videoCount: 0 },
  board: { name: 'E院广场', slug: 'forum' },
  author: { id: 'user-' + i, uid: i + 101, nickname: '样例', displayName: 'E院院友', avatarUrl: null, level: 1 },
  isArtisticTextCover: true, cover: null,
}))

test('warm post return preserves exact masonry anchor, pages, filter and native Back', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry, new Map([[resolve('tests/fixtures/next-navigation-stub.ts'), routeStub]]))
  const css = await productionCss()
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const evidenceDir = process.env.ECFC_QA_EVIDENCE
      const context = await browser.newContext({ ...(evidenceDir ? {recordVideo:{dir:evidenceDir}} : {}), viewport: { width, height: 730 } })
      await serveShell(context, css + '\n' + bundle.css)
      let calls = 0
      await context.route('**/api/forum/discover', async (request) => {
        calls++
        if (calls > 2) await new Promise(resolve => setTimeout(resolve, 950))
        const second = Boolean(request.request().postDataJSON().cursor)
        const payload: ForumDiscoveryResponse = {
          mode: 'latest', posts: posts.slice(second ? 16 : 0, second ? 32 : 16), boards: [],
          selectedBoard: null, trendingTopics: [], permissions: { canCreatePost: false, canCreateAnnouncement: false },
          nextCursor: second ? null : 'second-page', hasMore: !second, feedSeed: 'fixture-seed',
        }
        await request.fulfill({ json: payload })
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      await page.getByRole('heading', { name: 'Anchor row 15', exact: true }).waitFor()
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const anchor = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Anchor row 25', exact: true }) })
      await anchor.waitFor()
      if (evidenceDir) { await anchor.scrollIntoViewIfNeeded(); await page.screenshot({path:join(evidenceDir,'forum-return-'+engine.name()+'-'+width+'.png')}) }
      await page.evaluate(() => {
        document.addEventListener('click', (event) => {
          if (!(event.target instanceof Element)) return
          const card = event.target.closest('article')
          if (card) document.documentElement.dataset.testAnchorTop = String(card.getBoundingClientRect().top)
        }, true)
      })
      const firstOrder = await page.locator('article h2').allTextContents()
      assert.equal(firstOrder.length, 32)
      assert.equal(calls, 2)
      // Simulate a slow desktop browsing session and a long read without
      // changing timers, browser history or the real feed/detail components.
      const advanceReadClock = () => page.evaluate(() => {
        const oldNow = Date.now
        Date.now = () => oldNow() + 3 * 60_000
      })
      for (const viaHeader of [true, false, null]) {
        if (viaHeader === true) await advanceReadClock()
        if (viaHeader !== null) await page.evaluate(`(() => {
          const root = document.documentElement
          delete root.dataset.firstReturnScroll
          const recordPaint = () => {
            if (location.pathname !== '/forum' || document.querySelector('[data-detail]') ||
              document.querySelector('[data-post-return-pending]')) return requestAnimationFrame(recordPaint)
            root.dataset.firstReturnScroll = String(window.scrollY)
          }
          window.addEventListener('popstate', () => requestAnimationFrame(recordPaint), { once: true })
        })()`)
        const link = anchor.locator('a.forum-discovery-card-link')
        await anchor.evaluate((element) => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - 120, behavior: 'instant' }))
        await link.click({ position: { x: 20, y: 20 } })
        const start = Number(await page.locator('html').getAttribute('data-test-anchor-top'))
        await page.locator('[data-detail]').waitFor()
        if (viaHeader === true) {
          await advanceReadClock()
          await page.getByRole('button', { name: '返回上一页' }).click()
        }
        else if (viaHeader === false) await page.goBack()
        else {
          await page.getByRole('button', { name: '主动打开广场' }).click()
          await page.getByRole('heading', { name: 'Anchor row 0', exact: true }).waitFor()
          assert.ok(await page.evaluate(() => window.scrollY < 5), 'explicit feed nav still starts at the top')
          continue
        }
        await anchor.waitFor()
        await page.waitForFunction(() => location.pathname === '/forum' && location.search === '?sort=latest')
        if (viaHeader !== null) await anchor.evaluate((element) => {
          return new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => { element.getBoundingClientRect(); resolve() })))
        })
        const top = await anchor.evaluate((element) => element.getBoundingClientRect().top)
        assert.ok(Math.abs(top - start) <= 2, 'returned article remains at the same viewport offset: ' + JSON.stringify({ engine: engine.name(), viaHeader, start, top }))
        if (viaHeader !== null) {
          await page.waitForFunction(() => document.documentElement.dataset.firstReturnScroll !== undefined)
          assert.ok(Number(await page.locator('html').getAttribute('data-first-return-scroll')) > 300, 'first visible return frame does not show the top of the feed')
        }
        if (viaHeader === false) {
          await page.goForward()
          await page.locator('[data-detail]').waitFor()
          await page.goBack()
          await anchor.waitFor()
          await anchor.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
          assert.ok(Math.abs(await anchor.evaluate(element => element.getBoundingClientRect().top) - start) <= 2,
            'native forward and second Back keep the original anchor')
        }
        assert.deepEqual(await page.locator('article h2').allTextContents(), firstOrder)
        assert.equal(calls, 2)
      }
      await context.close()
    } finally { await browser.close() }
  }
})
