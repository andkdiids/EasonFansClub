import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createNavigationMemory } from '../lib/navigation-memory'

test('navigation memory isolates viewers and refuses writes from before logout or invalidation', () => {
  const memory = createNavigationMemory<{ count: number }>({ ttlMs: 20, maxEntries: 2, maxBytes: 100 })
  const original = memory.open('A')
  memory.put('A', original, 'forum?board=old', { count: 1 }, 10)
  assert.equal(memory.get('A', 'forum?board=old', 20)?.count, 1)
  assert.equal(memory.get('B', 'forum?board=old', 20), undefined)
  const generation = memory.invalidate((key) => key.includes('old'))
  memory.put('A', original, 'forum?board=old', { count: 12 }, 20)
  assert.equal(memory.get('A', 'forum?board=old', 20), undefined)
  memory.put('A', generation, 'forum?board=old', { count: 2 }, 20)
  assert.equal(memory.get('A', 'forum?board=old', 41), undefined)
  memory.open('B')
  memory.put('A', generation, 'forum?board=old', { count: 2 }, 40)
  assert.equal(memory.get('A', 'forum?board=old', 40), undefined)
  assert.equal(memory.get('B', 'forum?board=old', 40), undefined)
  const newest = memory.open('B')
  memory.put('B', newest, 'feed', { count: 3 }, 40)
  memory.clear()
  memory.put('B', newest, 'feed', { count: 3 }, 41)
  assert.equal(memory.get('B', 'feed', 41), undefined)
})

test('navigation memory evicts least-recently used entries and refuses oversized values', () => {
  const memory = createNavigationMemory<string>({ ttlMs: 20, maxEntries: 2, maxBytes: 15 })
  const session = memory.open('A')
  memory.put('A', session, 'first', 'aaaa', 0)
  memory.put('A', session, 'second', 'bbbb', 0)
  assert.equal(memory.get('A', 'first', 1), 'aaaa')
  memory.put('A', session, 'third', 'cccc', 1)
  assert.equal(memory.get('A', 'second', 1), undefined)
  assert.equal(memory.get('A', 'first', 1), 'aaaa')
  memory.put('A', session, 'huge', 'x'.repeat(20), 1)
  assert.equal(memory.get('A', 'huge', 1), undefined)
})
