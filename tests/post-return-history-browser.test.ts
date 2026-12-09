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
      for (const viaHeader of ['missing-detail-state', 'rewritten-source-state', true, false, null]) {
        if (viaHeader === true) await advanceReadClock()
        if (viaHeader !== null) await page.evaluate(`(() => {
          const root = document.documentElement
          delete root.dataset.firstReturnScroll
          let left = false
          const recordPaint = () => {
            if (location.pathname.startsWith('/posts/')) left = true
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
        await post.evaluate(element => window.scrollBy(0, element.getBoundingClientRect().top - 120))
        const top = await post.evaluate(element => element.getBoundingClientRect().top)
        const link = post.getByRole('link', { name: '查看原动态' })
        const href = await link.getAttribute('href')
        const origin = new URL('http://post-qa.test' + href).searchParams.get('returnTo')
        assert.equal(origin, '/friends/activity?from=fixture&activityTime=yesterday&activityType=POST&activityPage=2')
        await link.click()
        await page.locator('[data-detail]').waitFor()
        if (index === 12) await page.getByRole('button', { name: '返回上一页' }).click()
        else await page.goBack()
        await post.waitFor()
        await page.waitForFunction(() => location.pathname === '/friends/activity' && location.search === '?from=fixture')
        await post.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
        assert.ok(Math.abs(await post.evaluate(element => element.getBoundingClientRect().top) - top) <= 2)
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
