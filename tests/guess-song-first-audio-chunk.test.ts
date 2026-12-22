import assert from 'node:assert/strict'
import test from 'node:test'
import { guardGuessSongFirstAudioChunk } from '../lib/guess-song-first-audio-chunk'

test('receipt is recorded on the first real chunk only and blocks bytes until it resolves', async () => {
  let source!: ReadableStreamDefaultController<Uint8Array>
  let accept!: (allowed: boolean) => void
  let markCalled!: () => void
  const marking = new Promise<void>(resolve => { markCalled = resolve })
  const allowed = new Promise<boolean>(resolve => { accept = resolve })
  let marks = 0
  const response = guardGuessSongFirstAudioChunk(new Response(new ReadableStream<Uint8Array>({
    start(controller) { source = controller },
  }), { status: 206, headers: { 'Content-Range': 'bytes 0-1/2' } }), () => {
    marks++
    markCalled()
    return allowed
  })
  assert.equal(marks, 0)
  const reader = response.body!.getReader()
  const first = reader.read()
  source.enqueue(new Uint8Array(0))
  await Promise.resolve()
  assert.equal(marks, 0)
  source.enqueue(Uint8Array.of(4))
  await marking
  let delivered = false
  void first.then(() => { delivered = true })
  await Promise.resolve()
  assert.equal(delivered, false)
  accept(true)
  assert.deepEqual((await first).value, Uint8Array.of(4))
  source.enqueue(Uint8Array.of(5))
  source.close()
  assert.deepEqual((await reader.read()).value, Uint8Array.of(5))
  assert.equal((await reader.read()).done, true)
  assert.equal(marks, 1)
  assert.equal(response.headers.get('content-range'), 'bytes 0-1/2')
})

test('empty, failed or cancelled transfers cannot produce a receipt', async () => {
  const unexpected = async () => assert.fail('recorded a false receipt')
  const empty = guardGuessSongFirstAudioChunk(new Response(''), unexpected)
  assert.equal(await empty.text(), '')
  const missing = new Response(null, { status: 404 })
  assert.equal(guardGuessSongFirstAudioChunk(missing, unexpected), missing)
  let cancelled = false
  const source = new ReadableStream<Uint8Array>({ cancel() { cancelled = true } })
  const response = guardGuessSongFirstAudioChunk(new Response(source), unexpected)
  await response.body!.cancel()
  assert.equal(cancelled, true)
})

test('losing the database claim makes all media bytes unavailable', async () => {
  const response = guardGuessSongFirstAudioChunk(new Response('audio'), async () => false)
  await assert.rejects(response.arrayBuffer(), /AUDIO_DELIVERY_NO_LONGER_AUTHORIZED/)
})


test('first-chunk telemetry emits once and cannot interfere with delivered audio', async () => {
  const samples: unknown[] = []
  const response = guardGuessSongFirstAudioChunk(new Response('audio'), async () => true, timing => {
    samples.push(timing)
    throw new Error('simulated logging failure')
  })
  assert.equal(await response.text(), 'audio')
  assert.equal(samples.length, 1)
  assert.deepEqual(Object.keys(samples[0] as object), ['firstChunkMs', 'receiptMs'])
  for (const value of Object.values(samples[0] as Record<string, number>)) assert.ok(Number.isInteger(value) && value >= 0)
  let deniedSamples = 0
  const rejected = guardGuessSongFirstAudioChunk(new Response('audio'), async () => false, () => { deniedSamples++ })
  await assert.rejects(rejected.arrayBuffer(), /AUDIO_DELIVERY_NO_LONGER_AUTHORIZED/)
  assert.equal(deniedSamples, 0)
})
