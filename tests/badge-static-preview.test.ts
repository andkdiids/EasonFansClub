import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import sharp from 'sharp'
import { firstFrameBadgePreview, readBoundedBadgeImage, MAX_BADGE_SOURCE_BYTES } from '../lib/badge-static-preview'
import { getBadgeStaticUrl, isPublicBadgeKey } from '../lib/badge-static-url'
import { createStaticBadgeHandler } from '../lib/badge-static-handler'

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

const req = (param: string, ip = 'normal') => new Request('https://www.ecfc.fans/api/badge-static?' + param, {
  headers: { 'x-fixture-ip': ip },
})
const requestKey = (key: string, ip?: string) => req('key=' + encodeURIComponent(key), ip)
const caller = (request: Request) => request.headers.get('x-fixture-ip') || 'unknown'

test('publication gate rejects other keys and coalesces cold approved art into one media fetch', async () => {
  const calls: string[] = []
  const valid = 'badges/summary-test/asset.gif'
  const drafts = 'badges/summary-test/unpublished.gif'
  let catalogReads = 0
  const get = createStaticBadgeHandler({
    caller,
    loadPublished: async () => { catalogReads += 1; return new Map([[valid, 'v1']]) },
    fetchPublished: async key => {
      calls.push(key)
      return new Response(new Uint8Array(gif))
    },
  })
  for (const param of ['key=private%2Fa.png', 'key=badges/a.png&key=badges/b.png', 'key=badges/a.png&url=https://evil.invalid/']) {
    assert.equal((await get(req(param))).status, 404)
  }
  assert.equal(catalogReads, 0)
  assert.equal((await get(requestKey(drafts))).status, 404)
  assert.deepEqual(calls, [])
  const results = await Promise.all(Array.from({ length: 25 }, () => get(requestKey(valid))))
  assert.equal(catalogReads, 1)
  assert.deepEqual(calls, [valid])
  for (const item of results) {
    assert.equal(item.status, 200)
    assert.equal(item.headers.get('content-type'), 'image/webp')
    assert.equal(item.headers.get('cache-control'), 'private, max-age=10, must-revalidate')
    assert.equal((await sharp(Buffer.from(await item.arrayBuffer())).metadata()).height, 1)
  }
  assert.equal((await get(requestKey(valid))).status, 200)
  assert.deepEqual(calls, [valid])
  const endpoint = read('app/api/badge-static/route.ts')
  assert.match(endpoint, /visibility: 'PUBLIC', isActive: true, isEnabled: true, isWearable: true/)
  assert.match(endpoint, /getClientIpResolution\(request\)\.ip/)
  assert.match(endpoint, /fetch\(buildPublicMediaUrl\(key\)/)
  assert.match(endpoint, /redirect: 'error'/)
})

test('revocation clears access to warm bytes and requests that span a catalog generation', async () => {
  const valid = 'badges/revocation/asset.gif'
  let tick = 0
  let include = true
  let outage = false
  let fetches = 0
  let finish = () => {}
  let blocked = false
  const get = createStaticBadgeHandler({
    caller, now: () => tick,
    loadPublished: async () => {
      if (outage) throw new Error('catalog failed')
      return new Map(include ? [[valid, 'v1']] : [])
    },
    fetchPublished: async () => {
      fetches += 1
      if (blocked) await new Promise<void>(resolve => { finish = resolve })
      return new Response(new Uint8Array(gif))
    },
  })
  assert.equal((await get(requestKey(valid))).status, 200)
  tick += 31_000
  include = false
  assert.equal((await get(requestKey(valid))).status, 404)
  assert.equal(fetches, 1)
  tick += 31_000
  include = true
  outage = true
  assert.equal((await get(requestKey(valid))).status, 404)
  assert.equal(fetches, 1)
  outage = false
  blocked = true
  tick += 310_000
  const late = get(requestKey(valid))
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal(fetches, 2)
  tick += 31_000
  include = false
  finish()
  assert.equal((await late).status, 404)
})

test('per-caller request and cold concurrency budgets preserve access for another visitor', async () => {
  const keys = Array.from({ length: 18 }, (_, i) => 'badges/queue/art-' + i + '.gif')
  let rush = true
  let release = () => {}
  const held = new Promise<void>(resolve => { release = resolve })
  let maximum = 0
  let active = 0
  const get = createStaticBadgeHandler({
    caller,
    loadPublished: async () => new Map(keys.map(key => [key, 'v1'])),
    fetchPublished: async () => {
      active += 1
      maximum = Math.max(maximum, active)
      if (rush) await held
      active -= 1
      return new Response(new Uint8Array(gif))
    },
  })
  const burst = keys.slice(0, 12).map(key => get(requestKey(key, 'one')))
  const capped = get(requestKey(keys[13], 'one'))
  const other = get(requestKey(keys[14], 'two'))
  await new Promise<void>(resolve => setImmediate(resolve))
  assert.equal((await capped).status, 429)
  assert.equal(maximum, 5)
  rush = false
  release()
  assert.ok((await Promise.all(burst)).every(response => response.status === 200))
  assert.equal((await other).status, 200)
  for (let i = 0; i < 180; i++) assert.equal((await get(requestKey('badges/guess/unknown.gif', 'three'))).status, 404)
  assert.equal((await get(requestKey(keys[0], 'three'))).status, 429)
  assert.equal((await get(requestKey(keys[0], 'two'))).status, 200)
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

test('revision-aware immutable previews avoid five-minute cold bursts without widening publication TTL', async () => {
  const uuidA = '00000000-1111-2222-3333-444444444444'
  const uuidB = '11111111-2222-3333-4444-555555555555'
  const upload = 'badges/owner/' + uuidA + '.png'
  const poster = 'badges/motion-posters/' + uuidA + '/' + uuidB + '.webp'
  const legacy = 'badges/owner/old.png'
  let tick = 0
  let revision = 'v1'
  let include = true
  let outage = false
  let catalogReads = 0
  const calls = new Map<string, number>()
  const get = createStaticBadgeHandler({
    caller, now: () => tick,
    loadPublished: async () => {
      catalogReads++
      if (outage) throw Error('test catalog outage')
      return new Map([[poster, 'v1'], [legacy, 'v1'], ...(include ? [[upload, revision] as [string,string]] : [])])
    },
    fetchPublished: async k => {
      calls.set(k, (calls.get(k) || 0) + 1)
      return new Response(new Uint8Array(gif))
    },
  })
  for (const k of [upload, poster, legacy]) assert.equal((await get(requestKey(k))).status, 200)
  tick = 301_000
  for (const k of [upload, poster, legacy]) assert.equal((await get(requestKey(k))).status, 200)
  assert.deepEqual([calls.get(upload), calls.get(poster), calls.get(legacy)], [1, 1, 2])
  assert.equal(catalogReads, 2)
  // A reference/revision change invalidates the warm bytes at the ordinary catalog boundary.
  revision = 'v2'
  tick += 31_000
  assert.equal((await get(requestKey(upload))).status, 200)
  assert.equal(calls.get(upload), 2)
  include = false
  tick += 31_000
  assert.equal((await get(requestKey(upload))).status, 404)
  assert.equal(calls.get(upload), 2)
  include = true
  tick += 31_000
  assert.equal((await get(requestKey(upload))).status, 200)
  assert.equal(calls.get(upload), 3)
  outage = true
  tick += 31_000
  assert.equal((await get(requestKey(poster))).status, 404)
  outage = false
  tick += 6_000
  assert.equal((await get(requestKey(poster))).status, 200)
  assert.equal(calls.get(poster), 2)
  tick += 1_800_001
  assert.equal((await get(requestKey(poster))).status, 200)
  assert.equal(calls.get(poster), 3)
})

test('an in-flight old revision cannot seed or serve the new revision cache', async () => {
  const key = 'badges/owner/00000000-1111-2222-3333-444444444444.png'
  let tick = 0
  let revision = 'v1'
  let fetches = 0
  let finish = () => {}
  let started = () => {}
  const began = new Promise<void>(resolve => { started = resolve })
  const get = createStaticBadgeHandler({
    caller, now: () => tick,
    loadPublished: async () => new Map([[key, revision]]),
    fetchPublished: async () => {
      if (++fetches === 1) {
        started()
        await new Promise<void>(resolve => { finish = resolve })
      }
      return new Response(new Uint8Array(gif))
    },
  })
  const old = get(requestKey(key, 'old'))
  await began
  revision = 'v2'
  tick += 31_000
  assert.equal((await get(requestKey(key, 'new'))).status, 503)
  assert.equal(fetches, 1)
  finish()
  assert.equal((await old).status, 404)
  assert.equal((await get(requestKey(key, 'new'))).status, 200)
  assert.equal((await get(requestKey(key, 'other'))).status, 200)
  assert.equal(fetches, 2)
})

test('bounded LRU keeps hot art while evicting cold bytes before exceeding four MiB', async () => {
  const raw = Buffer.alloc(96 * 96 * 4)
  // Pseudorandom fixture, no external/user artwork.
  let x = 0x13579bdf
  for (let i = 0; i < raw.length; i++) {
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5
    raw[i] = x & 255
  }
  const png = await sharp(raw, { raw: { width: 96, height: 96, channels: 4 } }).png().toBuffer()
  const preview = await firstFrameBadgePreview(png)
  const capacity = Math.floor(4 * 1024 * 1024 / preview.length)
  assert.ok(capacity > 2 && capacity < 128)
  const keys = Array.from({length: capacity + 1}, (_, i) => 'badges/cache-test/art-' + i + '.png')
  const calls = new Map<string, number>()
  const get = createStaticBadgeHandler({
    caller, now: () => 0,
    loadPublished: async () => new Map(keys.map(k => [k, 'v1'])),
    fetchPublished: async k => {
      calls.set(k, (calls.get(k) || 0) + 1)
      return new Response(new Uint8Array(png))
    },
  })
  for (let i = 0; i < capacity; i++) assert.equal((await get(requestKey(keys[i], 'fixture-' + i))).status, 200)
  assert.equal((await get(requestKey(keys[0], 'hot'))).status, 200)
  assert.equal((await get(requestKey(keys[capacity], 'last'))).status, 200)
  assert.equal((await get(requestKey(keys[0], 'hot'))).status, 200)
  assert.equal(calls.get(keys[0]), 1)
  assert.equal((await get(requestKey(keys[1], 'cold'))).status, 200)
  assert.equal(calls.get(keys[1]), 2)
})
