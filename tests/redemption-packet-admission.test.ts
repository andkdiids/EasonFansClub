import { AsyncLocalStorage } from 'node:async_hooks'
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  RedemptionPacketAdmission,
  RedemptionPacketAdmissionBusyError,
} from '../lib/redemption-packet-admission'

function gate() {
  let open!: () => void
  const done = new Promise<void>(resolve => { open = resolve })
  return { done, open }
}

test('serializes a burst of hundreds of claims for one packet in exact arrival order', async () => {
  const admission = new RedemptionPacketAdmission()
  const order: number[] = []
  let running = 0
  const burst = Array.from({ length: 340 }, (_, i) => admission.run('digest-a', async () => {
    assert.equal(++running, 1)
    order.push(i)
    await Promise.resolve()
    running--
    return i
  }))
  assert.deepEqual(await Promise.all(burst), Array.from({ length: 340 }, (_, i) => i))
  assert.deepEqual(order, Array.from({ length: 340 }, (_, i) => i))
})

test('limits total active claims and starts the next ready packet before returning to a hot packet', async () => {
  const admission = new RedemptionPacketAdmission({ maxConcurrent: 2 })
  const first = gate()
  const second = gate()
  const third = gate()
  const enteredThird = gate()
  const order: string[] = []
  let active = 0
  const submit = (key: string, id: string, held?: ReturnType<typeof gate>, entered?: ReturnType<typeof gate>) =>
    admission.run(key, async () => {
      assert.ok(++active <= 2)
      order.push(id)
      entered?.open()
      await held?.done
      active--
    })

  const a = submit('a', 'a1', first)
  const a2 = submit('a', 'a2')
  const b = submit('b', 'b1', second)
  const c = submit('c', 'c1', third, enteredThird)
  first.open()
  await enteredThird.done
  assert.deepEqual(order, ['a1', 'b1', 'c1'])
  third.open()
  second.open()
  await Promise.all([a, a2, b, c])
  assert.deepEqual(order, ['a1', 'b1', 'c1', 'a2'])
})

test('reports both queue limits without executing rejected work; a thrown job frees its permit', async () => {
  const admission = new RedemptionPacketAdmission({ maxConcurrent: 1, maxQueuedPerPacket: 1, maxQueued: 2 })
  const release = gate()
  const error = new Error('worker failed')
  const active = admission.run('a', async () => { await release.done; throw error })
  const queuedA = admission.run('a', () => 'a')
  const queuedB = admission.run('b', () => 'b')
  const mustNotStart = () => assert.fail('rejected task ran')
  await assert.rejects(admission.run('a', mustNotStart), { name: 'RedemptionPacketAdmissionBusyError', reason: 'packet-capacity' })
  await assert.rejects(admission.run('c', mustNotStart), { name: 'RedemptionPacketAdmissionBusyError', reason: 'global-capacity' })
  const activeRejected = assert.rejects(active, caught => caught === error)
  release.open()
  await activeRejected
  assert.deepEqual(await Promise.all([queuedA, queuedB]), ['a', 'b'])
  await assert.rejects(admission.run('a', () => { throw error }), caught => caught === error)
  assert.equal(await admission.run('a', () => 'usable again'), 'usable again')
})

test('expires and removes queued claims without executing them, then accepts a safe retry', async () => {
  const admission = new RedemptionPacketAdmission({ maxConcurrent: 1, maxQueuedPerPacket: 1, maxQueued: 1, waitMs: 20 })
  const release = gate()
  const active = admission.run('a', () => release.done)
  const expired = admission.run('a', () => assert.fail('expired task ran'))
  await assert.rejects(expired, caught => caught instanceof RedemptionPacketAdmissionBusyError && caught.reason === 'wait-timeout')
  const retry = admission.run('a', () => 'granted')
  release.open()
  await active
  assert.equal(await retry, 'granted')
})

test('does not start a stale waiter even when active microtasks release before delayed expiry timers', async () => {
  const waitMs = 5
  const admission = new RedemptionPacketAdmission({ maxConcurrent: 1, waitMs })
  const active = admission.run('a', () => {
    const end = performance.now() + waitMs + 1
    while (performance.now() < end) { /* Give the wall clock time to pass without yielding to timers. */ }
  })
  const expired = admission.run('b', () => assert.fail('overdue task ran'))
  await assert.rejects(expired, { name: 'RedemptionPacketAdmissionBusyError', reason: 'wait-timeout' })
  await active
  assert.equal(await admission.run('b', () => 'next claim'), 'next claim')
})

test('queued readers and claims keep their own request store across release and rejection', async () => {
  const sessions = new AsyncLocalStorage<number>()
  for (const samePacket of [false, true]) {
    const admission = new RedemptionPacketAdmission({ maxConcurrent: 1, maxQueuedPerPacket: 32 })
    const jobs = Array.from({ length: 20 }, (_, index) => sessions.run(index, () =>
      admission.run(samePacket ? 'packet' : String(index), async () => {
        assert.equal(sessions.getStore(), index)
        await Promise.resolve()
        assert.equal(sessions.getStore(), index)
        if (index === 5) throw new Error('expected rejection')
        return index
      }).catch((error: Error) => {
        assert.equal(error.message, 'expected rejection')
        assert.equal(index, 5)
        return index
      }),
    ))
    assert.deepEqual(await Promise.all(jobs), Array.from({ length: 20 }, (_, index) => index))
  }
})
