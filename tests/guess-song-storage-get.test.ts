import assert from 'node:assert/strict'
import test from 'node:test'
import { streamGuessSongStorageGet } from '../lib/guess-song-storage-get'

test('private audio performs a single ranged GET without following or returning a signed URL', async () => {
  const signed = 'https://private.example.invalid/clip?signature=fixture'
  const operations: string[] = []
  const response = await streamGuessSongStorageGet(
    new Request('https://ecfc.example.invalid/audio', { headers: { Range: 'bytes=0-3' } }),
    async () => signed,
    async (input, init) => {
      operations.push(init?.method || '')
      assert.equal(input, signed)
      assert.equal(init?.redirect, 'error')
      assert.equal(init?.cache, 'no-store')
      assert.equal(new Headers(init?.headers).get('range'), 'bytes=0-3')
      return new Response('clip', { status: 206, headers: {
        'Content-Length': '4', 'Content-Range': 'bytes 0-3/9', Location: signed, 'Set-Cookie': 'secret=1',
      } })
    },
  )
  assert.equal(response.status, 206)
  assert.deepEqual(operations, ['GET'])
  assert.equal(response.headers.get('content-range'), 'bytes 0-3/9')
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  assert.match(response.headers.get('server-timing') || '', /^audio_store;dur=\d+, listen_sign;dur=\d+, listen_store_headers;dur=\d+$/)
  assert.equal(response.headers.has('location'), false)
  assert.equal(response.headers.has('set-cookie'), false)
  assert.equal(await response.text(), 'clip')
})

test('malformed multi-ranges never reach storage; unsatisfied ranges preserve byte length', async () => {
  const call = (range: string, read: typeof fetch) => streamGuessSongStorageGet(
    new Request('https://ecfc.example.invalid/audio', { headers: { Range: range } }), async () => 'https://private.example.invalid/', read,
  )
  const bad = await call('bytes=0-1,3-4', async () => { assert.fail('invalid range reached the object store') })
  assert.equal(bad.status, 416)
  const unsatisfied = await call('bytes=40-', async () => new Response('private', {
    status: 416, headers: { 'Content-Range': 'bytes */12' },
  }))
  assert.equal(unsatisfied.status, 416)
  assert.equal(unsatisfied.headers.get('content-range'), 'bytes */12')
  assert.equal(await unsatisfied.text(), '')
})

test('missing and invalid storage responses never return upstream error content', async () => {
  const request = new Request('https://ecfc.example.invalid/audio')
  for (const [status, result] of [[404, 404], [403, 502], [302, 502], [206, 502]]) {
    const response = await streamGuessSongStorageGet(request, async () => 'https://private.example.invalid/',
      async () => new Response('provider detail', { status }))
    assert.equal(response.status, result)
    assert.equal(await response.text(), '')
  }
})

test('whole 200 becomes the original endpoint 206 for bytes=0- without fetching twice', async () => {
  let fetches = 0
  const result = await streamGuessSongStorageGet(new Request('https://ecfc.example.invalid/audio', {
    headers: { Range: 'bytes=0-' },
  }), async () => 'https://private.example.invalid/', async () => {
    fetches++
    return new Response('clip', { headers: { 'Content-Length': '4', 'Content-Type': 'audio/mp4', ETag: '"etag"' } })
  }, async () => { assert.fail('unnecessary fallback') })
  assert.equal(fetches, 1)
  assert.equal(result.status, 206)
  assert.equal(result.headers.get('content-range'), 'bytes 0-3/4')
  assert.equal(result.headers.get('content-type'), 'audio/mp4')
  assert.equal(result.headers.get('etag'), '"etag"')
  assert.equal(await result.text(), 'clip')
})

test('iOS probe, suffix, and clamped Range retain exact returned windows', async () => {
  for (const [range, reply, n] of [['bytes=0-1', 'bytes 0-1/12', 2], ['bytes=-4', 'bytes 8-11/12', 4], ['bytes=9-100', 'bytes 9-11/12', 3]] as const) {
    const result = await streamGuessSongStorageGet(new Request('https://ecfc.example.invalid/audio', {
      headers: { Range: range },
    }), async () => 'https://private.example.invalid/', async () => new Response('0'.repeat(n), {
      status: 206, headers: { 'Content-Range': reply, 'Content-Length': String(n) },
    }), async () => { assert.fail('unnecessary fallback') })
    assert.equal(result.status, 206)
    assert.equal(result.headers.get('content-range'), reply)
    assert.equal((await result.arrayBuffer()).byteLength, n)
  }
})

test('ignored Range, mismatched window/framing, and missing 416 size can use the same authorized legacy path', async () => {
  for (const input of [
    new Response('long', { headers: { 'Content-Length': '4' } }),
    new Response('xx', { status: 206, headers: { 'Content-Range': 'bytes 1-2/4', 'Content-Length': '2' } }),
    new Response('xx', { status: 206, headers: { 'Content-Range': 'bytes 0-1/4', 'Content-Length': '1' } }),
    new Response('provider detail', { status: 416 }),
  ]) {
    let fallback = 0
    const result = await streamGuessSongStorageGet(new Request('https://ecfc.example.invalid/audio', {
      headers: { Range: 'bytes=0-1' },
    }), async () => 'https://private.example.invalid/', async () => input, async () => {
      fallback++
      return new Response('ok', { status: 206, headers: { 'Content-Range': 'bytes 0-1/4' } })
    })
    assert.equal(fallback, 1)
    assert.equal(result.status, 206)
    assert.equal(await result.text(), 'ok')
    assert.ok(input.bodyUsed, 'discarded upstream body was cancelled')
  }
})

test('failed storage transport never uses fallback or leaks details; explicit replay can succeed', async () => {
  let attempts = 0
  async function get() {
    return streamGuessSongStorageGet(new Request('https://ecfc.example.invalid/audio'), async () => 'https://private.example.invalid/?key=fixture',
      async () => {
        attempts++
        if (attempts === 1) throw new Error('storage private URL')
        return new Response('mp3', { headers: { 'Content-Length': '3' } })
      },
      async () => { assert.fail('automatic outage retry') },
    )
  }
  const failed = await get()
  assert.equal(failed.status, 502)
  assert.equal(await failed.text(), '')
  assert.equal(attempts, 1)
  const recovered = await get()
  assert.equal(recovered.status, 200)
  assert.equal(await recovered.text(), 'mp3')
  assert.equal(attempts, 2)
})
