import assert from 'node:assert/strict'
import test from 'node:test'
import { notificationNavigationMemory as cache, notificationReadMemory } from '../lib/notification-navigation-memory'

test('private inbox snapshots survive a client remount but never an account change', () => {
  cache.clear()
  const snapshot = { items: [], pagination: { page: 2, pageSize: 20, total: 28, totalPages: 2 } }
  const generation = cache.open('viewer-a')
  cache.put('viewer-a', generation, '2:reply', snapshot, 1000)
  assert.deepEqual(cache.get('viewer-a', '2:reply', 1001), snapshot)
  assert.equal(cache.get('viewer-b', '2:reply', 1001), undefined)
  cache.open('viewer-b')
  cache.put('viewer-a', generation, '2:reply', snapshot, 1002)
  cache.open('viewer-a')
  assert.equal(cache.get('viewer-a', '2:reply', 1003), undefined)
  cache.clear()
})

test('a pending response cannot repopulate invalidated or signed-out snapshots', () => {
  cache.clear()
  const snapshot = { items: [], pagination: { page: 1, pageSize: 20, total: 0, totalPages: 1 } }
  const generation = cache.open('viewer')
  cache.put('viewer', generation, '1:all', snapshot, 1000)
  assert.equal(cache.get('viewer', '1:all', 91001), undefined)
  cache.invalidate(() => true)
  cache.put('viewer', generation, '1:all', snapshot, 2000)
  assert.equal(cache.get('viewer', '1:all', 2001), undefined)
  const next = cache.open('viewer')
  cache.put('viewer', next, '1:all', snapshot, 2002)
  assert.deepEqual(cache.get('viewer', '1:all', 2003), snapshot)
  cache.clear()
  cache.put('viewer', next, '1:all', snapshot, 2004)
  assert.equal(cache.get('viewer', '1:all', 2005), undefined)
})

test('read receipts are scoped and cannot reappear after explicit clearing', () => {
  const viewer = 'receipt-owner'
  const receipt = '2026-12-06T11:00:00.000Z'
  const generation = notificationReadMemory.open(viewer)
  notificationReadMemory.put(viewer, generation, 'personal:like', receipt, 100)
  assert.equal(notificationReadMemory.get(viewer, 'personal:like', 101), receipt)
  assert.equal(notificationReadMemory.get('other-viewer', 'personal:like', 101), undefined)
  notificationReadMemory.clear()
  notificationReadMemory.put(viewer, generation, 'personal:like', receipt, 102)
  assert.equal(notificationReadMemory.get(viewer, 'personal:like', 102), undefined)
})
