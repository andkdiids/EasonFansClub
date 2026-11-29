import assert from 'node:assert/strict'
import test from 'node:test'
import { readSkipItemPreference, skipItemPreferenceKey, writeSkipItemPreference } from '../lib/shun-item-preference'

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    data,
    getItem: (key: string) => (data.has(key) ? data.get(key)! : null),
    setItem: (key: string, value: string) => { data.set(key, value) },
  }
}

test('按账号隔离：切换账号不会读到别人的选择', () => {
  const storage = memoryStorage()
  writeSkipItemPreference('user-a', true, storage)
  assert.equal(readSkipItemPreference('user-a', storage), true)
  assert.equal(readSkipItemPreference('user-b', storage), false)
  assert.equal(skipItemPreferenceKey('user-a'), 'shun-skip-items:user-a')
})

test('默认不勾选，取消勾选后立即恢复询问（存储的是显式 0）', () => {
  const storage = memoryStorage()
  assert.equal(readSkipItemPreference('user-a', storage), false)
  writeSkipItemPreference('user-a', true, storage)
  assert.equal(storage.data.get('shun-skip-items:user-a'), '1')
  writeSkipItemPreference('user-a', false, storage)
  assert.equal(storage.data.get('shun-skip-items:user-a'), '0')
  assert.equal(readSkipItemPreference('user-a', storage), false)
})

test('跨自然日不重置：只有显式写入才会改变选择', () => {
  const storage = memoryStorage({ 'shun-skip-items:user-a': '1' })
  // 读取本身从不写回，因此不存在按天过期或「今日首次」重置的路径。
  assert.equal(readSkipItemPreference('user-a', storage), true)
  assert.equal(readSkipItemPreference('user-a', storage), true)
  assert.deepEqual([...storage.data.entries()], [['shun-skip-items:user-a', '1']])
})

test('存储不可用或被禁用时安全降级：读为 false、写不抛错', () => {
  const throwing = {
    getItem: () => { throw new Error('SecurityError') },
    setItem: () => { throw new Error('QuotaExceededError') },
  }
  assert.equal(readSkipItemPreference('user-a', throwing), false)
  assert.doesNotThrow(() => writeSkipItemPreference('user-a', true, throwing))
  assert.equal(readSkipItemPreference('user-a', null), false)
  assert.doesNotThrow(() => writeSkipItemPreference('user-a', true, null))
})

test('未登录（无用户 ID）时不读写任何存储键', () => {
  const storage = memoryStorage()
  assert.equal(readSkipItemPreference(null, storage), false)
  assert.equal(readSkipItemPreference(undefined, storage), false)
  writeSkipItemPreference(null, true, storage)
  writeSkipItemPreference(undefined, true, storage)
  assert.equal(storage.data.size, 0)
})
