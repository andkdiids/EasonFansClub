import assert from 'node:assert/strict'
import test from 'node:test'
import { createPostNextAdmission, POST_NEXT_MAX_BODY_BYTES, readPostNextBody } from '@/lib/post-next-admission'

test('next post read admission bounds global work and per-account concurrency and releases once', async () => {
  const gate = createPostNextAdmission({ maxActive: 3, maxAccounts: 8, maxAccountActive: 2, burst: 8, perMinute: 48 })
  const a = await gate.acquire('a')
  const b = await gate.acquire('a')
  assert.ok('release' in a && 'release' in b)
  assert.deepEqual(await gate.acquire('a'), { code: 'NEXT_POST_BUSY', retryAfter: 1 })
  const c = await gate.acquire('c')
  assert.ok('release' in c)
  assert.deepEqual(gate.snapshot(), { active: 3, waiting: 0, accounts: 2 })
  assert.deepEqual(await gate.acquire('d'), { code: 'NEXT_POST_BUSY', retryAfter: 1 })
  a.release()
  a.release()
  assert.equal(gate.snapshot().active, 2)
  const d = await gate.acquire('d')
  assert.ok('release' in d)
  const controller = new AbortController()
  controller.abort()
  assert.deepEqual(await gate.acquire('e', controller.signal), { code: 'NEXT_POST_BUSY', retryAfter: 1 })
  b.release(); c.release(); d.release()
  assert.equal(gate.snapshot().active, 0)
})

test('account rate buckets refill, cap memory, do not evict active or unrefilled accounts', async () => {
  let time = 1
  const gate = createPostNextAdmission({ maxActive: 2, maxAccounts: 2, maxAccountActive: 1, burst: 2, perMinute: 60 }, () => time)
  for (let n = 0; n < 2; n++) {
    const admitted = await gate.acquire('a')
    assert.ok('release' in admitted)
    admitted.release()
  }
  assert.deepEqual(await gate.acquire('a'), { code: 'NEXT_POST_RATE_LIMITED', retryAfter: 1 })
  const b = await gate.acquire('b')
  assert.ok('release' in b)
  assert.deepEqual(await gate.acquire('c'), { code: 'NEXT_POST_BUSY', retryAfter: 1 })
  time += 2000
  const c = await gate.acquire('c')
  assert.ok('release' in c)
  assert.equal(gate.snapshot().accounts, 2)
  b.release(); c.release()
})

test('request body cap works on actual streams independent of content length', async () => {
  const stream = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new Uint8Array(POST_NEXT_MAX_BODY_BYTES - 1))
    controller.enqueue(new Uint8Array(2))
    controller.close()
  } })
  const request = new Request('https://qa.invalid/next', { method: 'POST', body: stream, duplex: 'half' } as RequestInit)
  assert.deepEqual(await readPostNextBody(request), { status: 413 })
  assert.deepEqual(await readPostNextBody(new Request('https://qa.invalid/next', { method: 'POST', body: '[]' })), { status: 400 })
  assert.deepEqual(await readPostNextBody(new Request('https://qa.invalid/next', { method: 'POST', body: '{"scope":"viewer:one"}' })), { body: { scope: 'viewer:one' } })
})
