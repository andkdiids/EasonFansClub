import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { resolvePostMediaCover, isStaticPostCoverUrl } from '../lib/post-media-cover'
import { buildFixtureBundle } from './fixtures/post-detail-harness'

const videoId = '1743b23b-5046-4435-9329-70a2d1e69029'
const video = '/api/media/post-video/' + videoId + '/cover'
const live = '/api/media/live-photo/fixture-live-001/cover'

test('static cover selection preserves saved video cover, Live Photo main image, and ordinary variants', () => {
  const v = resolvePostMediaCover({ id: 'v', type: 'IMAGE', url: video, thumbnail: '/other.webp' })
  assert.equal(v.mediaType, 'VIDEO')
  assert.ok(v.coverCandidates.includes(video))
  assert.ok(!v.coverCandidates.includes('/other.webp'), 'never swap the saved video asset cover')
  const l = resolvePostMediaCover({ id: 'l', type: 'LIVE_PHOTO', url: live, thumbnail: '/old-thumb.webp' })
  assert.equal(l.mediaType, 'LIVE_PHOTO')
  assert.match(l.coverUrl, /\/api\/media\/live-photo\/fixture-live-001\/cover$/)
  assert.ok(l.coverCandidates.includes('/old-thumb.webp'))
  const mismatched = resolvePostMediaCover({ id: 'l3', type: 'LIVE_PHOTO', url: live, livePhotoId: 'fixture-live-999', thumbnail: live })
  assert.match(mismatched.coverUrl, /fixture-live-999\/cover$/)
  assert.ok(!mismatched.coverCandidates.some(url => url.includes('fixture-live-001')))
  const fallback = resolvePostMediaCover({ id: 'l2', type: 'LIVE_PHOTO', url: live.replace('/cover', '/video'), thumbnail: null })
  assert.match(fallback.coverUrl, /\/api\/media\/live-photo\/fixture-live-001\/cover$/)
  const raw = resolvePostMediaCover({ id: 'r', type: 'VIDEO', url: 'https://media.ecfc.fans/media/original.mp4', thumbnail: null })
  assert.equal(raw.mediaType, 'VIDEO')
  assert.equal(raw.coverUrl, '')
  assert.equal(resolvePostMediaCover({ id: 'r', type: 'VIDEO', url: '/original.mov', thumbnail: '/chosen.webp' }).coverUrl, '/chosen.webp')
  assert.ok(!isStaticPostCoverUrl('blob:https://ecfc.fans/local'))
  assert.ok(!isStaticPostCoverUrl('file:///local/cover.jpg'))
  const still = resolvePostMediaCover({ id: 'i', type: 'IMAGE', url: '/cos/posts/fixture/source.webp', thumbnail: null })
  assert.match(still.coverUrl, /\/card\.webp$/)
  assert.match(still.coverCandidates[1], /\/source\.webp$/)
})

test('profile and collection cover cards use the shared bounded account-bound image', () => {
  const profile = readFileSync('components/profile/ProfileExperience.tsx', 'utf8')
  const groups = readFileSync('components/ProfilePostGroups.tsx', 'utf8')
  const api = readFileSync('app/api/users/[userId]/public-modules/route.ts', 'utf8')
  assert.match(profile, /<PostMediaCoverImage candidates=\{coverCandidates\}/)
  assert.doesNotMatch(profile, /<img src=\{cover\}/)
  assert.match(groups, /<PostMediaCoverImage/)
  assert.match(api, /const cover = resolvePostMediaCover\(row\)/)
  assert.match(profile, /aspectRatio: COVER_RATIO/)
})

test('Chromium loads static protected covers only with immutable account view; invalid covers do not request video or loop', {
  skip: process.env.POST_COVER_BROWSER_QA !== '1', timeout: 90_000,
}, async () => {
  const origin = 'http://post-qa.test'
  const bundle = await buildFixtureBundle(
    "import { createRoot } from 'react-dom/client'; import { PostMediaCoverImage } from './components/PostMediaCoverImage'; import { WebAccountMediaProvider } from './components/WebAccountMedia';" +
    "const g=new URLSearchParams(location.search).get('g') || '3';createRoot(document.getElementById('root')).render(<WebAccountMediaProvider origin={location.origin} documentView={{view:{containerId:'group-a',generation:g},legacyView:null}}>" +
    "<PostMediaCoverImage id='video' candidates={[" + JSON.stringify(video) + "]} fallback={<span id='video-fallback'>视频封面不可用</span>}/>" +
    "<PostMediaCoverImage id='live' candidates={[" + JSON.stringify(live) + "]} fallback={<span id='live-fallback'>实况封面不可用</span>}/>" +
    "<PostMediaCoverImage id='retry' candidates={['/missing.webp','/valid.webp','/do-not-fetch.mp4']} fallback={<span id='retry-fallback'>回退失败</span>}/>" +
    "<PostMediaCoverImage id='fail' candidates={['/missing-2.webp','/invalid.mov']} fallback={<span id='failed-cover'>媒体封面不可用</span>}/>" +
    "</WebAccountMediaProvider>)")
  const png = await sharp({create:{width:4,height:4,channels:3,background:'#123456'}}).png().toBuffer()
  const browser = await chromium.launch()
  let activeGeneration = '3'
  const requests: string[] = []
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    await page.route(origin + '/**', route => {
      const u = new URL(route.request().url())
      if (u.pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' })
      requests.push(u.pathname + u.search)
      if (u.pathname.startsWith('/api/media/')) {
        assert.equal(u.searchParams.get('ecfcAccountView'), 'group-a')
        return route.fulfill(u.searchParams.get('ecfcAccountGeneration') === activeGeneration
          ? { contentType: 'image/png', body: png }
          : { status: 409, json: { code: 'STALE_ACCOUNT_VIEW' } })
      }
      if (u.pathname === '/valid.webp') return route.fulfill({ contentType: 'image/png', body: png })
      return route.fulfill({ status: 404 })
    })
    const open = async (generation: string) => {
      await page.goto(origin + '/?g=' + generation)
      await page.addScriptTag({ content: bundle.js })
    }
    await open('3')
    await page.waitForFunction(() => ['video','live','retry'].every(id => (document.getElementById(id) as HTMLImageElement | null)?.naturalWidth === 4))
    await page.locator('#failed-cover').waitFor()
    assert.equal(await page.locator('#fail').count(), 0)
    assert.equal(requests.filter(path => path === '/missing.webp').length, 1)
    assert.equal(requests.filter(path => path === '/missing-2.webp').length, 1)
    assert.ok(!requests.some(path => /\.mp4|\.mov|\/video(?:\?|$)/i.test(path)))
    activeGeneration='4'
    await open('3')
    await page.locator('#video-fallback').waitFor()
    await page.locator('#live-fallback').waitFor()
    assert.equal(await page.locator('#video').count(),0)
    assert.equal(await page.locator('#live').count(),0)
    await open('4')
    await page.waitForFunction(() => ['video','live'].every(id => (document.getElementById(id) as HTMLImageElement | null)?.naturalWidth === 4))
    assert.ok(requests.filter(x => x.startsWith('/api/media/')).every(x => x.includes('ecfcAccountGeneration=')))
  } finally { await browser.close() }
})
