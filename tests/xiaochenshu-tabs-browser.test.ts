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
  for (const [engine,width] of [[chromium,1440],[chromium,320],[chromium,360],[chromium,375],[chromium,390],[chromium,414],[chromium,430],[webkit,390]] as const) {
    const browser = await engine.launch()
    try {
      const recordVideo = out && (width === 390 || width === 1440) && engine === chromium ? { dir: join(out, 'video'), size: { width, height: 810 } } : undefined
      const context = await browser.newContext({viewport:{width,height:810},hasTouch:width<768, isMobile:width<768, recordVideo})
      const moduleCss = bundle.css.replace(/:global\(([^()]+)\)/g, '$1')
      await serveShell(context,css+'\n'+moduleCss)
      const page = await context.newPage()
      const modes: string[] = []
      await page.route('**/qa-tall.svg', route => route.fulfill({ contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="180" height="1200"><rect width="180" height="1200" fill="seagreen"/><rect y="555" width="180" height="90" fill="orange"/></svg>' }))
      const topics = Array.from({length:12}, (_, i) => ({ id:'qa-topic-'+i, name:'讨论话题第'+i+'个', isOfficial:false, participantCount:0, postCount:0, score:0, coverImage:null }))
      let releaseInitialTopics: () => void = () => {}
      const initialTopicsGate = new Promise<void>(resolve => { releaseInitialTopics = resolve })
      let topicRequests = 0
      await page.route('**/api/forum/discover/topics*', async route => {
        topicRequests += 1
        const fish = new URL(route.request().url()).searchParams.get('view') === 'fish'
        if (!fish) await initialTopicsGate
        await route.fulfill({ json: { trendingTopics: fish ? topics.slice(0, 5) : topics.slice(0, 3) } })
      })
      await page.route('**/api/forum/discover',async route=>{
        const body = route.request().postDataJSON()
        const mode: ForumDiscoveryMode = body.mode
        modes.push(mode)
        const scrollFixture = width === 390 && engine === chromium
        const here = fixturePost(mode)
        const firstPage = [here,{...here,id:'qa-tall-'+mode,title:'QA tall poster',isArtisticTextCover:false,cover:{url:'http://post-qa.test/qa-tall.svg',width:180,height:1200}}]
        if (scrollFixture) firstPage.push(...Array.from({length:20},(_, i) => ({...here, id:mode+'-scroll-'+i, title:mode+' scroll '+i})))
        const more = scrollFixture && mode === 'latest' && !body.cursor
        await route.fulfill({json:{posts:body.cursor ? [{...here,id:'latest-extra',title:'latest page two'}] : firstPage,
          boards:Array.from({length:12}, (_, i) => ({ slug:'qa-board-'+i, name:'分类测试'+i })),selectedBoard:null,hasMore:more,
          nextCursor:more ? 'latest-page-two' : null,feedSeed:mode==='recommend'?'xcs-tab-fixture':null,mode,permissions:{canCreatePost:false,canCreateAnnouncement:false}}})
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
      assert.equal(await page.locator('.xiaochenshu-topic-strip a').count(), 0)
      const desktopSearch = page.locator('[data-forum-desktop-search]')
      if (width >= 768) await desktopSearch.getByPlaceholder('搜索帖子').waitFor()
      releaseInitialTopics()
      if (width < 768) {
        await page.locator('.xiaochenshu-topic-strip a').nth(2).waitFor()
        assert.equal(await page.locator('.xiaochenshu-topic-strip a').count(), 3)
      } else {
        await desktopSearch.locator('[data-desktop-topic-current]').waitFor()
        assert.equal(await page.locator('.forum-discovery-topics').count(), 0)
        assert.equal(await page.getByRole('search').count(), 1)
        const box = await desktopSearch.boundingBox()
        assert.ok(box && box.height >= 44 && box.height <= 48)
        const primaryBounds = await primary.boundingBox()
        const recommend = await primary.locator('[data-forum-primary-tab="recommend"]').boundingBox()
        assert.ok(primaryBounds && recommend)
        assert.ok(Math.abs(box.x + box.width/2 - recommend.x - recommend.width/2) <= 1)
        assert.ok(Math.abs(recommend.x + recommend.width/2 - primaryBounds.x - primaryBounds.width/2) <= 1)
        const font = await primary.locator('[data-forum-primary-tab="recommend"]').evaluate(el => Number.parseFloat(getComputedStyle(el).fontSize))
        assert.ok(font >= 18 && font <= 20)
        const lightBackground = await desktopSearch.evaluate(el => getComputedStyle(el).backgroundColor)
        if (out) await page.screenshot({path:join(out,'xcs-desktop-trending-light.png'),fullPage:true})
        await page.evaluate(() => document.documentElement.setAttribute('data-theme','midnight'))
        const darkBackground = await desktopSearch.evaluate(el => getComputedStyle(el).backgroundColor)
        assert.notEqual(darkBackground, lightBackground, 'the actual site dark palette must reach the search shell')
        assert.equal(await desktopSearch.getByRole('textbox').evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)', 'the global input skin must not cover the rounded left edge')
        assert.equal((await desktopSearch.boundingBox())?.height, box.height)
        if (out) await page.screenshot({path:join(out,'xcs-desktop-trending-dark.png'),fullPage:true})
        await page.evaluate(() => document.documentElement.removeAttribute('data-theme'))
      }
      if(width < 768) {
        assert.equal(await page.locator('.forum-discovery-header-row').isVisible(), false)
        for (const selector of ['.forum-discovery-tabs']) {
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
      const aligned = width < 768 ? await page.evaluate(() => {
        const primary = document.querySelector('.xiaochenshu-primary-tabs')!
        const [friend, recommend, latest, search] = [...primary.querySelectorAll('button')].map(element => element.getBoundingClientRect())
        const centerOfRecommend = recommend.x + recommend.width / 2
        const feed = document.querySelector('.forum-discovery-masonry')!.getBoundingClientRect()
        const cards = [...document.querySelectorAll('.forum-discovery-masonry > .forum-discovery-card')].map(card => card.getBoundingClientRect())
        const cardEdgeLeft = Math.min(...cards.map(card => card.left))
        const cardEdgeRight = Math.max(...cards.map(card => card.right))
        const category = document.querySelector('.forum-discovery-tabs')!.getBoundingClientRect()
        const topic = document.querySelector('.forum-discovery-topics')!.getBoundingClientRect()
        return {
          centered: Math.abs(centerOfRecommend - innerWidth / 2) < 1,
          symmetric: Math.abs((centerOfRecommend - (friend.x + friend.width / 2)) - ((latest.x + latest.width / 2) - centerOfRecommend)) < 1,
          searchAtEnd: Math.abs(search.right - feed.right) < 1,
          sameEdges: [category, topic, primary.getBoundingClientRect()].every(rect => Math.abs(rect.left - cardEdgeLeft) < 1 && Math.abs(rect.right - cardEdgeRight) < 1),
          topicsInside: (() => {
              const strip = document.querySelector<HTMLElement>('.xiaochenshu-topic-strip')!
              const links = [...strip.querySelectorAll('a')]
              const bounds = strip.getBoundingClientRect()
              strip.scrollLeft = strip.scrollWidth
              const last = links.at(-1)?.getBoundingClientRect()
              const reachable = last !== undefined && last.right <= bounds.right + 1
              strip.scrollLeft = 0
              return links.length === 3 && bounds.left >= feed.left - 1 && bounds.right <= feed.right + 1
                && reachable && links.every(link => link.scrollWidth <= link.clientWidth + 1)
            })(),
        }
      }) : null
      if (width < 768) assert.deepEqual(aligned, { centered:true, symmetric:true, searchAtEnd:true, sameEdges:true, topicsInside:true })
      const order = await primary.locator('button').evaluateAll(nodes=>nodes.slice(0,3).map(n=>n.textContent))
      assert.deepEqual(order,tabs)
      for(const [idx,mode] of [[0,'friends'],[2,'latest'],[1,'recommend']] as const){
        const tab = primary.getByRole('button',{name:tabs[idx],exact:true})
        await tab.click()
        await feed.getByRole('heading',{name:'fixture '+mode}).waitFor()
        assert.equal(await tab.getAttribute('aria-current'),'page')
        if (width < 768) assert.equal(await page.locator('.xiaochenshu-topic-strip a').count(), 3, 'a warm feed snapshot must not overwrite newer independent header topics')
        else assert.equal(await desktopSearch.locator('[data-desktop-topic-current]').count(), 1)
        if (out) await page.screenshot({path:join(out,'xcs-'+engine.name()+'-'+width+'-'+mode+'.png')})
      }
      assert.deepEqual(modes,['recommend','friends','latest'])
      assert.equal(topicRequests, 1, 'feed tabs should reuse the public header, not request topics again')
      if (width < 768) {

        const card = feed.locator('.forum-discovery-card').first()
        const box = await card.boundingBox()
        assert.ok(box)
        const x = Math.round(box.x + box.width - 15), y = Math.round(Math.min(box.y + 70, 650))
        const dragCard = feed.locator('.forum-discovery-card-link').first()
        const moving = page.locator('[data-forum-swipe-moving="drag"]')
        const preview = page.locator('[data-forum-swipe-preview="latest"]')
        const indicator = page.locator('[data-forum-swipe-indicator="true"]')
        const noPreview = () => page.locator('[data-forum-swipe-preview]').waitFor({ state: 'detached' })
        const verifyOffset = async (distance: number) => {
          await moving.waitFor()
          const actual = await moving.locator('[data-forum-swipe-live]').evaluate(node => new DOMMatrixReadOnly(getComputedStyle(node).transform).m41)
          assert.ok(Math.abs(actual + distance) < 2, 'the visible page follows the finger before release')
          assert.match(await preview.textContent() ?? '', /fixture latest/, 'the neighboring pane renders real cached cards during drag')
          assert.equal(await page.getByRole('heading', { name: 'fixture recommend' }).count(), 1)
          const targetRect = await preview.boundingBox()
          const activeRect = await moving.boundingBox()
          assert.ok(targetRect && activeRect && Math.abs(targetRect.x - activeRect.x - activeRect.width + distance) < 2)
          const before = primary.locator('[data-forum-primary-tab="recommend"]')
          const after = primary.locator('[data-forum-primary-tab="latest"]')
          const a = await before.boundingBox(), b = await after.boundingBox(), line = await indicator.boundingBox()
          assert.ok(a && b && line && line.x + line.width / 2 > a.x + a.width / 2 && line.x + line.width / 2 < b.x + b.width / 2, 'indicator interpolates between tab centers')
          assert.equal(new URL(page.url()).searchParams.get('sort'), null, 'the URL changes only after a committed snap')
        }
        const cdp = engine === chromium ? await context.newCDPSession(page) : undefined
        const touch = async (phase: 'start' | 'move' | 'end', delta = 0, deltaY = 0) => {
          if (cdp) {
            await cdp.send('Input.dispatchTouchEvent', {
              type: phase === 'start' ? 'touchStart' : phase === 'move' ? 'touchMove' : 'touchEnd',
              touchPoints: phase === 'end' ? [] : [{ x: x - delta, y: y + deltaY }],
            })
            return
          }
          await dragCard.evaluate((node, value) => {
            const event = new Event('touch' + value.phase, { bubbles: true, cancelable: true })
            const point = { identifier: 0, clientX: value.x, clientY: value.y }
            Object.defineProperties(event, { touches: { value: value.phase === 'end' ? [] : [point] }, changedTouches: { value: [point] } })
            node.dispatchEvent(event)
          }, { phase, x: x - delta, y: y + deltaY })
        }
        await touch('start')
        await touch('move', 20, 1)
        await verifyOffset(20)
        await touch('end', 20, 1)
        await noPreview()
        assert.equal(new URL(page.url()).searchParams.get('sort'), null, 'a short drag snaps back without changing the tab')
        await touch('start')
        await touch('move', 75, 2)
        await verifyOffset(75)
        await touch('move', 37, 1)
        await verifyOffset(37)
        if (out && width === 390) await page.screenshot({ path: join(out, 'xcs-real-swipe-' + engine.name() + '.png') })
        await touch('move', 105, 2)
        await touch('end', 105, 2)
        await noPreview()
        await feed.getByRole('heading',{name:'fixture latest'}).waitFor()
        assert.deepEqual(modes,['recommend','friends','latest'], 'swipe revisits the cached tab without a new request')
        if (width === 390 && engine === chromium) {
          const sentinel = page.locator('.forum-discovery-sentinel')
          await sentinel.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - innerHeight - 350))
          await feed.getByRole('heading',{name:'latest page two'}).waitFor()
          const y = await page.evaluate(() => window.scrollY)
          assert.ok(y > 200)
          await primary.locator('[data-forum-primary-tab="recommend"]').evaluate((el: HTMLButtonElement) => el.click())
          await feed.getByRole('heading',{name:'fixture recommend'}).waitFor()
          await page.waitForFunction(() => window.scrollY < 2)
          await primary.locator('[data-forum-primary-tab="latest"]').evaluate((el: HTMLButtonElement) => el.click())
          await feed.getByRole('heading',{name:'latest page two'}).waitFor()
          await page.waitForFunction(expected => Math.abs(window.scrollY - expected) < 2, y)
          assert.deepEqual(modes,['recommend','friends','latest','latest'], 'restoring the paged tab must not refetch either page')
          await page.evaluate(() => window.scrollTo(0,0))
        }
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
        assert.equal(await desktopSearch.count(), 0)
        assert.equal(await page.locator('#forum-discovery-search-form').isVisible(),true)
        if(out) await page.screenshot({path:join(out,'xcs-fish-preserved.png')})
        await page.getByRole('button',{name:'小臣书',exact:true}).click()
        const edit = desktopSearch.getByRole('textbox')
        await edit.fill('关键词#现有语法')
        await edit.press('Enter')
        await page.waitForURL(url => url.searchParams.get('query') === '关键词#现有语法')
        await edit.fill('')
        await edit.blur()
        await desktopSearch.hover()
        const seen = await desktopSearch.locator('[data-desktop-topic-current]').textContent()
        const matched = topics.find(topic => topic.name === seen)
        assert.ok(matched)
        await desktopSearch.getByRole('button').click()
        await page.waitForURL('**/topics/' + matched.id)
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

test('cold feed reserves its header, then a real Chromium pull refreshes, preserves cards on 503 and retries the refresh', {
  skip: process.env.FORUM_MASONRY_QA !== '1', timeout: 45_000,
}, async () => {
  const out = process.env.FORUM_MASONRY_EVIDENCE
  if (out) await mkdir(out, { recursive: true })
  const fixture = entry.replace('viewerScope="viewer:xcs-tabs-fixture"', 'viewerScope="viewer:xcs-refresh-fixture" initialBoards={[{ id:"initial",name:"初始分类",slug:"initial",description:null,postCount:0,isAnnouncement:false }]}')
  const bundle = await buildFixtureBundle(fixture)
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 810 }, hasTouch: true, isMobile: true, colorScheme: 'dark' })
    await serveShell(context, await productionCss() + '\n' + bundle.css)
    const page = await context.newPage()
    let releaseInitial!: () => void
    const initialGate = new Promise<void>(resolveGate => { releaseInitial = resolveGate })
    let releaseError!: () => void
    const errorGate = new Promise<void>(resolveGate => { releaseError = resolveGate })
    const cursors: Array<string | null> = []
    await page.route('**/api/forum/discover/topics', route => route.fulfill({ json: { trendingTopics: [1, 2, 3].map(i => ({ id: 'test-' + i, name: '活动话题' + i, participantCount: 4 - i })) } }))
    await page.route('**/api/forum/discover', async route => {
      const body = route.request().postDataJSON()
      if (body.mode !== 'recommend') {
        await route.fulfill({ json: { posts: [fixturePost(body.mode)], boards: [], selectedBoard: null, hasMore: false,
          nextCursor: null, feedSeed: null, mode: body.mode, permissions: { canCreatePost: false, canCreateAnnouncement: false } } })
        return
      }
      cursors.push(body.cursor)
      if (cursors.length === 1) await initialGate
      if (cursors.length === 2) {
        await errorGate
        await route.fulfill({ status: 503, json: { message: '测试网络错误' } })
        return
      }
      await route.fulfill({ json: {
        posts: [{ ...fixturePost('recommend'), title: cursors.length === 1 ? 'fixture before pull' : 'fixture after pull' }],
        boards: [{ id: 'initial', name: '初始分类', slug: 'initial' }], selectedBoard: null, hasMore: false,
        nextCursor: 'unused-cursor', feedSeed: 'test-seed', mode: 'recommend',
        permissions: { canCreatePost: false, canCreateAnnouncement: false },
      } })
    })
    await page.goto('http://post-qa.test/')
    await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'midnight'))
    await page.addScriptTag({ content: bundle.js })
    await page.getByRole('button', { name: '初始分类' }).waitFor()
    await page.locator('.xiaochenshu-topic-strip').getByText('活动话题3', { exact: false }).waitFor()
    const placeholder = page.locator('.xiaochenshu-card-skeleton').first()
    await placeholder.waitFor()
    assert.equal(await placeholder.locator('.xiaochenshu-skeleton-avatar').count(), 1)
    const rowBefore = await page.locator('.forum-discovery-topics').boundingBox()
    if (out) await page.screenshot({ path: join(out, 'forum-header-v2-dark-cold.png') })
    releaseInitial()
    const before = page.getByRole('heading', { name: 'fixture before pull' })
    await before.waitFor()
    assert.equal(await placeholder.count(), 0)
    assert.deepEqual((await page.locator('.forum-discovery-topics').boundingBox())?.y, rowBefore?.y)

    const box = await before.boundingBox()
    assert.ok(box)
    const x = Math.round(box.x + Math.min(box.width / 2, 35))
    const y = Math.round(box.y - 45)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (const delta of [14, 32, 55, 73, 87]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + delta }] })
    }
    await page.locator('.xiaochenshu-pull-overlay[data-armed=true]').waitFor()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.locator('.xiaochenshu-pull-overlay[data-refreshing=true]').waitFor()
    assert.equal(await before.isVisible(), true)
    if (out) await page.screenshot({ path: join(out, 'forum-header-v2-dark-refreshing.png') })
    releaseError()
    await page.getByText('测试网络错误').waitFor()
    assert.equal(await before.isVisible(), true)
    assert.equal(await page.locator('.xiaochenshu-pull-overlay').count(), 0)
    await page.getByRole('button', { name: '重试' }).click()
    await page.getByRole('heading', { name: 'fixture after pull' }).waitFor()
    assert.deepEqual(cursors, [null, null, null])
  } finally {
    await browser.close()
  }
})

