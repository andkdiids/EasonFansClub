import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { currentMobileHomeHeroImage, currentMobileHomeHeroSlides } from '../lib/mobile-home-hero'
import type { SiteHeroSlide } from '../lib/site-config'

const slide = (overrides: Partial<SiteHeroSlide> = {}): SiteHeroSlide => ({
  title: '', subtitle: '', buttonText: '', href: '', imageUrl: '',
  isVisible: true, sortOrder: 1, ...overrides,
})

test('mobile uses the first visible Hero under canonical Web slide ordering', () => {
  const config = { heroSlides: [
    slide({ sortOrder: 3, imageUrl: 'https://media.ecfc.fans/third.webp' }),
    slide({ sortOrder: 1, isVisible: false, imageUrl: 'https://media.ecfc.fans/hidden.webp' }),
    slide({ sortOrder: 2,
      desktopHeroMedia: { mediaType: 'STATIC_IMAGE', imageUrl: '', mediaUrl: 'https://media.ecfc.fans/desktop.webp', posterUrl: '', sourceUrl: '', posterSourceUrl: '' },
      mobileHeroMedia: { mediaType: 'STATIC_IMAGE', imageUrl: '', mediaUrl: 'https://media.ecfc.fans/mobile.webp', posterUrl: '', sourceUrl: '', posterSourceUrl: '' },
    }),
  ] }
  assert.equal(currentMobileHomeHeroImage(config), 'https://media.ecfc.fans/mobile.webp')
  assert.equal(currentMobileHomeHeroImage({ heroSlides: [] }), null)
})

test('video rows use an existing still poster and no visible row returns null', () => {
  assert.equal(currentMobileHomeHeroImage({ heroSlides: [slide({ mediaType: 'VIDEO', mediaUrl: 'https://media.ecfc.fans/video.mp4', posterUrl: 'https://media.ecfc.fans/poster.webp' })] }), 'https://media.ecfc.fans/poster.webp')
  assert.equal(currentMobileHomeHeroImage({ heroSlides: [slide({ isVisible: false, imageUrl: 'https://media.ecfc.fans/hidden.webp' })] }), null)
})

test('public GET is anonymous read-only, returns compatible imageUrl and slides, and does not cache a stale config', () => {
  const route = readFileSync('app/api/mobile/home-hero/route.ts', 'utf8')
  assert.match(route, /export async function GET\(\)/)
  assert.match(route, /getSiteAppearance\(\{ cache: 'no-store' \}\)/)
  assert.match(route, /\{ imageUrl: slides\[0\]\?\.imageUrl \?\? null, slides \}/)
  assert.match(route, /Cache-Control': 'public, no-store, max-age=0'/)
  assert.doesNotMatch(route, /requireAdmin|resolveRequestAuth|cookies\(|export async function (POST|PATCH|PUT|DELETE)/)
  assert.deepEqual(currentMobileHomeHeroSlides({ heroSlides: [] }), [])
})

test('all usable visible images follow Web order and preserve the legacy first image', () => {
  const url = (file: string) => 'https://media.ecfc.fans/' + file
  const config = { heroSlides: [
    slide({ sortOrder: 6, imageUrl: url('third.webp') }),
    slide({ sortOrder: 1, isVisible: false, imageUrl: url('secret.webp') }),
    slide({ sortOrder: 2, imageUrl: '' }),
    slide({ sortOrder: 3, imageUrl: url('legacy.webp'),
      mobileHeroMedia: { mediaType: 'STATIC_IMAGE', imageUrl: '', mediaUrl: url('mobile.webp'), posterUrl: '', sourceUrl: '', posterSourceUrl: '' },
      desktopHeroMedia: { mediaType: 'STATIC_IMAGE', imageUrl: '', mediaUrl: url('desktop.webp'), posterUrl: '', sourceUrl: '', posterSourceUrl: '' } }),
    slide({ sortOrder: 4, mediaType: 'VIDEO', mediaUrl: url('movie.mp4'), posterUrl: url('poster.webp') }),
    slide({ sortOrder: 5, imageUrl: url('third.webp') }),
    slide({ sortOrder: 7, imageUrl: 'javascript:bad' }),
    slide({ sortOrder: 8, mediaType: 'VIDEO', mediaUrl: url('no-poster.mp4') }),
    slide({ sortOrder: 9, imageUrl: url('fake.mov') }),
    slide({ sortOrder: 10, imageUrl: 'http://media.ecfc.fans/insecure.webp' }),
    slide({ sortOrder: 11, mobileHeroMedia: { mediaType: 'VIDEO', mediaUrl: url('video.mp4'), imageUrl: url('video.mp4'), posterUrl: '', sourceUrl: '', posterSourceUrl: '' },
      desktopHeroMedia: { mediaType: 'STATIC_IMAGE', imageUrl: url('desktop-fallback.webp'), mediaUrl: '', posterUrl: '', sourceUrl: '', posterSourceUrl: '' } }),
  ] }
  const slides = currentMobileHomeHeroSlides(config)
  assert.deepEqual(slides, ['mobile.webp','poster.webp','third.webp','desktop-fallback.webp'].map(file => ({ imageUrl: url(file) })))
  assert.equal(currentMobileHomeHeroImage(config), slides[0].imageUrl)
  assert.deepEqual(currentMobileHomeHeroSlides({ heroSlides: [] }), [])
})