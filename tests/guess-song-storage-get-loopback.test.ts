import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { streamGuessSongStorageGet } from '../lib/guess-song-storage-get'

test('loopback storage A/B isolates the extra metadata round trip', async () => {
  const requests: string[] = []
  const server = createServer(async (req, res) => {
    requests.push(req.method || '')
    const headers = { 'Content-Type': 'audio/mpeg', 'Content-Length': '4', 'Accept-Ranges': 'bytes' }
    if (req.method === 'HEAD') {
      await delay(180)
      res.writeHead(200, headers).end()
    } else {
      await delay(70)
      res.writeHead(206, { ...headers, 'Content-Range': 'bytes 0-3/12' }).end('clip')
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Loopback test failed to bind')
  const objectUrl = 'http://127.0.0.1:' + address.port + '/clip'
  const headers = { Range: 'bytes=0-3' }
  function median(values: number[]) { return values.sort((a,b) => a-b)[Math.floor(values.length/2)] }
  try {
    const old: number[] = [], candidate: number[] = []
    for (let i = 0; i < 5; i++) {
      const baselineStarted = performance.now()
      const metadata = await fetch(objectUrl, { method: 'HEAD' })
      assert.equal(metadata.headers.get('content-length'), '4')
      const baseline = await fetch(objectUrl, { headers })
      assert.equal(await baseline.text(), 'clip')
      old.push(performance.now()-baselineStarted)
      const changedStarted = performance.now()
      const changed = await streamGuessSongStorageGet(new Request('https://ecfc.example.invalid/audio', { headers }), async () => objectUrl)
      assert.equal(changed.status, 206)
      assert.equal(changed.headers.get('content-range'), 'bytes 0-3/12')
      assert.equal(await changed.text(), 'clip')
      candidate.push(performance.now()-changedStarted)
    }
    assert.deepEqual(requests, Array.from({ length: 5 }, () => ['HEAD','GET','GET']).flat())
    console.info('GUESS_SONG_LOOPBACK_ONLY', { runsPerPath: 5, baselineMedianMs: Math.round(median(old)), singleGetMedianMs: Math.round(median(candidate)) })
  } finally {
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
})
