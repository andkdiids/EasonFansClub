import assert from 'node:assert/strict'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import Module from 'node:module'
import test from 'node:test'
import { WebSocket as WsClient, WebSocketServer, type WebSocket } from 'next/dist/compiled/ws'
import type { RealtimeEvent } from '../lib/realtime-protocol'

const database = process.env.GLOBAL_UNREAD_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_unread_qa')) {
  throw new Error('Review summary acceptance requires the isolated loopback QA schema')
}

function nextFrame(socket: WebSocket): Promise<RealtimeEvent> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Missing review summary frame')), 10_000)
    socket.on('message', (data) => {
      clearTimeout(timeout)
      try { resolve(JSON.parse(String(data)) as RealtimeEvent) } catch (error) { reject(error) }
    })
  })
}

function assertSummary(event: RealtimeEvent, review: number, total: number) {
  assert.equal(event.type, 'unread-summary')
  if (event.type !== 'unread-summary') throw new Error('Missing unread summary')
  assert.equal(event.summary.review, review)
  assert.equal(event.summary.total, total)
}

test('actual WebSocket initial/change/reconnect summaries match authenticated HTTP review counts and isolate accounts', {
  skip: !database, timeout: 90_000,
}, async () => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let session: string | null = null
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
  const previousLoad = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = previousLoad.call(this, request, parent, isMain)
    return request === 'next/headers'
      ? { ...(actual as object), cookies: async () => ({ getAll: () => session ? [{ value: session }] : [] }) }
      : actual
  }
  const auth = await import('../lib/auth').finally(() => { loader._load = previousLoad })
  const { prisma } = await import('../lib/prisma')
  const { invalidateAdminPermissionCache } = await import('../lib/admin-permissions')
  const { RealtimeHub, RealtimePublisher } = await import('../lib/realtime')
  const { GET: httpSummary } = await import('../app/api/notifications/unread-summary/route')
  const { GET: httpCount } = await import('../app/api/notifications/unread-count/route')
  const hub = new RealtimeHub()
  const publisher = new RealtimePublisher(hub)
  const suffix = randomUUID().slice(0, 8)
  const admin = 'review-admin-' + suffix, music = 'review-music-' + suffix, viewer = 'review-viewer-' + suffix
  const actors = [admin, music, viewer]
  const preexistingTotals = new Map<string, number>()
  function expectedTotal(id: string, added: number) {
    const total = preexistingTotals.get(id)
    assert.notEqual(total, undefined, 'record the actual account baseline before writing notification fixtures')
    return total! + added
  }
  const server = createServer()
  const wss = new WebSocketServer({ noServer: true })
  const clients = new Set<WebSocket>()
  // Real TCP/WS frames, actual signed session verification, and the same default
  // publisher as server.ts; no fixture summary function is injected.
  server.on('upgrade', (req, socket, head) => {
    const token = req.headers.cookie?.split('=')[1]
    void auth.getCurrentUserFromSessionToken(token || '').then(user => {
      if (!user) { socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); return }
      wss.handleUpgrade(req, socket, head, ws => {
        const remove = hub.add(user.id, ws)
        ws.on('close', remove)
        void publisher.sendInitial(user.id, ws).catch(() => ws.close(1011, 'summary unavailable'))
      })
    }).catch(() => socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n'))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')

  async function login(id: string) {
    const user = await auth.getCurrentUserById(id)
    assert.ok(user)
    session = await auth.createSessionToken(user)
    return session
  }
  async function connect(id: string, review: number, total: number) {
    const token = await login(id)
    const Client = WsClient as unknown as new (url: string, options: { headers: Record<string, string> }) => WebSocket
    const client = new Client('ws://127.0.0.1:' + (address as { port: number }).port + '/ws', {
      headers: { cookie: auth.authCookieName + '=' + token },
    })
    clients.add(client)
    assertSummary(await nextFrame(client), review, expectedTotal(id, total))
    return client
  }
  async function getHttp(id: string, review: number, total: number) {
    await login(id)
    const response = await httpSummary(new Request('https://ecfc.fans/api/notifications/unread-summary'))
    assert.equal(response.status, 200)
    const summary = await response.json()
    assert.equal(summary.review, review)
    assert.equal(summary.total, expectedTotal(id, total))
    const countResponse = await httpCount(new Request('https://ecfc.fans/api/notifications/unread-count'))
    assert.equal(countResponse.status, 200)
    assert.deepEqual(await countResponse.json(), { count: expectedTotal(id, total) })
  }
  try {
    await prisma.user.createMany({ data: actors.map((id, i) => ({
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'isolated-review-only',
      role: i < 2 ? 'ADMIN' as const : 'USER' as const,
    })) })
    await prisma.profile.createMany({ data: actors.map(userId => ({ userId, displayName: userId })) })
    await prisma.adminPermission.createMany({ data: [
      { userId: admin, permissionKey: 'post_manage', enabled: true },
      { userId: music, permissionKey: 'music_manage', enabled: true },
    ] })
    // The workflow shares its isolated schema with an earlier unread acceptance
    // test that retains a published system broadcast. Account for real baseline
    // notices through HTTP instead of deleting those fixtures or weakening review assertions.
    for (const id of actors) {
      await login(id)
      const response = await httpSummary(new Request('https://ecfc.fans/api/notifications/unread-summary'))
      assert.equal(response.status, 200)
      const before = await response.json()
      assert.equal(before.review, 0)
      assert.ok(Number.isSafeInteger(before.total) && before.total >= 0)
      preexistingTotals.set(id, before.total)
      const countResponse = await httpCount(new Request('https://ecfc.fans/api/notifications/unread-count'))
      assert.equal(countResponse.status, 200)
      assert.deepEqual(await countResponse.json(), { count: before.total })
    }
    await prisma.notification.createMany({ data: [
      { recipientId: admin, type: 'REVIEW', title: 'fixture post', key: 'post-review:x', link: '/admin/review?type=post&targetId=x' },
      { recipientId: admin, type: 'REVIEW', title: 'fixture studio', key: 'creator-review:x', link: '/admin/review?type=creation&targetId=x' },
      { recipientId: admin, type: 'LIKE', title: 'fixture normal', key: 'like:x' },
      { recipientId: music, type: 'REVIEW', title: 'fixture concert', key: 'concert-review:x', link: '/admin/review?type=concert&targetId=x' },
      { recipientId: viewer, type: 'REVIEW', title: 'fixture unauthorized', key: 'post-review:x', link: '/admin/review?type=post&targetId=x' },
      { recipientId: viewer, type: 'ADMIN', title: 'fixture personal result', key: 'post-review-result:x', link: '/posts/x' },
    ] })
    await getHttp(admin, 2, 3)
    await getHttp(music, 1, 1)
    await getHttp(viewer, 0, 1)
    const adminSocket = await connect(admin, 2, 3)
    const musicSocket = await connect(music, 1, 1)
    const viewerSocket = await connect(viewer, 0, 1)
    const adminNext = nextFrame(adminSocket)
    await prisma.notification.update({ where: { recipientId_key: { recipientId: admin, key: 'post-review:x' } }, data: { readAt: new Date(), isRead: true } })
    publisher.emit(admin, 'notification')
    assertSummary(await adminNext, 1, expectedTotal(admin, 2))
    await getHttp(admin, 1, 2)

    // The CI QA database is a dedicated disposable loopback MySQL service,
    // and this suite runs with --test-concurrency=1. Prisma delegates are
    // dynamic proxies, so exercise a real missing-table error, not a mock.
    assert.equal(isolated?.hostname, '127.0.0.1')
    assert.equal(isolated?.pathname, '/ecfc_unread_qa')
    assert.deepEqual(await prisma.$queryRawUnsafe('SELECT DATABASE() AS db'), [{ db: 'ecfc_unread_qa' }])
    invalidateAdminPermissionCache(admin)
    await prisma.$executeRawUnsafe('RENAME TABLE `AdminPermission` TO `AdminPermission_review_summary_qa_hidden`')
    try {
      await login(admin)
      const badSummary = await httpSummary(new Request('https://ecfc.fans/api/notifications/unread-summary'))
      const badCount = await httpCount(new Request('https://ecfc.fans/api/notifications/unread-count'))
      assert.equal(badSummary.status, 503)
      assert.equal(badCount.status, 503)
      const hinted = nextFrame(adminSocket)
      publisher.emit(admin, 'notification')
      assert.equal((await hinted).type, 'notification-changed')
    } finally {
      await prisma.$executeRawUnsafe('RENAME TABLE `AdminPermission_review_summary_qa_hidden` TO `AdminPermission`')
      invalidateAdminPermissionCache(admin)
    }
    await getHttp(admin, 1, 2)
    const recovered = nextFrame(adminSocket)
    publisher.emit(admin, 'notification')
    assertSummary(await recovered, 1, expectedTotal(admin, 2))

    // Revocation and reconnect both re-resolve permissions, never another user's counts.
    await prisma.adminPermission.updateMany({ where: { userId: admin }, data: { enabled: false } })
    invalidateAdminPermissionCache(admin)
    const revoked = nextFrame(adminSocket)
    publisher.emit(admin, 'notification')
    assertSummary(await revoked, 0, expectedTotal(admin, 1))
    await getHttp(admin, 0, 1)
    adminSocket.close()
    await connect(admin, 0, 1)
    musicSocket.close()
    await connect(music, 1, 1)
    viewerSocket.close()
    await connect(viewer, 0, 1)
    assert.equal(await prisma.notification.count({ where: { recipientId: { in: actors } } }), 6)
    console.log('REAL_REVIEW_SUMMARY_HTTP_WEBSOCKET_PASS')
  } finally {
    for (const client of clients) client.terminate()
    for (const ws of wss.clients) ws.terminate()
    wss.close()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    await prisma.notification.deleteMany({ where: { recipientId: { in: actors } } })
    await prisma.adminPermission.deleteMany({ where: { userId: { in: actors } } })
    await prisma.profile.deleteMany({ where: { userId: { in: actors } } })
    await prisma.user.deleteMany({ where: { id: { in: actors } } })
    await prisma.$disconnect()
  }
})
