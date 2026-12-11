import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createPostBrowseRecorder } from '../lib/post-browse-history'
import { POST_VIEW_WINDOW_MS } from '../lib/post-views'

test('view history writes at most once per window with an atomic monotonic update', async () => {
  const record = createPostBrowseRecorder()
  const calls: unknown[][] = []
  const db = { $executeRaw: async (...args: unknown[]) => { calls.push(args); return 1 } } as unknown as Pick<PrismaClient, '$executeRaw'>
  const t = 1_800_000_000_000
  await Promise.all([record(db, 'a', 'post', 'hash-a', t), record(db, 'a', 'post', 'hash-a', t)])
  await record(db, 'b', 'post', 'hash-b', t)
  await record(db, 'a', 'post', 'hash-a', t + POST_VIEW_WINDOW_MS)
  assert.equal(calls.length, 3)
  assert.match((calls[0]?.[0] as string[]).join('?'), /ON DUPLICATE KEY UPDATE viewedAt = IF\(viewedAt <= \?, \?, viewedAt\)/)
  assert.deepEqual(calls.map(call => [call[2], call[3]]), [['a', 'post'], ['b', 'post'], ['a', 'post']])
})

test('transient history write failures do not leak or prevent retries', async () => {
  const record = createPostBrowseRecorder()
  let calls = 0
  const db = { $executeRaw: async () => { if (++calls === 1) throw new Error('private'); return 1 } } as unknown as Pick<PrismaClient, '$executeRaw'>
  await record(db, 'a', 'post', 'hash-a', 1_800_000_000_000)
  await record(db, 'a', 'post', 'hash-a', 1_800_000_000_000)
  assert.equal(calls, 2)
})


test('post detail permits cannot be moved between accounts/posts, forged, or replayed after expiry', async () => {
  const { createPostBrowsePermit, verifyPostBrowsePermit } = await import('../lib/post-browse-permit')
  const oldSecret = process.env.AUTH_SECRET
  process.env.AUTH_SECRET = 'isolated-secret-test'
  try {
    const time = 1_800_000_000_000
    const permit = createPostBrowsePermit('alice', 'first', time)
    assert.ok(permit)
    assert.ok(verifyPostBrowsePermit(permit, 'alice', 'first', time))
    assert.equal(verifyPostBrowsePermit(permit, 'bob', 'first', time), false)
    assert.equal(verifyPostBrowsePermit(permit, 'alice', 'other', time), false)
    assert.equal(verifyPostBrowsePermit(permit, 'alice', 'first', time - 1), false)
    assert.equal(verifyPostBrowsePermit(permit, 'alice', 'first', time + 30 * 60_000), false)
    assert.equal(verifyPostBrowsePermit(permit.slice(0, -1), 'alice', 'first', time), false)
  } finally {
    if (oldSecret === undefined) delete process.env.AUTH_SECRET
    else process.env.AUTH_SECRET = oldSecret
  }
})
