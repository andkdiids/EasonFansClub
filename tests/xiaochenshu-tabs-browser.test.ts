import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'
import type { ForumDiscoveryMode, ForumDiscoveryPost } from '../lib/forum-discovery'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { ForumDiscoveryHome } from './components/ForumDiscoveryHome'
  import { PostMediaCarousel } from './components/PostMediaCarousel'
  createRoot(document.getElementById('root')).render(location.search.includes('qaDetail=1')
    ? <main className="forum-discovery-detail-shell"><article className="post-detail-article">
        <PostMediaCarousel items={[{ id:'qa-tall', url:'http://post-qa.test/qa-tall.svg', width:180, height:1200 }]} />
      </article></main>
    : <ForumDiscoveryHome viewerScope="viewer:xcs-tabs-fixture" />)
`
const fixedDate = '2026-12-11T00:00:00.000Z'

function fixturePost(mode: ForumDiscoveryMode): ForumDiscoveryPost {
  return {
    id: 'fixture-' + mode, title: 'fixture ' + mode, contentPreview: 'fixture',
    contentImages: [], ipRegion: null, viewCount: 0, likeCount: 0, favoriteCount: 0, replyCount: 0,
    isPinned: false, isFeatured: false, createdAt: fixedDate, publishedAt: fixedDate, updatedAt: fixedDate,
    expiresAt: null, topics: [], likedByMe: false, favoritedByMe: false, media: [], sticker: null,
    mediaSummary: { imageCount: 0, gifCount: 0, videoCount: 0 }, isArtisticTextCover: true,
    board: { name: 'fixture board', slug: 'forum' },
    author: { id: 'fixture-owner', uid: 1001, nickname: 'Fixture owner', displayName: 'Fixture owner', avatarUrl: null, level: 1 },
    cover: null,
  }
}

test('Xiaochenshu primary tabs share live cards, warm cache and mobile search; desktop Fish Mode stays separate', {
  skip: process.env.FORUM_MASONRY_QA !== '1', timeout: 90_000,
}, async () => {
  const out = process.env.FORUM_MASONRY_EVIDENCE
  if (out) await mkdir(out,{recursive:true})
  const path = 'tests/fixtures/next-navigation-stub.ts'
  let nav = await readFile(path,'utf8')
  nav = nav.replace("import { useMemo }", "import { useMemo, useSyncExternalStore }")
    .replace("window.location.assign(href)", "window.history.pushState(null, '', href); window.dispatchEvent(new Event('popstate'))")
    .replace("return useMemo(() => new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search), [])", `
      const query = useSyncExternalStore(
        (onChange) => { window.addEventListener('popstate', onChange); return () => window.removeEventListener('popstate', onChange) },
        () => window.location.search,
        () => '',
      )
      return useMemo(() => new URLSearchParams(query), [query])
    `)
  const bundle = await buildFixtureBundle(entry,new Map([[resolve(path),nav]]))
  const css = await productionCss()
  const tabs = ['\u597d\u53cb', '\u63a8\u8350', '\u6700\u65b0']
  for (const [engine,width] of [[chromium,1440],[chromium,320],[chromium,360],[chromium,390],[chromium,430],[webkit,390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({viewport:{width,height:810},hasTouch:width<768, isMobile:width<768})
      await serveShell(context,css+'\n'+bundle.css)
      const page = await context.newPage()
      const modes: string[] = []
      await page.route('**/qa-tall.svg', route => route.fulfill({ contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="180" height="1200"><rect width="180" height="1200" fill="seagreen"/><rect y="555" width="180" height="90" fill="orange"/></svg>' }))
      const topics = Array.from({length:12}, (_, i) => ({ id:'qa-topic-'+i, name:'讨论话题第'+i+'个', isOfficial:false, participantCount:0, postCount:0, score:0, coverImage:null }))
      await page.route('**/api/forum/discover',async route=>{
        const mode: ForumDiscoveryMode = route.request().postDataJSON().mode
        modes.push(mode)
        await route.fulfill({json:{posts:[fixturePost(mode),{...fixturePost(mode),id:"qa-tall-"+mode,title:"QA tall poster",isArtisticTextCover:false,cover:{url:"http://post-qa.test/qa-tall.svg",width:180,height:1200}}],boards: Array.from({length:12}, (_, i) => ({ slug:"qa-board-"+i, name:"分类测试"+i })),trendingTopics:topics,selectedBoard:null,hasMore:false,
          nextCursor:null,feedSeed:mode==='recommend'?'xcs-tab-fixture':null,mode, permissions:{canCreatePost:false, canCreateAnnouncement:false}}})
      })
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:bundle.js})
      const primary = page.locator('.xiaochenshu-primary-tabs')
      const feed = page.locator('.forum-discovery-masonry')
      await feed.getByRole('heading',{name:'fixture recommend'}).waitFor()
      const tall = feed.getByRole('heading', {name:'QA tall poster'}).locator('xpath=ancestor::article')
      const cover = tall.locator('.forum-discovery-cover')
      await cover.waitFor()
      const geometry = await cover.evaluate(el => {
        const img = el.querySelector('img')!
        const rect = el.getBoundingClientRect()
        const card = el.closest('article')!
        return {width:rect.width,height:rect.height,fit:getComputedStyle(img).objectFit,
          cardWidth:card.getBoundingClientRect().width,border:getComputedStyle(card).borderTopWidth}
      })
      assert.equal(geometry.fit, 'cover')
      assert.equal(geometry.border, '1px')
      assert.ok(Math.abs(geometry.height - 1.5 * geometry.width) < 1)
      assert.ok(Math.abs(geometry.cardWidth - geometry.width - 2) < 1)
      const category = page.locator('.forum-discovery-tabs')
      assert.equal(await category.isVisible(), true)
      assert.equal(await page.locator('.xiaochenshu-filters-toggle').count(), 0)
      assert.equal(await page.locator('.xiaochenshu-topic-strip a').count(),12)
      if(width < 768) {
        assert.equal(await page.locator('.forum-discovery-header-row').isVisible(), false)
        for (const selector of ['.forum-discovery-tabs','.xiaochenshu-topic-strip']) {
          assert.equal(await page.locator(selector).evaluate(el => {
            el.scrollLeft = 1000
            const scrolled = el.scrollWidth > el.clientWidth && el.scrollLeft > 0
            el.scrollLeft = 0
            return scrolled
          }), true, selector + " must scroll at " + width)
        }
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),true)
      } else {
        assert.equal(await page.locator('.forum-discovery-header-row').isVisible(), true)
      }
      const order = await primary.locator('button').evaluateAll(nodes=>nodes.slice(0,3).map(n=>n.textContent))
      assert.deepEqual(order,tabs)
      for(const [idx,mode] of [[0,'friends'],[2,'latest'],[1,'recommend']] as const){
        const tab = primary.getByRole('button',{name:tabs[idx],exact:true})
        await tab.click()
        await feed.getByRole('heading',{name:'fixture '+mode}).waitFor()
        assert.equal(await tab.getAttribute('aria-current'),'page')
        if (out) await page.screenshot({path:join(out,'xcs-'+engine.name()+'-'+width+'-'+mode+'.png')})
      }
      assert.deepEqual(modes,['recommend','friends','latest'])
      if (width < 768) {

        const card = feed.locator('.forum-discovery-card').first()
        const box = await card.boundingBox()
        assert.ok(box)
        const x = Math.round(box.x + box.width - 15), y = Math.round(Math.min(box.y + 70, 650))
        if (engine === chromium) {
          const cdp = await context.newCDPSession(page)
          await cdp.send('Input.dispatchTouchEvent', {type:'touchStart',touchPoints:[{x,y}]})
          for(const delta of [20,45,75,105]){
            await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-delta,y:y+2}]})
          }
          await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
        } else {
          await feed.locator('.forum-discovery-card-link').first().evaluate((node, coords) => {
            const start = new Event('touchstart', {bubbles:true,cancelable:true})
            const end = new Event('touchend', {bubbles:true,cancelable:true})
            Object.defineProperties(start, {touches:{value:[{clientX:coords.x,clientY:coords.y}]}})
            Object.defineProperties(end, {touches:{value:[]},changedTouches:{value:[{clientX:coords.x-105,clientY:coords.y}]}})
            node.dispatchEvent(start)
            node.dispatchEvent(end)
          },{x,y})
        }
        await feed.getByRole('heading',{name:'fixture latest'}).waitFor()
        assert.deepEqual(modes,['recommend','friends','latest'], 'swipe revisits the cached tab without a new request')
        assert.equal(await page.getByRole('search').isVisible(),false)
        await primary.getByRole('button',{name:'\u641c\u7d22\u5e16\u5b50'}).click()
        assert.equal(await page.getByRole('search').isVisible(),true)
        assert.equal(await page.locator('#forum-discovery-search-input').evaluate(el=>document.activeElement===el),true)
      } else {
        await page.getByRole('button',{name:'\u6478\u9c7c\u6a21\u5f0f',exact:true}).click()
        await page.locator('.fish-mode-feed:not(.fish-mode-feed-skeleton)').waitFor()
        assert.equal(await primary.count(),0)
        assert.equal(await feed.count(),0)
        assert.deepEqual(modes,['recommend','friends','latest'])
        if(out) await page.screenshot({path:join(out,'xcs-fish-preserved.png')})
      }
      if (width === 390 && engine === chromium) {
        if (out) {
          await page.evaluate(() => document.documentElement.classList.add('dark'))
          await page.screenshot({path:join(out,'xcs-mobile-dark.png')})
        }
        await page.goto('http://post-qa.test/')
        await page.evaluate(() => history.replaceState(null, '', '?qaDetail=1'))
        await page.addScriptTag({content:bundle.js})
        const detailImage = page.locator('.post-media-carousel-image')
        await detailImage.waitFor()
        await page.waitForFunction(() => {
          const img = document.querySelector<HTMLImageElement>('.post-media-carousel-image')
          return img?.naturalHeight === 1200
        })
        const detailGeometry = await detailImage.evaluate(el => {
          const {width,height} = el.getBoundingClientRect()
          return {width,height,source:el.getAttribute('src')}
        })
        assert.equal(detailGeometry.source, 'http://post-qa.test/qa-tall.svg')
        assert.ok(Math.abs(detailGeometry.height / detailGeometry.width - 1200 / 180) < .03)
        if (out) await page.screenshot({path:join(out,'xcs-same-long-image-detail.png'),fullPage:true})
      }
      await context.close()
    } finally { await browser.close() }
  }
})
