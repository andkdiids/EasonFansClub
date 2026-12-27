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
const navigate = (method, href, options) => {
  if (window.__rewriteForumSource && method === 'pushState') {
    // Next HistoryUpdater can commit a router patch with
    // preserveCustomHistoryState=false before committing the detail push.
    document.documentElement.dataset.rewrittenForumSource = String(typeof history.state?.__ecfcPostSource === 'number')
    history.replaceState({ __NA: true }, '', location.href)
  }
  history[method](window.__rewriteForumSource ? { __NA: true } : {}, '', href)
  if (!window.__rewriteForumSource || options?.scroll !== false) window.scrollTo(0, 0)
  window.dispatchEvent(new Event('fixture:navigate'))
}
export const useFixtureUrl = () => useSyncExternalStore(subscribe, getUrl, getUrl)
export const usePathname = () => new URL(useFixtureUrl(), location.origin).pathname
export const useSearchParams = () => {
  const input = useFixtureUrl()
  return useMemo(() => new URL(input, location.origin).searchParams, [input])
}
export const useRouter = () => useMemo(() => ({
  push: (href, options) => navigate('pushState', href, options),
  replace: (href, options) => navigate('replaceState', href, options),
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
      const latestCursors: Array<string|null> = []
      await context.route('**/api/forum/discover', async (request) => {
        const body = request.request().postDataJSON() as {mode:ForumDiscoveryResponse['mode'];cursor?:string|null}
        // Mobile independently prewarms friends/recommend. This return test
        // must count precisely the active latest feed, not its sibling tabs.
        if(body.mode==='latest'){calls++;latestCursors.push(body.cursor||null)}
        if (body.mode==='latest' && calls > 2) await new Promise(resolve => setTimeout(resolve, 950))
        const second = Boolean(body.cursor)
        const payload: ForumDiscoveryResponse = {
          mode: body.mode, posts: posts.slice(second ? 16 : 0, second ? 32 : 16), boards: [],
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
      assert.equal(new Set(firstOrder).size, 32)
      assert.equal(calls, 2)
      assert.deepEqual(latestCursors,[null,'second-page'])
      // Simulate a slow desktop browsing session and a long read without
      // changing timers, browser history or the real feed/detail components.
      const advanceReadClock = () => page.evaluate(() => {
        const oldNow = Date.now
        Date.now = () => oldNow() + 3 * 60_000
      })
      for (const viaHeader of ['missing-detail-state', 'rewritten-source-state', true, false, null]) {
        if (viaHeader === true) await advanceReadClock()
        if (viaHeader !== null) await page.evaluate(`(() => {
          const root = document.documentElement
          delete root.dataset.firstReturnScroll
          delete root.dataset.testDetailCommitted
          let left = false
          const recordPaint = () => {
            // A fast CI runner can mount and leave detail between two animation frames.
            // Mark the observed real detail commit independently; still record only
            // the first actually visible restored feed frame below.
            if (location.pathname.startsWith('/posts/') || root.dataset.testDetailCommitted === 'true') left = true
            if (!left || location.pathname !== '/forum' || document.querySelector('[data-detail]') ||
              document.querySelector('[data-post-return-pending]')) return requestAnimationFrame(recordPaint)
            root.dataset.firstReturnScroll = String(window.scrollY)
          }
          requestAnimationFrame(recordPaint)
        })()`)
        const link = anchor.locator('a.forum-discovery-card-link')
        await anchor.evaluate((element) => window.scrollTo({ top: window.scrollY + element.getBoundingClientRect().top - 120, behavior: 'instant' }))
        await link.click({ position: { x: 20, y: 20 } })
        const start = Number(await page.locator('html').getAttribute('data-test-anchor-top'))
        await page.locator('[data-detail]').waitFor()
        if (viaHeader !== null) await page.evaluate(() => {
          if (!location.pathname.startsWith('/posts/') || !document.querySelector('[data-detail]')) throw Error('fixture detail did not commit')
          document.documentElement.dataset.testDetailCommitted = 'true'
        })
        if (viaHeader === 'missing-detail-state') {
          // Simulate a Next route-state replacement after going into the post.
          // The router's own state remains, but not the custom detail marker.
          await page.evaluate(() => {
            const { __ecfcPostDetailVisit: _visit, ...routerState } = history.state
            if (typeof _visit !== 'number') throw new Error('fixture did not capture the detail')
            history.replaceState(routerState, '')
          })
          await page.getByRole('button', { name: '返回上一页' }).click()
        }
        else if (viaHeader === true) {
          await advanceReadClock()
          await page.getByRole('button', { name: '返回上一页' }).click()
        }
        else if (viaHeader === 'rewritten-source-state') {
          await page.evaluate(() => {
            window.addEventListener('popstate', () => {
              const routerState = { ...history.state }; delete routerState.__ecfcPostSource
              history.replaceState(routerState, '')
            }, { once: true })
          })
          await page.goBack()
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


test('friend activity returns to the same filters, page and position via site and browser Back', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const { js, css } = await buildFixtureBundle(`
    import { createRoot } from 'react-dom/client'
    import { usePathname } from 'next/navigation'
    import { FriendActivityPanel } from './components/FriendActivityPanel'
    import { ForumDiscoveryDetailTopbar } from './components/ForumDiscoveryDetailTopbar'
    import { PostReturnBoundary } from './components/PostReturnBoundary'
    import { postBackHref } from './lib/post-navigation'
    function Page() {
      const detail = usePathname().startsWith('/posts/')
      return <><PostReturnBoundary viewerScope="viewer:friends-qa" /><main className="app-page-content">
        {detail ? <div data-detail><ForumDiscoveryDetailTopbar backHref={postBackHref(new URLSearchParams(location.search).get('returnTo'))} /></div>
          : <FriendActivityPanel viewerScope="friends-qa" />}
      </main></>
    }
    history.replaceState({}, '', '/friends/activity?from=fixture')
    history.scrollRestoration = 'manual'
    document.addEventListener('click', event => {
      const link = event.target.closest('a[href]')
      if (link?.pathname.startsWith('/posts/')) {
        event.preventDefault()
        history.pushState({}, '', link.href)
        window.scrollTo(0, 0)
        window.dispatchEvent(new Event('fixture:navigate'))
      }
    })
    createRoot(document.getElementById('root')).render(<Page />)
  `, new Map([[resolve('tests/fixtures/next-navigation-stub.ts'), routeStub]]))
  for (const [engine, width] of [[chromium, 1280], [chromium, 390], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 730 } })
      await serveShell(context, css + '\narticle{min-height:125px}')
      const requests: Array<{ page: string; type: string }> = []
      await context.route('**/api/friends/activity?**', async route => {
        const search = new URL(route.request().url()).searchParams
        const page = Number(search.get('page') || 1)
        requests.push({ page: String(page), type: search.get('type') || '' })
        await route.fulfill({ json: {
          activities: Array.from({ length: 20 }, (_, index) => ({
            id: `a-${page}-${index}`, type: 'POST', content: `好友第${page}页 · ${index}`, mood: null,
            targetUrl: `/posts/friend-${page}-${index}`, createdAt: '2026-12-08T12:00:00Z',
            actor: { id: 'actor', uid: 7, nickname: '样例院友', avatarUrl: null, profile: null },
          })),
          pagination: { page, limit: 20, total: 40, totalPages: 2, hasPrevious: page > 1, hasNext: page < 2 },
        } })
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: js })
      await page.getByText('好友第1页 · 0', { exact: true }).waitFor()
      await page.getByLabel('时间筛选').selectOption('yesterday')
      await page.getByLabel('类型筛选').selectOption('POST')
      await page.getByRole('navigation', { name: '好友动态分页' }).getByRole('button', { name: '下一页' }).click()
      await page.getByText('好友第2页 · 0', { exact: true }).waitFor()
      const before = await page.locator('article p').allTextContents()
      const initialRequests = requests.length
      for (const index of [12, 16]) {
        const post = page.locator('article').filter({ hasText: `好友第2页 · ${index}` })
        await post.evaluate(element => {
          window.dispatchEvent(new WheelEvent('wheel'))
          window.scrollBy(0, element.getBoundingClientRect().top - 120)
          document.documentElement.removeAttribute('data-friend-click-top')
          element.addEventListener('click', () => {
            document.documentElement.dataset.friendClickTop = String(element.getBoundingClientRect().top)
          }, { capture: true, once: true })
        })
        const link = post.getByRole('link', { name: '查看原动态' })
        const href = await link.getAttribute('href')
        const origin = new URL('http://post-qa.test' + href).searchParams.get('returnTo')
        assert.equal(origin, '/friends/activity?from=fixture&activityTime=yesterday&activityType=POST&activityPage=2')
        await link.click()
        const clickTop = await page.locator('html').getAttribute('data-friend-click-top')
        assert.ok(clickTop !== null)
        const top = Number(clickTop)
        await page.locator('[data-detail]').waitFor()
        if (index === 12) await page.getByRole('button', { name: '返回上一页' }).click()
        else await page.goBack()
        await post.waitFor()
        await page.waitForFunction(() => location.pathname === '/friends/activity' && location.search === '?from=fixture')
        await post.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
        const actualTop = await post.evaluate(element => element.getBoundingClientRect().top)
        assert.ok(Math.abs(actualTop - top) <= 2, JSON.stringify({
          engine: engine.name(), width, index, top, actualTop, scrollY: await page.evaluate(() => window.scrollY),
        }))
        assert.equal(await page.getByLabel('时间筛选').inputValue(), 'yesterday')
        assert.equal(await page.getByLabel('类型筛选').inputValue(), 'POST')
        assert.deepEqual(await page.locator('article p').allTextContents(), before)
        assert.equal(requests.length, initialRequests, '真实返回命中同一快照，不重拉列表')
      }
      // After simulated loss of in-memory history, the explicit return URL
      // still reconstructs the same filters and page rather than opening forum.
      await page.locator('article').filter({ hasText: '好友第2页 · 16' }).getByRole('link', { name: '查看原动态' }).click()
      await page.locator('[data-detail]').waitFor()
      await page.evaluate(() => window.dispatchEvent(new Event('ecfc:navigation-cleared')))
      await page.getByRole('button', { name: '返回上一页' }).click()
      await page.getByText('好友第2页 · 0', { exact: true }).waitFor()
      const fallback = new URL(page.url())
      assert.equal(fallback.pathname, '/friends/activity')
      assert.equal(fallback.searchParams.get('activityTime'), 'yesterday')
      assert.equal(fallback.searchParams.get('activityPage'), '2')
      assert.deepEqual(requests.at(-1), { page: '2', type: 'POST' })
      await context.close()
    } finally { await browser.close() }
  }
})


test('personal profile posts still return to their own source and scroll position', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const { js, css } = await buildFixtureBundle(`
    import { createRoot } from 'react-dom/client'
    import { usePathname } from 'next/navigation'
    import { ProfileExperience } from './components/profile/ProfileExperience'
    import { ForumDiscoveryDetailTopbar } from './components/ForumDiscoveryDetailTopbar'
    import { PostReturnBoundary } from './components/PostReturnBoundary'
    import { postBackHref } from './lib/post-navigation'
    const profile = { id:'profile-qa',uid:10086,displayName:'练习院友',bio:'',avatarUrl:null,backgroundUrl:null,
      locationLabel:null,ipRegion:null,createdAt:new Date('2024-01-01'),followingCount:0,followersCount:0,
      wallVisibility:'PUBLIC',publicLiveCount:0,equippedBadge:null,equippedBadges:[],
      privacy:{showPosts:true,showComments:true,showBadgeHistory:true,showSalon:true,showConcertHistory:true,showCheckInMessages:true,hideSocialConnections:false},
      recordPreferences:[] }
    function Page() {
      const detail = usePathname().startsWith('/posts/')
      return <><PostReturnBoundary viewerScope="viewer:profile-qa" /><main className="app-page-content">
        {detail ? <div data-detail><ForumDiscoveryDetailTopbar backHref={postBackHref(new URLSearchParams(location.search).get('returnTo'))} /></div>
          : <ProfileExperience profile={profile}
              growth={{level:1,levelName:'院友',experience:0,nextRequiredExp:5,progressPercent:0}}
              relationship={{isSelf:true,isFriend:false,isBlocked:false,isFollowed:false,hasViewer:true,friendStatus:'NONE',initialRemark:null,viewerId:'profile-qa'}}
              backgroundLikeSummary={{backgroundLikeCount:0,hasLikedBackground:false,todayBackgroundLikeUsed:0,dailyBackgroundLikeLimit:3}}
              canEditProfile />}
      </main></>
    }
    history.replaceState({}, '', '/user/10086')
    history.scrollRestoration = 'manual'
    document.addEventListener('click', event => {
      const link = event.target.closest('a[href]')
      if (link?.pathname.startsWith('/posts/')) {
        event.preventDefault()
        history.pushState({}, '', link.href)
        window.scrollTo(0, 0)
        window.dispatchEvent(new Event('fixture:navigate'))
      }
    })
    createRoot(document.getElementById('root')).render(<Page />)
  `, new Map([[resolve('tests/fixtures/next-navigation-stub.ts'), routeStub]]))
  const style = await productionCss()
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 730 } })
      await serveShell(context, style + css)
      await context.route('**/api/users/10086/public-modules?**', route => route.fulfill({ json: {
        items: Array.from({ length: 15 }, (_, index) => ({
          id: `profile-${index}`, title: `个人作品 ${index}`, content: '正文', publishedAt: '2026-12-08T12:00:00Z',
          createdAt: '2026-12-08T12:00:00Z', media: [], mediaCount: 0, hasLivePhoto: false, isPrivate: false,
          visibility: 'PUBLIC', isProfilePinned: false, likeCount: 0, replyCount: 0,
        })),
        pagination: { page: 1, pageSize: 15, total: 15, totalPages: 1 }, groups: [],
      } }))
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: js })
      const post = page.getByRole('link', { name: '个人作品 11', exact: true })
      await post.scrollIntoViewIfNeeded()
      const top = await post.evaluate(element => element.getBoundingClientRect().top)
      await post.click()
      await page.locator('[data-detail]').waitFor()
      await page.getByRole('button', { name: '返回上一页' }).click()
      await post.waitFor()
      assert.equal(new URL(page.url()).pathname, '/user/10086')
      await post.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
      assert.ok(Math.abs(await post.evaluate(element => element.getBoundingClientRect().top) - top) <= 3)
    } finally { await browser.close() }
  }
})

