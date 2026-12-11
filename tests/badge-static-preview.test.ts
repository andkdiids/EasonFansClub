import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import { firstFrameBadgePreview, readBoundedBadgeImage, MAX_BADGE_SOURCE_BYTES } from '../lib/badge-static-preview'
import { getBadgeStaticUrl, isPublicBadgeKey } from '../lib/badge-static-url'
import { GET } from '../app/api/badge-static/route'

const key = 'badges/example-user/deadbeef.webp'
const urls = [
  'https://media.ecfc.fans/media/' + key,
  'https://ecfc-1306412725.cos.ap-guangzhou.myqcloud.com/' + key,
  '/cos/' + key,
]
const gif = Buffer.from(
  '47494638396101000100800000ff000000ff00' +
  '21f90400010000002c0000000001000100000202440100' +
  '21f90400010000002c00000000010001000002024c0100' + '3b',
  'hex',
)
const read = (file: string) => readFileSync(file, 'utf8')

test('only public badge object keys become static preview sources', () => {
  for (const source of urls) assert.equal(getBadgeStaticUrl(source), '/api/badge-static?key=badges%2Fexample-user%2Fdeadbeef.webp')
  for (const source of [
    'https://evil.invalid/media/' + key, 'https://media.ecfc.fans.evil.invalid/media/' + key,
    urls[0] + '?secret=abc', urls[0] + '#frag', '/cos/private/attachment.png',
    '/cos/badges/%2e%2e/private.png', '/cos/badges/example-user/a.svg', '/cos/badges/user%2Fid.gif',
    '/cos/badges/user/path/extra/image.jpg', 'data:image/png;base64,abc',
  ]) assert.equal(getBadgeStaticUrl(source), null, source)
  assert.equal(isPublicBadgeKey('../badges/foo.png'), false)
})

test('real animated GIF and WebP decode to lossless first-frame-only raster', async () => {
  const webp = await sharp(gif, { animated: true }).webp({ lossless: true }).toBuffer()
  for (const source of [gif, webp]) {
    assert.equal((await sharp(source, { animated: true }).metadata()).pages, 2)
    const frame = await firstFrameBadgePreview(source)
    const decoded = await sharp(frame, { animated: true }).raw().toBuffer({ resolveWithObject: true })
    assert.equal(decoded.info.height, 1)
    assert.deepEqual([...decoded.data.subarray(0, 3)], [255, 0, 0])
  }
  const png = await sharp({ create: { width: 160, height: 80, channels: 4, background: {r:3,g:71,b:190,alpha:0.4} } }).png().toBuffer()
  const out = await sharp(await firstFrameBadgePreview(png)).metadata()
  assert.deepEqual([out.width, out.height, out.hasAlpha], [96, 48, true])
  await assert.rejects(firstFrameBadgePreview(Buffer.from('<svg/>')), /UNSUPPORTED/)
})

test('transport enforces byte caps for both stated length and streamed data', async () => {
  await assert.rejects(readBoundedBadgeImage(new Response(new Uint8Array(3), { headers: { 'content-length': String(MAX_BADGE_SOURCE_BYTES + 1) } })), /UNAVAILABLE/)
  await assert.rejects(readBoundedBadgeImage(new Response(new Uint8Array(MAX_BADGE_SOURCE_BYTES + 1))), /TOO_LARGE/)
})

test('public preview endpoint rejects other keys and coalesces a cold badge into one fixed-media fetch', async (ctx) => {
  const calls: string[] = []
  ctx.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(String(input))
    assert.equal(init?.redirect, 'error')
    assert.ok(init?.signal)
    return new Response(new Uint8Array(gif))
  })
  const req = (param: string) => new Request('https://www.ecfc.fans/api/badge-static?' + param)
  for (const param of ['key=private%2Fa.png', 'key=badges/a.png&key=badges/b.png', 'key=badges/a.png&url=https://evil.invalid/']) {
    assert.equal((await GET(req(param))).status, 404)
  }
  assert.equal(calls.length, 0)
  const valid = req('key=badges%2Fsummary-test%2Fasset.gif')
  const results = await Promise.all(Array.from({ length: 25 }, () => GET(valid)))
  assert.equal(calls.length, 1)
  assert.match(calls[0], /^https:\/\/[^/]+\/media\/badges\/summary-test\/asset\.gif$/)
  for (const item of results) {
    assert.equal(item.status, 200)
    assert.equal(item.headers.get('content-type'), 'image/webp')
    assert.match(item.headers.get('cache-control') || '', /s-maxage=86400/)
    assert.equal((await sharp(Buffer.from(await item.arrayBuffer())).metadata()).height, 1)
  }
  assert.equal((await GET(valid)).status, 200)
  assert.equal(calls.length, 1)
})

test('feed and chat use the dedicated lightweight mode, while other consumers keep existing projections', () => {
  assert.match(read('app/api/friends/activity/route.ts'), /getFirstEquippedBadgeForUsers\(activities/)
  assert.match(read('app/api/direct-conversations/route.ts'), /badgeDisplay'\) === 'summary'[\s\S]{0,150}getFirstEquippedBadgeForUsers[\s\S]{0,65}getEquippedBadgesForUsers/)
  assert.match(read('components/FriendActivityPanel.tsx'), /badgePresentation="summary"/)
  assert.match(read('components/FriendDock.tsx'), /badge=\{peer.equippedBadge\} badgePresentation="summary"/)
  assert.match(read('components/FriendDock.tsx'), /badge=\{chatFriend.equippedBadge\} badgePresentation="summary"/)
  assert.doesNotMatch(read('components/BadgeExhibitionHall.tsx'), /badgePresentation="summary"/)
  const summary = read('lib/badge-service.ts').split('export async function getFirstEquippedBadgeForUsers')[1].split('export async function getEquippedBadgesForUser(')[0]
  assert.match(summary, /result\.has\(row\.userId\)/)
  assert.match(summary, /resolveBadgeVisibility/)
  assert.doesNotMatch(summary, /BadgeRule|PharmacyPrize|acquisitionDescription|description:/)
})
