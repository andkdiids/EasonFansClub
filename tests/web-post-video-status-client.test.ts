import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createPostVideoUpload, readPostVideoStatus} from '../lib/web-post-video-client'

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


test('removing a failed upload with a lost reservation response cancels the exact request id once', async t => {
  const file = new File(['fixture'], 'video.mp4', {type: 'video/mp4'})
  const actions: Array<Record<string, unknown>> = []
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    actions.push(body)
    if (body.action === 'reserve') throw new Error('lost response')
    if (body.action === 'cancel') return Response.json({state:'CLEANUP'})
    throw new Error('unexpected action')
  })
  const upload = createPostVideoUpload(file, null, () => {})
  await assert.rejects(upload.start(), /lost response/)
  await Promise.all([upload.cancel(), upload.cancel()])
  assert.equal(actions.length, 2)
  assert.equal(typeof actions[0].requestId, 'string')
  assert.deepEqual(actions[1], {action:'cancel', requestId:actions[0].requestId, bytes:file.size})
  await assert.rejects(upload.start(), /已取消/)
})
