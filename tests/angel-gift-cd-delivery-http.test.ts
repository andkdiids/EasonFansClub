import * as assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { test, type TestContext } from 'node:test'
import { createAngelGiftCdDelivery } from '../lib/angel-gift-cd-delivery'

function syntheticWave() {
  const rate = 8_000
  const samples = rate
  const size = samples * 2
  const audio = Buffer.alloc(44 + size)
  audio.write('RIFF', 0); audio.writeUInt32LE(36 + size, 4)
  audio.write('WAVEfmt ', 8); audio.writeUInt32LE(16, 16)
  audio.writeUInt16LE(1, 20); audio.writeUInt16LE(1, 22)
  audio.writeUInt32LE(rate, 24); audio.writeUInt32LE(rate * 2, 28)
  audio.writeUInt16LE(2, 32); audio.writeUInt16LE(16, 34)
  audio.write('data', 36); audio.writeUInt32LE(size, 40)
  for (let i = 0; i < samples; i++) audio.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 300 / rate) * 1000), 44 + 2 * i)
  return audio
}

const endpoint = '/api/angel-gift/cd-preview'
const clip = { clipId: 'clip-fixture', revision: 'revision-blue', songId: 'song-fixture' }
const streamPath = endpoint + '/clip-fixture/audio?revision=revision-blue'
const selection = { campaignId: 'campaign-fixture', prizeId: 'prize-fixture' }
const authorized = { cookie: 'fixture-user=viewer-a' }

async function fixture(t: TestContext) {
  const audio = syntheticWave()
  let origin = ''
  let now = 1000
  let enabled = true
  let revoked = false
  let hide = false
  let switchInStat = false
  let switchInOpen = false
  let cancels = 0
  let wrongObject = false
  let reads = 0
  let authorizations = 0
  const opened: { start: number; end: number }[] = []
  const asset = { ...clip, assetId: 'private-fixture-only', assetVersion: 'immutable-storage-rev',
    size: audio.length, contentType: 'audio/wav' }
  const server = createServer(async (incoming, outgoing) => {
    const abort = new AbortController()
    outgoing.once('close', () => { if (!outgoing.writableFinished) abort.abort() })
    const headers = new Headers()
    for (const [key, value] of Object.entries(incoming.headers)) if (typeof value === 'string') headers.set(key, value)
    const options: RequestInit & { duplex?: 'half' } = { method: incoming.method, headers, signal: abort.signal }
    if (incoming.method === 'POST') { options.body = Readable.toWeb(incoming) as ReadableStream; options.duplex = 'half' }
    const request = new Request(origin + incoming.url, options)
    try {
      const r = incoming.url?.split('?')[0] === endpoint ? await delivery.preflight(request) : await delivery.stream(request, clip.clipId)
      outgoing.writeHead(r.status, Object.fromEntries(r.headers))
      if (r.body) await pipeline(Readable.fromWeb(r.body as Parameters<typeof Readable.fromWeb>[0]), outgoing)
      else outgoing.end()
    } catch { outgoing.destroy() }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  origin = 'http://127.0.0.1:' + address.port
  const delivery = createAngelGiftCdDelivery({
    siteOrigin: origin,
    enabled: () => enabled,
    now: () => now,
    async currentViewer(request) {
      authorizations += 1
      return request.headers.get('cookie') === authorized.cookie
        ? { id: 'viewer-a', sessionScope: (switchInStat && reads > 0) || (switchInOpen && opened.length > 0) ? 'scope-b' : 'scope-a' } : null
    },
    async lookup(viewer, query) {
      if (query.by === 'selection' && (query.selection.campaignId !== selection.campaignId || query.selection.prizeId !== selection.prizeId)) return null
      return {
        viewerId: viewer.id,
        selection,
        asset,
        policy: {
          viewerAllowed: true, visibility: hide ? 'HIDDEN' : 'BROWSABLE',
          binding: { ...clip, enabled: true, requestedMs: 1000, startMs: 5000 },
          song: { id: clip.songId, published: true, title: 'Generated tone', artist: 'Synthetic' },
          rights: { ...clip, approved: true, revoked, scope: 'ANGEL_GIFT_CD_PREVIEW', viewerInScope: true,
            startsAtMs: 500, expiresAtMs: 1500, excerptStartMs: 5000, excerptEndMs: 6000, evidenceRef: 'fixture-evidence-only' },
          clip: { ...clip, storage: 'PRIVATE_PRECLIPPED', verified: true, sourceStartMs: 5000, playableDurationMs: 1000 },
        },
      }
    },
    async statPrivateClip() {
      reads += 1
      return { assetVersion: wrongObject ? 'different-object' : asset.assetVersion, size: asset.size, contentType: asset.contentType }
    },
    async openPrivateClipSlice(storage, slice) {
      assert.equal(storage.assetId, asset.assetId)
      opened.push({ ...slice })
      return new ReadableStream<Uint8Array>({
        start(controller) { controller.enqueue(new Uint8Array(audio.subarray(slice.start, slice.end + 1))); if (!switchInOpen) controller.close() },
        cancel() { cancels += 1 },
      })
    },
  })
  const url = (path = streamPath) => origin + path
  const preflight = (overrides: RequestInit = {}, body: unknown = selection) => fetch(url(endpoint), {
    method: 'POST', headers: { ...authorized, origin, 'content-type': 'application/json' }, body: JSON.stringify(body), ...overrides,
  })
  return { audio, opened, url, preflight, getReads: () => reads, getAuthorizations: () => authorizations,
    hide: () => { hide = true }, revoke: () => { revoked = true }, expire: () => { now = 1500 },
    disable: () => { enabled = false }, driftDuringStat: () => { switchInStat = true }, wrongObject: () => { wrongObject = true }, driftDuringOpen: () => { switchInOpen = true }, getCancels: () => cancels }
}

test('loopback returns protected metadata, verified physical WAV, and bounded byte ranges', async (t) => {
  const f = await fixture(t)
  const meta = await f.preflight()
  assert.equal(meta.status, 200)
  assert.equal(meta.headers.get('cache-control'), 'private, no-store')
  const metadata = await meta.text()
  assert.deepEqual(JSON.parse(metadata), { ok: true, preview: { ...clip, streamPath, durationMs: 1000,
    expiresAtMs: 1500, title: 'Generated tone', artist: 'Synthetic' } })
  assert.doesNotMatch(metadata, /private-fixture|storage-rev|fixture-evidence/)
  assert.equal(f.opened.length, 0)
  const head = await fetch(f.url(), { method: 'HEAD', headers: authorized })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-length'), String(f.audio.length))
  assert.equal(await head.text(), '')
  assert.equal(f.opened.length, 0)
  const got = await fetch(f.url(), { headers: authorized })
  assert.equal(got.status, 200)
  assert.equal(got.headers.get('content-type'), 'audio/wav')
  const bytes = Buffer.from(await got.arrayBuffer())
  assert.deepEqual(bytes, f.audio)
  assert.equal(bytes.readUInt32LE(40) / bytes.readUInt32LE(28) * 1000, 1000)
  for (const [range, start, end] of [['bytes=0-43', 0, 43], ['bytes=44-47', 44, 47],
    ['bytes=-8', f.audio.length - 8, f.audio.length - 1], ['bytes=44-', 44, f.audio.length - 1]] as const) {
    const response = await fetch(f.url(), { headers: { ...authorized, range } })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('content-range'), `bytes ${start}-${end}/${f.audio.length}`)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), f.audio.subarray(start, end + 1))
  }
  const headRange = await fetch(f.url(), { method: 'HEAD', headers: { ...authorized, range: 'bytes=0-43' } })
  assert.equal(headRange.status, 206)
  assert.equal(await headRange.text(), '')
  assert.equal(f.opened.length, 5)
  for (const range of ['bytes=0-1,5-6', `bytes=${f.audio.length}-`, 'bytes=-0']) {
    const r = await fetch(f.url(), { headers: { ...authorized, range } })
    assert.equal(r.status, 416)
    assert.equal(r.headers.get('content-range'), `bytes */${f.audio.length}`)
    assert.equal(await r.text(), '')
  }
  assert.equal(f.opened.length, 5)
})