test('real forum layout restores document and inner scroll when the source marker is lost before native Back', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const actualLayoutEntry = [
    "import { createRoot } from 'react-dom/client'",
    "import { usePathname } from 'next/navigation'",
    "import { ForumHome } from './components/ForumHome'",
    "import { ForumDiscoveryDetailTopbar } from './components/ForumDiscoveryDetailTopbar'",
    "import { PostReturnBoundary } from './components/PostReturnBoundary'",
    "const scope = 'viewer:post-return-v2-fixture'",
    "function Page() {",
    "  const detail = usePathname().startsWith('/posts/')",
    "  return <><PostReturnBoundary viewerScope={scope} /><div className='app-shell' style={window.__innerForum ? { paddingTop: 160 } : undefined}>",
    "    <aside className='app-sidebar'><div className='app-sidebar-scroll'>测试侧栏</div></aside>",
    "    <div className='app-main-area'><div className='app-page-content'",
    "      style={window.__innerForum && !detail ? { height: 590, flex: '0 0 590px', overflowY: 'auto' } : undefined}>",
    "      {detail ? <main data-detail className='site-page-main forum-discovery-detail-shell' style={{ minHeight: '145vh' }}>",
    "        <ForumDiscoveryDetailTopbar author={<span>测试院友</span>} backHref='/forum?sort=latest' />",
    "        <h1>合成帖子详情</h1>",
    "      </main> : <main className='site-page-main forum-page-main'><ForumHome viewerScope={scope} /></main>}",
    "    </div>{window.__innerForum ? <footer aria-hidden style={{ minHeight: 410 }} /> : null}</div></div></>",
    "}",
    "history.replaceState({ __NA: true }, '', '/forum?sort=latest')",
    "createRoot(document.getElementById('root')).render(<Page />)",
  ].join('\n')
  const bundle = await buildFixtureBundle(actualLayoutEntry, new Map([[resolve('tests/fixtures/next-navigation-stub.ts'), routeStub]]))
  const css = await productionCss()
  const evidenceDir = process.env.ECFC_QA_EVIDENCE
  for (const [engine, width, inner] of [[chromium, 1440, false], [chromium, 1280, true], [webkit, 390, false], [webkit, 390, true]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({
        ...(evidenceDir ? { recordVideo: { dir: evidenceDir } } : {}),
        viewport: { width, height: 820 },
      })
      await context.addInitScript((nested) => {
        (window as unknown as { __innerForum: boolean; __rewriteForumSource: boolean }).__innerForum = nested
        ;(window as unknown as { __rewriteForumSource: boolean }).__rewriteForumSource = true
        history.scrollRestoration = 'auto'
      }, inner)
      await serveShell(context, css + '\n' + bundle.css)
      let requests = 0
      const latestCursors: Array<string|null> = []
      await context.route('**/api/forum/discover', async (request) => {
        const body = request.request().postDataJSON() as {mode:ForumDiscoveryResponse['mode'];cursor?:string|null}
        if(body.mode==='latest'){requests++;latestCursors.push(body.cursor||null)}
        // Without the warm list, a failed return can only reach page one.
        const second = Boolean(body.cursor)
        if (body.mode==='latest' && requests > 2) await new Promise(resolve => setTimeout(resolve, 1200))
        await request.fulfill({ json: {
          mode: body.mode, posts: posts.slice(second ? 16 : 0, second ? 32 : 16), boards: [],
          selectedBoard: null, trendingTopics: [], permissions: { canCreatePost: false, canCreateAnnouncement: false },
          nextCursor: second ? null : 'second-page', hasMore: !second, feedSeed: null,
        } satisfies ForumDiscoveryResponse })
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      await page.getByRole('heading', { name: 'Anchor row 15', exact: true }).waitFor()
      await page.evaluate((nested) => {
        const main = document.querySelector<HTMLElement>('.app-page-content')!
        if (nested) main.scrollTop = main.scrollHeight
        else window.scrollTo(0, document.documentElement.scrollHeight)
      }, inner)
      const anchor = page.locator('article').filter({ has: page.getByRole('heading', { name: 'Anchor row 25', exact: true }) })
      await anchor.waitFor()
      const beforeOrder = await page.locator('.forum-discovery-card h2').allTextContents()
      assert.equal(beforeOrder.length, 32)
      assert.equal(new Set(beforeOrder).size, 32)
      assert.equal(requests, 2)
      assert.deepEqual(latestCursors,[null,'second-page'])
      for (const bySiteArrow of [true, false]) {
        await anchor.evaluate((element, nested) => {
          // Stop any previous scroll correction before a new user scroll.
          window.dispatchEvent(new WheelEvent('wheel'))
          const main = document.querySelector<HTMLElement>('.app-page-content')!
          const bounds = element.getBoundingClientRect()
          if (nested) {
            main.scrollTop += bounds.top - main.getBoundingClientRect().top - 140
            window.scrollTo({ top: 90, behavior: 'instant' })
          } else window.scrollTo(0, window.scrollY + bounds.top - 140)
        }, inner)
        await page.evaluate(() => {
          const root = document.documentElement
          delete root.dataset.beforeReturn
          delete root.dataset.firstVisibleV2Return
          document.addEventListener('click', (event) => {
            if (!(event.target instanceof Element)) return
            const row = event.target.closest('article')
            const main = document.querySelector<HTMLElement>('.app-page-content')
            if (!row || !main) return
            root.dataset.beforeReturn = JSON.stringify({
              title: row.querySelector('h2')?.textContent,
              top: row.getBoundingClientRect().top, y: window.scrollY, inner: main.scrollTop,
            })
          }, { capture: true, once: true })
        })
        const link = anchor.locator('a.forum-discovery-card-link')
        if (inner && engine === webkit) {
          // WebKit's automation action may center the other root; send the
          // click through this exact already-visible anchor without auto-scroll.
          assert.ok(await link.isVisible())
          await link.dispatchEvent('click', { button: 0 })
        } else await link.click({ position: { x: 18, y: 21 } })
        const capture = await page.locator('html').getAttribute('data-before-return')
        assert.ok(capture, 'captured the clicked forum article')
        const clicked = JSON.parse(capture) as { title: string; top: number; y: number; inner: number }
        assert.equal(clicked.title, 'Anchor row 25')
        assert.ok((inner ? clicked.inner : clicked.y) > 500)
        if (inner) assert.ok(clicked.y >= 50, 'the nested fixture independently scrolls both roots')
        assert.equal(await page.locator('html').getAttribute('data-rewritten-forum-source'), 'true')
        assert.equal(await page.evaluate(() => history.scrollRestoration), 'auto')
        await page.locator('[data-detail]').waitFor()
        // Evaluate as browser JS so TSX's named-function transform doesn't
        // introduce a helper from the Node test process into page context.
        await page.evaluate(`(() => {
          const root = document.documentElement
          const firstVisible = () => {
            const content = document.querySelector('.app-page-content')
            if (location.pathname !== '/forum' || !content || document.querySelector('[data-detail]')
              || content.hasAttribute('data-post-return-pending')) return requestAnimationFrame(firstVisible)
            root.dataset.firstVisibleV2Return = JSON.stringify({ y: window.scrollY, inner: content.scrollTop })
          }
          requestAnimationFrame(firstVisible)
        })()`)
        // Over 20s: ordinary re-entry no longer sees this warm list. The
        // history proof must explicitly opt into the saved pagination.
        await page.evaluate(() => {
          const now = Date.now
          Date.now = () => now() + 35_000
        })
        if (bySiteArrow) await page.getByRole('button', { name: '返回上一页' }).click()
        else await page.goBack()
        await anchor.waitFor({ timeout: 5000 })
        await page.waitForFunction(({ targetWindow, targetInner, nested }) => {
          const main = document.querySelector<HTMLElement>('.app-page-content')
          return Math.abs(window.scrollY - targetWindow) <= 2 && !main?.hasAttribute('data-post-return-pending')
            && (!nested || !!main && Math.abs(main.scrollTop - targetInner) <= 2)
        }, { targetWindow: clicked.y, targetInner: clicked.inner, nested: inner })
        const afterTop = await anchor.evaluate((element) => element.getBoundingClientRect().top)
        assert.ok(Math.abs(afterTop - clicked.top) <= 2, 'same card and exact viewport offset')
        await page.waitForFunction(() => document.documentElement.dataset.firstVisibleV2Return !== undefined)
        const firstVisible = JSON.parse((await page.locator('html').getAttribute('data-first-visible-v2-return'))!) as { y: number; inner: number }
        assert.ok(Math.abs(firstVisible.y - clicked.y) <= 2
          && (!inner || Math.abs(firstVisible.inner - clicked.inner) <= 2), JSON.stringify({
          description: 'first visible frame never reveals the top of either scroll root',
          browser: engine.name(), width, inner, bySiteArrow, firstVisible, clicked,
        }))
        assert.deepEqual(await page.locator('.forum-discovery-card h2').allTextContents(), beforeOrder)
        assert.equal(requests, 2, 'same loaded pagination; no reset/refetch')
        await page.waitForTimeout(220)
        const settledTop = await anchor.evaluate((element) => element.getBoundingClientRect().top)
        assert.ok(Math.abs(settledTop - clicked.top) <= 2, 'native restoration does not overwrite the settled position')
        if (evidenceDir) await page.screenshot({ path: join(evidenceDir, ['forum-v2', engine.name(), width, inner ? 'inner' : 'page', bySiteArrow ? 'arrow' : 'browser'].join('-') + '.png') })
      }
      await context.close()
    } finally {
      await browser.close()
    }
  }
})
