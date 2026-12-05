import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MEMOIR_POSITION_KEY, clearMemoirPosition, readMemoirPosition, saveMemoirPosition } from '../lib/annual-memoir-position'

test('annual memoir persists only one chapter coordinate within account and report version', () => {
  const data = new Map<string, string>()
  const store = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) } }
  const scope = 'a'.repeat(32)
  saveMemoirPosition(scope, 8, 10, store, 1000)
  assert.equal(readMemoirPosition(scope, 10, store, 1001), 8)
  assert.deepEqual(Object.keys(JSON.parse(data.get(MEMOIR_POSITION_KEY)!)).sort(), ['page', 'savedAt', 'scope'])
  assert.equal(readMemoirPosition('b'.repeat(32), 10, store, 1002), 0)
  assert.equal(data.size, 0)
  saveMemoirPosition(scope, 3, 10, store, 1000)
  assert.equal(readMemoirPosition(scope, 10, store, 1000 + 8 * 86400000), 0)
  saveMemoirPosition(scope, 3, 10, store, 2000)
  saveMemoirPosition(scope, 0, 10, store, 2001)
  assert.equal(readMemoirPosition(scope, 10, store, 2002), 0)
  clearMemoirPosition(store)
  assert.equal(data.size, 0)
})