test('next page starts a viewport early, and a pull refresh cannot append the old response', {
  skip: process.env.FORUM_MASONRY_QA !== '1', timeout: 40_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 810 }, hasTouch: true, isMobile: true })
    await serveShell(context, await productionCss() + '\n' + bundle.css)
    const page = await context.newPage()
    const cursors: Array<string | null> = []
    let recordPrefetchPosition!: (position: number) => void
    const prefetchPosition = new Promise<number>(resolvePosition => { recordPrefetchPosition = resolvePosition })
    let finishOldPage!: () => void
    const oldPageGate = new Promise<void>(done => { finishOldPage = done })
    let oldPageCompleted!: () => void
    const oldPageDone = new Promise<void>(done => { oldPageCompleted = done })
    const feedPost = (id: string) => ({ ...fixturePost('recommend'), id, title: id })
    await page.route('**/api/forum/discover/topics', route => route.fulfill({ json: { trendingTopics: [] } }))
    await page.route('**/api/forum/discover', async route => {
      const body = route.request().postDataJSON()
      if (body.mode !== 'recommend') {
        await route.fulfill({ json: { posts: [fixturePost(body.mode)], boards: [], selectedBoard: null, hasMore: false,
          nextCursor: null, feedSeed: null, mode: body.mode, permissions: { canCreatePost: false, canCreateAnnouncement: false } } })
        return
      }
      cursors.push(body.cursor)
      const first = cursors.length === 1
      const oldPage = body.cursor === 'page-2'
      if (oldPage) {
        recordPrefetchPosition(await page.locator('.forum-discovery-sentinel').evaluate(el => el.getBoundingClientRect().top - innerHeight))
        await oldPageGate
      }
      try {
        await route.fulfill({ json: {
          posts: first ? Array.from({ length: 16 }, (_, i) => feedPost('old-card-' + i))
            : oldPage ? [feedPost('late-old-response')] : [feedPost('fresh-after-prefetch')],
          boards: [], selectedBoard: null, hasMore: first,
          nextCursor: first ? 'page-2' : null, feedSeed: first || oldPage ? 'seed-old' : 'seed-new',
          mode: 'recommend', permissions: { canCreatePost: false, canCreateAnnouncement: false },
        } })
      } catch (e) {
        if (!oldPage) throw e
        // Chrome may already have cancelled the intercepted network request.
      } finally {
        if (oldPage) oldPageCompleted()
      }
    })
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({ content: bundle.js })
    const first = page.getByRole('heading', { name: 'old-card-0', exact: true })
    await first.waitFor()
    assert.deepEqual(cursors, [null])
    const sentinel = page.locator('.forum-discovery-sentinel')
    await sentinel.evaluate(el => window.scrollBy(0, el.getBoundingClientRect().top - innerHeight - 440))
    const spinner = page.locator('.forum-discovery-loading-more .xiaochenshu-feed-spinner')
    await spinner.waitFor()
    assert.deepEqual(cursors, [null, 'page-2'])
    const distance = await prefetchPosition
    assert.ok(distance > 300 && distance < 810, String(distance))
    await page.evaluate(() => window.scrollBy(0, 40))
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForFunction(() => window.scrollY < 2)
    const box = await first.boundingBox()
    assert.ok(box)
    const x = Math.round(box.x + Math.min(box.width / 2, 35)), y = Math.round(box.y - 45)
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (const delta of [14, 32, 55, 73, 87]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + delta }] })
    }
    await page.locator('.xiaochenshu-pull-overlay[data-armed=true]').waitFor()
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.getByRole('heading', { name: 'fresh-after-prefetch', exact: true }).waitFor()
    finishOldPage()
    await oldPageDone
    assert.equal(await page.getByRole('heading', { name: 'late-old-response', exact: true }).count(), 0)
    assert.equal(await first.count(), 0)
    assert.equal(await spinner.count(), 0)
    assert.deepEqual(cursors, [null, 'page-2', null])
    await context.close()
  } finally {
    await browser.close()
  }
})
