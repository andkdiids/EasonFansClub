import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { createWebPostVideoLoop } from '@/lib/web-post-video-wake'

async function eventual(condition: () => boolean) {
  for (let i = 0; i < 100 && !condition(); i++) await sleep(5)
  assert.equal(condition(), true)
}

test('video worker drains independently, coalesces signals and never processes two videos concurrently', async () => {
  let starts = 0
  let active = 0
  let peak = 0
  let finishFirst: (() => void) | undefined
  const loop = createWebPostVideoLoop(async () => {
    const attempt = ++starts
    peak = Math.max(peak, ++active)
    if (attempt === 1) await new Promise<void>(resolve => { finishFirst = resolve })
    active--
    return attempt < 3 ? 'busy' : 'idle'
  }, {idleMs: 1000, busyMs: 1})
  try {
    loop.wake()
    await eventual(() => starts === 1)
    for (let i = 0; i < 30; i++) loop.wake()
    assert.equal(starts, 1)
    finishFirst?.()
    await eventual(() => starts === 3)
    assert.equal(peak, 1)
  } finally { finishFirst?.(); await loop.stop() }
  loop.wake()
  await sleep(10)
  assert.equal(starts, 3)
})

test('video worker recovers from a missed signal and wakes ahead of the idle check', async () => {
  let starts = 0
  const loop = createWebPostVideoLoop(async () => { starts++; return 'idle' }, {idleMs: 40, busyMs: 1})
  try {
    loop.wake()
    await eventual(() => starts >= 2)
    loop.wake()
    await eventual(() => starts >= 3)
  } finally { await loop.stop() }
})
