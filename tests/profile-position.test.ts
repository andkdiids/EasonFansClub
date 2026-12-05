import assert from 'node:assert/strict'
import { test } from 'node:test'
import { clearLegacyProfileSnapshots, MAX_PROFILE_REPLAY_PAGES, readProfilePosition, saveProfilePosition } from '../lib/profile-position'

function fakeStorage() {
  const data = new Map<string, string>()
  return {
    data, get length() { return data.size },
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value) },
    removeItem: (key: string) => { data.delete(key) },
    key: (index: number) => Array.from(data.keys())[index] ?? null,
  }
}

test('position metadata is scoped to owner and collection, bounded, and expires', () => {
  const storage = fakeStorage()
  saveProfilePosition('owner', 'alpha', 10, 320, storage, 1_000)
  assert.deepEqual(readProfilePosition('owner', 'alpha', storage, 1_001), { page: MAX_PROFILE_REPLAY_PAGES, scrollY: 320, savedAt: 1_000 })
  assert.equal(readProfilePosition('another-owner', 'alpha', storage, 1_001), undefined)
  assert.equal(readProfilePosition('owner', 'beta', storage, 1_001), undefined)
  assert.equal(readProfilePosition('owner', 'alpha', storage, 1_000 + 31 * 60 * 1000), undefined)
  assert.equal(storage.length, 0)
  for (let i = 0; i < 30; i++) saveProfilePosition('owner', String(i), 1, 100, storage, i)
  assert.equal(storage.length, 12)
  assert.equal(readProfilePosition('owner', '0', storage, 31), undefined)
  assert.equal(readProfilePosition('owner', '29', storage, 31)?.page, 1)
})

test('legacy snapshots are discarded and malformed values cannot restore post data', () => {
  const storage = fakeStorage()
  storage.setItem('profile-works:007:default', '{"items":[{"title":"private"}]}')
  storage.setItem('unrelated', 'keep')
  saveProfilePosition('007', 'default', 2, 150, storage, 100)
  clearLegacyProfileSnapshots(storage)
  assert.equal(storage.getItem('profile-works:007:default'), null)
  assert.equal(storage.getItem('unrelated'), 'keep')
  assert.doesNotMatch(Array.from(storage.data.values()).join(), /items|private/)
  const positionKey = Array.from(storage.data.keys()).find((name) => name.startsWith('ecfc:profile-position:'))!
  storage.setItem(positionKey, '{')
  assert.equal(readProfilePosition('007', 'default', storage, 100), undefined)
  assert.equal(storage.getItem(positionKey), null)
})
