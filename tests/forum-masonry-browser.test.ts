import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'
import type { ForumDiscoveryPost, ForumDiscoveryResponse } from '../lib/forum-discovery'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { ForumDiscoveryHome } from './components/ForumDiscoveryHome'
  import { capturePostReturn, finishPostNavigation, notePostReturnPop, restorePostReturnVisit } from './lib/post-return-visit'
  const root = createRoot(document.getElementById('root'))
  const home = () => root.render(<ForumDiscoveryHome viewerScope="viewer:qa-masonry" />)
  document.addEventListener('click', capturePostReturn, true)
  addEventListener('popstate', (event) => {
    notePostReturnPop(event)
    home()
    restorePostReturnVisit()
  })
  window.__back = () => history.back()
  window.__navigate = (href) => { history.pushState(null, '', href); finishPostNavigation(); root.render(<div data-detail={href} style={{minHeight: 3500}}>详情测试</div>); window.scrollTo(0, 0) }
  home()
`
const date = '2026-12-04T04:00:00.000Z'
const list: ForumDiscoveryPost[] = Array.from({ length: 24 }, (_, i) => {
  const type = i % 4
  const title = ['置顶的文字艺术封面', '横版', '竖版图片与较长的帖子标题自然换行试验', '视频封面'][type]
  return {
    id: 'layout-' + i, title: title + ' · ' + i, contentPreview: '', contentImages: [], ipRegion: null,
    viewCount: 2, likeCount: 0, favoriteCount: 0, replyCount: 0, isPinned: i === 0, isFeatured: false,
    createdAt: date, publishedAt: date, updatedAt: date, expiresAt: null, topics: [], likedByMe: false,
    favoritedByMe: false, media: [], sticker: null, mediaSummary: { imageCount: type === 1 || type === 2 ? 1 : 0, gifCount: 0, videoCount: type === 3 ? 1 : 0 },
    board: { name: 'E院广场', slug: 'forum' }, author: { id: 'user-' + i, uid: i + 101, nickname: '样例', displayName: 'E院院友', avatarUrl: null, level: 1 },
    isArtisticTextCover: type === 0,
    cover: !type ? null : { url: 'http://post-qa.test/media/' + type + '.svg', width: type === 2 ? 500 : 1100, height: type === 2 ? 1000 : 600, mediaType: type === 3 ? 'VIDEO' : 'IMAGE' },
  }
})
const original = process.env.FORUM_MASONRY_BASELINE
const out = process.env.FORUM_MASONRY_EVIDENCE

test('real discovery cards pack independently, preserve covers and keep position across interaction and paging', {
  skip: process.env.FORUM_MASONRY_QA !== '1', timeout: 150000,
}, async () => {
  if (out) await mkdir(out, { recursive: true })
  if (original) assert.match(original, /^[a-f0-9]{40}$/)
  const stub = 'tests/fixtures/next-navigation-stub.ts'
  const nav = (await readFile(stub, 'utf8')).replace('window.location.assign(href)', ';(window as unknown as { __navigate: (value: string) => void }).__navigate(href)')
  const overrides = new Map([[resolve(stub), nav]])
  const file = 'components/ForumDiscoveryHome.tsx'
  const css = await productionCss()
  const after = await buildFixtureBundle(entry, overrides)
  const before = original ? await buildFixtureBundle(entry, new Map([...overrides, [resolve(file), execFileSync('git', ['show', original + ':' + file], { encoding: 'utf8' })]])) : null
  for (const [engine, width] of [[chromium, 1440], [chromium, 920], [chromium, 390], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      for (const [version, bundle] of (before && (width === 1440 || width === 390 && engine === chromium) ? [['before', before], ['after', after]] : [['after', after]]) as Array<[string, typeof after]>) {
        const stem = version + '-' + engine.name() + '-' + width
        const context = await browser.newContext({
          viewport: { width, height: 810 },
          ...(out && version === 'after' && (width === 1440 || width === 390 && engine === chromium) ? { recordVideo: { dir: out, size: { width, height: 810 } } } : {}),
        })
        await serveShell(context, css + '\n' + bundle.css)
        const page = await context.newPage()
        let feedCalls = 0
        let likes = 0
        await page.route('**/api/forum/discover', async (route) => {
          const body = route.request().postDataJSON()
          if (body.mode !== 'recommend') return route.fulfill({ json: {
            mode: body.mode, posts: [], boards: [], selectedBoard: null,
            feedSeed: null, nextCursor: null, hasMore: false,
            permissions: { canCreatePost: false, canCreateAnnouncement: false }, trendingTopics: [],
          } })
          feedCalls++
          const second = Boolean(body.cursor)
          const payload: ForumDiscoveryResponse = {
            mode: 'recommend', posts: list.slice(second ? 12 : 0, second ? 24 : 12), boards: [], selectedBoard: null,
            feedSeed: 'forum-masonry-fixture', nextCursor: second ? null : 'page-two', hasMore: !second,
            permissions: { canCreatePost: false, canCreateAnnouncement: false }, trendingTopics: [],
          }
          await route.fulfill({ json: payload })
        })
        await page.route('**/text-covers/*/*.svg', async (route) => {
          const [, , version, name] = new URL(route.request().url()).pathname.split('/')
          assert.match(version, /^v[12]$/)
          assert.match(name, /^[a-z0-9-]+\.svg$/)
          return route.fulfill({ contentType: 'image/svg+xml', body: await readFile(join(process.cwd(), 'public', 'text-covers', version, name)) })
        })
        await page.route('**/media/*.svg', async (route) => {
          const kind = Number(route.request().url().slice(-5, -4))
          const portrait = kind === 2
          const w = portrait ? 500 : 1100, h = portrait ? 1000 : 600
          await new Promise((done) => setTimeout(done, 220))
          await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="'+(['','#bdd5ee','#bec8a8','#d8b9c7'][kind])+'"/><circle cx="50%" cy="48%" r="19%" fill="#435865"/><text x="50%" y="83%" text-anchor="middle" font-family="sans-serif" font-size="44" fill="#304658">'+(['','LANDSCAPE','PORTRAIT','VIDEO POSTER'][kind])+'</text></svg>' })
        })
        await page.route('**/api/posts/*/like', (route) => {
          const added = route.request().method() === 'POST'; likes++
          return route.fulfill({ json: { isLiked: added, likeCount: added ? 1 : 0 } })
        })
        await page.goto('http://post-qa.test/')
        if (width === 390 && version === 'after' && engine === webkit) await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
        await page.addScriptTag({ content: bundle.js })
        const cards = page.locator('.forum-discovery-card')
        await cards.nth(11).waitFor()
        if (version === 'after') await page.locator('[data-forum-masonry="ready"]').waitFor()
        const geometry = () => cards.evaluateAll((nodes) => nodes.map((node) => {
          const rect = node.getBoundingClientRect(), footer = node.querySelector('.forum-discovery-card-meta')!.getBoundingClientRect()
          return { x: Math.round(rect.left), y: Math.round(rect.top + scrollY), height: Math.round(rect.height), aboveBottom: Math.round(rect.bottom - footer.bottom) }
        }))
        const initial = await geometry()
        await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.forum-discovery-card img.forum-discovery-cover-image')].slice(0, 2).every((image) => image.complete && image.naturalWidth > 0))
        await page.waitForFunction(() => document.querySelector<HTMLImageElement>('.art-post-cover-art')?.naturalWidth === 360)
        console.log(JSON.stringify({ version, width, engine: engine.name(), firstCardCount: initial.length, maxBottomWhitespace: Math.max(...initial.map((item) => item.aboveBottom)) }))
        if (out) await page.screenshot({ path: join(out, stem + '.png'), fullPage: false })
        if (version === 'before') {
          if (width === 1440) assert.ok(initial[1].aboveBottom > 20, 'old desktop stretches the card well below its footer')
        } else {
          const expectedColumns = width >= 1320 ? 5 : width >= 1100 ? 4 : width >= 768 ? 3 : 2
          assert.equal(new Set(initial.map((item) => item.x)).size, expectedColumns)
          assert.ok(initial.every((item) => item.aboveBottom <= 2), 'card bottom follows its footer')
          assert.ok(initial.every((item, i) => i === 0 || item.y >= initial[i - 1].y), 'DOM keyboard order tracks top-to-bottom visual order')
          assert.ok(initial[expectedColumns].y < Math.max(...initial.slice(0, expectedColumns).map((item) => item.y + item.height)), 'next card starts before the highest first-row card ends')
          assert.deepEqual((await geometry()).slice(0, 8), initial.slice(0, 8), 'late images do not move reserved covers')
          const like = cards.first().locator('button[aria-pressed]')
          await like.click()
          await page.waitForFunction(() => document.querySelector('.forum-discovery-card button[aria-pressed]')?.getAttribute('aria-pressed') === 'true')
          await like.click()
          await page.waitForFunction(() => document.querySelector('.forum-discovery-card button[aria-pressed]')?.getAttribute('aria-pressed') === 'false')
          assert.equal(likes, 2)
          assert.deepEqual((await geometry()).slice(0, 8), initial.slice(0, 8))
          assert.match(await cards.first().innerText(), /置顶/)
          await cards.first().locator('a').focus()
          const avatar = cards.first().locator('button.ecfc-post-profile-avatar-trigger')
          const nickname = cards.first().locator('button.ecfc-post-profile-name-trigger')
          await page.keyboard.press('Tab')
          assert.equal(await avatar.evaluate((el) => el === document.activeElement), true, 'avatar profile card is reachable after the post link')
          await page.keyboard.press('Tab')
          assert.equal(await nickname.evaluate((el) => el === document.activeElement), true, 'nickname profile card is reachable after the avatar')
          await page.keyboard.press('Tab')
          assert.equal(await like.evaluate((el) => el === document.activeElement), true)
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
          await cards.nth(23).waitFor()
          assert.equal(feedCalls, 2)
          assert.deepEqual((await geometry()).slice(0, 12), initial.slice(0, 12), 'appending newer page does not move rendered cards')
          const open = cards.nth(12).locator('a').first()
          await open.scrollIntoViewIfNeeded()
          const scroll = await page.evaluate(() => window.scrollY)
          assert.ok(scroll > 100)
          await open.click()
          assert.match(await page.locator('[data-detail]').getAttribute('data-detail') || '', /\/posts\/layout-12/)
          await page.evaluate(() => (window as unknown as { __back: () => void }).__back())
          await cards.nth(23).waitFor()
          await page.waitForFunction((y) => Math.abs(window.scrollY - y) < 5, scroll)
          assert.equal(feedCalls, 2, 'warm detail return restores loaded pages without fetching again')
        }
        const clip = page.video()
        await context.close()
        if (out) await clip?.saveAs(join(out, stem + '.webm'))
      }
    } finally { await browser.close() }
  }
})