test('loopback default-off, hidden, anonymous, cross-site, expired and stale revision deny uniformly', async (t) => {
  const f = await fixture(t)
  const anonymous = await fetch(f.url())
  assert.equal(anonymous.status, 404)
  const denial = await anonymous.text()
  assert.equal(f.getReads(), 0)
  const forbidden = [
    await f.preflight({ headers: { ...authorized, origin: 'https://other.example', 'content-type': 'application/json' } }),
    await f.preflight({}, { ...selection, sourceUrl: 'https://other.example/full' }),
    await f.preflight({}, { ...selection, prizeId: 'missing' }),
    await fetch(f.url(streamPath + '&revision=second'), { headers: authorized }),
    await fetch(f.url(streamPath.replace('revision-blue', 'old-rev')), { headers: authorized }),
  ]
  f.hide()
  forbidden.push(await f.preflight(), await fetch(f.url(), { headers: authorized }))
  f.revoke()
  f.expire()
  forbidden.push(await fetch(f.url(), { headers: authorized }))
  f.disable()
  const before = f.getAuthorizations()
  forbidden.push(await fetch(f.url(), { headers: authorized }))
  assert.equal(f.getAuthorizations(), before)
  for (const r of forbidden) {
    assert.equal(r.status, 404)
    assert.equal(await r.text(), denial)
    assert.equal(r.headers.get('content-range'), null)
  }
  assert.equal(f.getReads(), 0)
  assert.equal(f.opened.length, 0)
})

test('loopback denies storage version drift and same-account context switch during storage IO', async (t) => {
  const invalidAsset = await fixture(t)
  invalidAsset.wrongObject()
  assert.equal((await invalidAsset.preflight()).status, 404)
  assert.equal((await fetch(invalidAsset.url(), { headers: authorized, method: 'HEAD' })).status, 404)
  assert.equal(invalidAsset.opened.length, 0)
  const changedView = await fixture(t)
  changedView.driftDuringStat()
  const r = await fetch(changedView.url(), { headers: { ...authorized, range: 'bytes=0-43' } })
  assert.equal(r.status, 404)
  assert.equal(r.headers.get('content-range'), null)
  assert.equal(changedView.opened.length, 0)
})

test('loopback cancels an opened slice when account scope has changed before response', async (t) => {
  const f = await fixture(t)
  f.driftDuringOpen()
  const response = await fetch(f.url(), { headers: { ...authorized, range: 'bytes=0-43' } })
  assert.equal(response.status, 404)
  assert.equal(response.headers.get('content-range'), null)
  assert.deepEqual(f.opened, [{ start: 0, end: 43 }])
  assert.equal(f.getCancels(), 1)
})
