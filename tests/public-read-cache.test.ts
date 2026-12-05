import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPublicRead } from '../lib/public-read-cache'

test('public read shares concurrent loads, refreshes in background, and never refills invalidated data', async () => {
  let now = 0
  let calls = 0
  const complete: Array<(result: number) => void> = []
  const source = createPublicRead(() => new Promise<number>((resolve) => { calls++; complete.push(resolve) }), { freshMs: 10, maxAgeMs: 30, now: () => now })
  const requests = Array.from({ length: 10 }, () => source.read())
  await Promise.resolve()
  assert.equal(calls, 1, 'ten simultaneous cold readers collapse to one loader call')
  complete.shift()!(11)
  assert.deepEqual(await Promise.all(requests), Array(10).fill(11))
  now = 12
  assert.equal(await source.read(), 11)
  assert.equal(calls, 2, 'stale read starts exactly one background refresh')
  assert.equal(await source.read(), 11)
  assert.equal(calls, 2)
  source.invalidate()
  const replacement = source.read()
  await Promise.resolve()
  const obsolete = complete.shift()!
  complete.shift()!(33)
  assert.equal(await replacement, 33)
  obsolete(22)
  assert.equal(await source.read(), 33)
  now = 50
  const expired = source.read()
  await Promise.resolve()
  assert.equal(calls, 4, 'expired source is not served')
  complete.shift()!(44)
  assert.equal(await expired, 44)
})

test('public read recovers after failed cold load; failed revalidation does not extend expiration', async () => {
  let now = 0
  let value: number | Error = new Error('offline')
  const source = createPublicRead(async () => {
    if (value instanceof Error) throw value
    return value
  }, { freshMs: 10, maxAgeMs: 30, now: () => now })
  await assert.rejects(source.read(), /offline/)
  value = 1
  assert.equal(await source.read(), 1)
  now = 15
  value = new Error('offline')
  assert.equal(await source.read(), 1)
  await new Promise((resolve) => setImmediate(resolve))
  now = 31
  await assert.rejects(source.read(), /offline/)
  value = 2
  assert.equal(await source.read(), 2)
})
