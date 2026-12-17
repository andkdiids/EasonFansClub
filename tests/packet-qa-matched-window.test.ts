import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { launchProbeSlots, matchedProbeSlots, matchedWaveCount, selectMatchedProbeSlots } from './fixtures/packet-qa-matched-window.mjs'

const rows = Array.from({ length: 30 }, (_, slot) => ({
  slot, startedAt: slot * 20, valid: true, status: 200,
  kind: slot % 2 === 0 ? 'notifications' : 'forum',
}))

test('each matched arm and idle block admits identical scheduled slots at the existing probe cadence', () => {
  const fast = selectMatchedProbeSlots(rows, 1, 361)
  const slow = selectMatchedProbeSlots(rows, 1, 500)
  assert.deepEqual(fast, slow)
  assert.deepEqual(fast, selectMatchedProbeSlots(rows))
  assert.deepEqual(fast.map(r => r.slot), matchedProbeSlots)
  for (const kind of ['notifications', 'forum']) {
    assert.ok(fast.filter(row => row.kind === kind).length * matchedWaveCount >= 100)
  }
})

test('missing overlap, excessive dispatch delay and invalid response cannot pass as equal work', () => {
  assert.throws(() => selectMatchedProbeSlots(rows, 0, 315), /outside settlement window/)
  assert.throws(() => selectMatchedProbeSlots(rows.map(r => r.slot === 4 ? { ...r, startedAt: 91 } : r)), /scheduled slot/)
  assert.throws(() => selectMatchedProbeSlots(rows.map(r => r.slot === 4 ? { ...r, valid: false } : r)), /invalid scheduled probe/)
  assert.throws(() => selectMatchedProbeSlots([...rows, rows[4]]), /duplicate probe slots/)
})

test('real-edge harness runs both dense matched and ordinary comparison branches', () => {
  // Run the actual route-comparison block without starting Next, Nginx or MySQL.
  const source = readFileSync(new URL('./redemption-packet-http-load.test.ts', import.meta.url), 'utf8')
  const start = source.indexOf('      if (realEdge) for (const kind')
  const end = source.indexOf('      console.log(JSON.stringify({ mode:', start)
  assert.ok(start >= 0 && end > start)
  const loop = ts.transpileModule(source.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 },
  }).outputText
  const run = new Function(
    'realEdge', 'overlap', 'baseline', 'dense', 'matched', 'pairs', 'size', 'waveIndex',
    'idleAfter', 'lastReturnedAt', 'firstDispatchedAt', 'stats', 'assert',
    'matchedIdle', 'latencyGates', 'console', loop,
  )
  const observations = selectMatchedProbeSlots(rows)
  const compare = (dense: boolean) => {
    const pairs = new Map<string, { mixed: typeof rows; idle: typeof rows }>()
    const gates: boolean[] = []
    const log = { log: () => undefined }
    run(8080, observations, rows, dense, dense, pairs, 10, 1, false,
      370, 1, () => ({ p95: 10 }), assert, dense ? observations : undefined, gates, log)
    return { pairs, gates }
  }
  const dense = compare(true)
  assert.deepEqual([...dense.pairs.values()].map(({ mixed, idle }) => [mixed.length, idle.length]), [[7, 7], [6, 6]])
  assert.deepEqual(compare(false).gates, [true, true])
})

test('one deadline at a time re-arms early wakeups and retains genuine late dispatches', async () => {
  let now = 100, sleeps = 0
  const timings = await launchProbeSlots({
    count: 5, gapMs: 20, phase: 120, now: () => now,
    sleep: async ms => { now += ms + (sleeps === 0 ? -3 : sleeps === 2 ? 34 : 0); sleeps++ },
    request: async (_slot, due) => now - due,
  })
  assert.deepEqual(timings, [0, 34, 14, 0, 0])
})

test('slow responses never hold up subsequent phase slots or change output order', async () => {
  let now = 100
  const launched: number[] = []
  const finish: Array<() => void> = []
  const run = launchProbeSlots({
    count: 5, gapMs: 20, phase: 120, now: () => now, sleep: async ms => { now += ms },
    request: (slot, due) => {
      launched.push(now)
      return new Promise<number>(resolve => finish.push(() => resolve(due + slot)))
    },
  })
  // Let the deadline loop advance while every response remains outstanding.
  for (let i = 0; i < 8 && finish.length < 5; i++) await Promise.resolve()
  assert.deepEqual(launched, [120, 140, 160, 180, 200])
  for (const done of finish.reverse()) done()
  assert.deepEqual(await run, [120, 141, 162, 183, 204])
})
