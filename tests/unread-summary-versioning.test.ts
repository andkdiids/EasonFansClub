import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { deriveFriendDockUnread } from '../lib/friend-dock-unread'
import { RealtimeClient } from '../lib/realtime-client'
import { RealtimeHub, RealtimePublisher, type RealtimeSocket } from '../lib/realtime'
import type { RealtimeEvent } from '../lib/realtime-protocol'
import type { UnreadSummary } from '../lib/notifications'

const summary = (count: number, notifications = 0): UnreadSummary => ({
  notifications, system: notifications, replies: 0, likes: 0, wall: 0, feedback: 0, feedbackReplies: 0,
  friendRequests: 0, directMessages: count, messages: count, review: 0, total: notifications,
})
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
const captured = (count: number, initial?: boolean): RealtimeEvent => ({
  type: 'unread-summary', summary: summary(count), updatedAt: '1999-12-31T00:00:00.000Z', changed: ['message'], initial,
})

test('launcher combines only real direct and notification values; zero and unavailable data do not produce ghosts', () => {
  assert.deepEqual(deriveFriendDockUnread(summary(0), true, 7), { notifications: 0, directMessages: 0, combined: 0 })
  assert.deepEqual(deriveFriendDockUnread(summary(0, 2), true, null), { notifications: 2, directMessages: 0, combined: 2 })
  assert.deepEqual(deriveFriendDockUnread(summary(3), true, null), { notifications: 0, directMessages: 3, combined: 3 })
  assert.deepEqual(deriveFriendDockUnread(summary(4, 3), true, null), { notifications: 3, directMessages: 4, combined: 7 })
  assert.deepEqual(deriveFriendDockUnread(summary(4, 3), false, null), { notifications: null, directMessages: null, combined: null })
  assert.deepEqual(deriveFriendDockUnread(summary(4, 3), false, 1), { notifications: null, directMessages: 1, combined: 1 })
})

test('slow HTTP and initial WS cannot override later live/optimistic state; a stopped account cannot publish', async (t) => {
  const savedWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const savedSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')
  const sockets: FakeSocket[] = []
  class FakeSocket {
    static OPEN = 1
    readyState = 1
    onopen: null | (() => void) = null
    onmessage: null | ((message: { data: string }) => void) = null
    onclose: null | (() => void) = null
    onerror: null | (() => void) = null
    constructor() { sockets.push(this) }
    close() { this.readyState = 3 }
    event(event: RealtimeEvent) { this.onmessage?.({ data: JSON.stringify(event) }) }
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    WebSocket: FakeSocket, location: { protocol: 'https:', host: 'synthetic.test' }, setTimeout, clearTimeout,
  } })
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, value: FakeSocket })
  t.after(() => {
    if (savedWindow) Object.defineProperty(globalThis, 'window', savedWindow)
    else Reflect.deleteProperty(globalThis, 'window')
    if (savedSocket) Object.defineProperty(globalThis, 'WebSocket', savedSocket)
    else Reflect.deleteProperty(globalThis, 'WebSocket')
  })
  const requests: Array<ReturnType<typeof deferred<Response>>> = []
  t.mock.method(globalThis, 'fetch', async () => {
    const request = deferred<Response>()
    requests.push(request)
    return request.promise
  })
  let version = 0
  const results: number[] = []
  const client = new RealtimeClient({
    getSummaryVersion: () => version,
    onEvent: (event) => { if (event.type === 'unread-summary') results.push(event.summary.directMessages) },
  })
  t.after(() => client.stop())
  client.start()
  sockets[0].onopen?.()
  const oldHttp = client.requestSummary()
  assert.equal(client.requestSummary(), oldHttp)
  assert.equal(requests.length, 1)
  sockets[0].event(captured(1))
  sockets[0].event(captured(19, true))
  requests[0].resolve(Response.json(summary(20)))
  await oldHttp
  assert.deepEqual(results, [1])

  const preMutation = client.requestSummary()
  version++ // synchronous optimistic read state update
  void client.requestSummary('manual')
  void client.requestSummary('manual')
  assert.equal(requests.length, 2)
  requests[1].resolve(Response.json(summary(19)))
  await preMutation
  assert.equal(requests.length, 3)
  assert.deepEqual(results, [1])
  requests[2].resolve(Response.json(summary(0)))
  await client.requestSummary()
  assert.deepEqual(results, [1, 0])

  const hint: RealtimeEvent = { type: 'notification-changed', changed: ['notification'], updatedAt: new Date().toISOString() }
  sockets[0].event(hint)
  assert.equal(requests.length, 4)
  requests[3].resolve(new Response(null, { status: 503 }))
  await client.requestSummary()
  assert.deepEqual(results, [1, 0], 'failed retry keeps the last successful summary')
  sockets[0].event(hint)
  assert.equal(requests.length, 5)
  requests[4].resolve(Response.json(summary(5)))
  await client.requestSummary()
  assert.deepEqual(results, [1, 0, 5])

  const previousAccount = client.requestSummary()
  client.stop()
  requests[5].resolve(Response.json(summary(42)))
  await previousAccount
  assert.deepEqual(results, [1, 0, 5])
})

test('publisher batches events during one account snapshot and never publishes it after invalidation', { timeout: 8000 }, async () => {
  const started = deferred<void>()
  const stale = deferred<UnreadSummary>()
  const delivered = deferred<RealtimeEvent>()
  const hub = new RealtimeHub()
  let reads = 0
  const received: RealtimeEvent[] = []
  const socket: RealtimeSocket = { readyState: 1, send(payload) {
    const event = JSON.parse(payload) as RealtimeEvent
    received.push(event)
    delivered.resolve(event)
  } }
  const other: RealtimeEvent[] = []
  hub.add('viewer-a', socket)
  hub.add('viewer-b', { readyState: 1, send: (payload) => other.push(JSON.parse(payload) as RealtimeEvent) })
  const publisher = new RealtimePublisher(hub, async () => {
    reads++
    if (reads !== 1) return summary(1, 1)
    started.resolve()
    return stale.promise
  })
  publisher.emit('viewer-a', 'message', { conversationId: 'first' })
  await started.promise
  for (let i = 0; i < 100; i++) publisher.emit('viewer-a', 'message', { conversationId: 'second' })
  stale.resolve(summary(100))
  const event = await delivered.promise
  await delay(20)
  assert.equal(reads, 2)
  assert.equal(received.length, 1)
  assert.equal(other.length, 0)
  assert.equal(event.type, 'unread-summary')
  if (event.type !== 'unread-summary') throw Error('Expected the shared unread summary')
  assert.equal(event.summary.directMessages, 1)
  assert.deepEqual(new Set(event.conversationIds), new Set(['first', 'second']))
})
