import assert from 'node:assert/strict'
import {test} from 'node:test'
import {readPostVideoStatus} from '../lib/web-post-video-client'

test('editor status timeouts abort only the read and retry the same asset', async t => {
  const caller = new AbortController()
  const pending = (signal: AbortSignal) => new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason)
    else signal.addEventListener('abort', () => reject(signal.reason), {once: true})
  })
  const fetchStub = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, '/api/media/post-video/upload?asset=existing')
    assert.equal(init.method, undefined)
    assert.equal(init.cache, 'no-store')
    const n = fetchStub.mock.callCount() + 1
    if (n === 1) return pending(init.signal!)
    if (n === 2) return {status: 200, ok: true, json: () => pending(init.signal!)}
    if (n === 3) return Response.json({state: 'READY', durationMs: 11_000})
    if (n === 4) return pending(init.signal!)
    return new Response(null, {status: 404})
  })
  await assert.rejects(readPostVideoStatus('existing', caller.signal, 20), /读取视频状态超时/)
  await assert.rejects(readPostVideoStatus('existing', caller.signal, 20), /读取视频状态超时/)
  assert.equal(caller.signal.aborted, false)
  assert.deepEqual(await readPostVideoStatus('existing', caller.signal),
    {status: 200, data: {state: 'READY', durationMs: 11_000}})
  const cancelled = readPostVideoStatus('existing', caller.signal)
  caller.abort(new Error('removed'))
  await assert.rejects(cancelled, /removed/)
  await assert.rejects(readPostVideoStatus('existing', caller.signal), /removed/)
  assert.deepEqual(await readPostVideoStatus('existing', new AbortController().signal), {status: 404, data: null})
  assert.equal(fetchStub.mock.callCount(), 5)
})
