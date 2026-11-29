import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createUUID, UUIDGenerationError } from '../lib/utils/uuid'

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

test('crypto.randomUUID 可用时优先使用浏览器原生实现', () => {
  const expected = '123e4567-e89b-12d3-a456-426614174000'
  assert.equal(createUUID({ randomUUID: () => expected }), expected)
})

test('仅有 getRandomValues 时生成符合 RFC 9562 的 UUID v4（版本位与变体位正确）', () => {
  // 模拟 iOS Safari < 15.4 / 旧 WKWebView：没有 randomUUID，只有 getRandomValues。
  let calls = 0
  const fakeCrypto = {
    getRandomValues: (array: Uint8Array) => {
      calls += 1
      for (let index = 0; index < array.length; index += 1) {
        // 确定性字节流，但强制先把版本/变体位清零，验证工具会正确置位。
        array[index] = (index * 17 + calls * 31) & 0xff
      }
      return array
    },
  }
  const first = createUUID(fakeCrypto)
  const second = createUUID(fakeCrypto)
  assert.match(first, UUID_V4_PATTERN)
  assert.match(second, UUID_V4_PATTERN)
  assert.notEqual(first, second)
  assert.equal(calls, 2)
})

test('randomUUID 抛异常时回退到 getRandomValues 安全路径', () => {
  const fakeCrypto = {
    randomUUID: () => { throw new Error('randomUUID exploded') },
    getRandomValues: (array: Uint8Array) => {
      array.fill(7)
      return array
    },
  }
  assert.match(createUUID(fakeCrypto), UUID_V4_PATTERN)
})

test('两种安全随机能力均不可用时安全终止（抛出 UUIDGenerationError，不产生弱随机标识）', () => {
  const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined })
  try {
    assert.throws(() => createUUID(), UUIDGenerationError)
    assert.throws(() => createUUID({}), UUIDGenerationError)
  } finally {
    if (originalCrypto) Object.defineProperty(globalThis, 'crypto', originalCrypto)
    else Reflect.deleteProperty(globalThis, 'crypto')
  }
})

test('连续独立操作生成不同 ID；SSR 环境不访问 window 也能工作', () => {
  const ids = new Set(Array.from({ length: 64 }, () => createUUID()))
  assert.equal(ids.size, 64)
  for (const id of ids) assert.match(id, UUID_V4_PATTERN)
  const source = readFileSync('lib/utils/uuid.ts', 'utf8')
  assert.doesNotMatch(source, /(?:typeof\s+|\b)window\s*\./, '工具不得访问 window（SSR 安全）')
  assert.doesNotMatch(source, /Math\.random|Date\.now/, '禁止弱随机兜底（Math.random/Date.now）')
})

test('猜歌游戏创建和播放链路不再直接调用 randomUUID', () => {
  const sources = [
    readFileSync('app/entertainment/guess-song/GuessSongGame.tsx', 'utf8'),
    readFileSync('lib/guess-song-session.ts', 'utf8'),
    readFileSync('lib/guess-song-admin-audio.ts', 'utf8'),
  ]
  for (const source of sources) {
    assert.match(source, /createUUID\(\)/)
    assert.doesNotMatch(source, /(?:crypto\.)?randomUUID\(\)/)
  }
  assert.match(sources[0], /requestKey: createUUID\(\)/)
})
