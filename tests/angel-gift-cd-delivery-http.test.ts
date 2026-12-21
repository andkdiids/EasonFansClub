import * as assert from 'node:assert/strict'
import { test } from 'node:test'
import { cdDeliveryFixture as fixture, authorized, clip, selection, streamPath } from './fixtures/angel-gift-cd-loopback'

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
