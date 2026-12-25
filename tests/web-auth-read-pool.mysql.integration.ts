import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const url = process.env.WEB_ACCOUNT_TEST_DATABASE_URL
const parsed = url ? new URL(url) : null
const isolated = parsed?.protocol === 'mysql:' && parsed.hostname === '127.0.0.1' && parsed.pathname === '/ecfc_web_account_qa'

function latch() {
  let signal!: () => void
  const promise = new Promise<void>(resolve => { signal = resolve })
  return { promise, signal }
}

test('real HTTP account ingress retains identity while business pool is exhausted; auth outage fails closed', { skip: !isolated, timeout: 60000 }, async () => {
  assert.ok(url && parsed && isolated)
  const business = new URL(url)
  business.searchParams.set('connection_limit', '1')
  business.searchParams.set('pool_timeout', '1')
  process.env.DATABASE_URL = business.toString()
  process.env.WEB_AUTH_READ_POOL_V1 = '1'
  process.env.REDEMPTION_PACKET_HTTP_RUNTIME = '0'
  process.env.JWT_SECRET = 'isolated-auth-reserve-qa-only-secret'
  const { prisma } = await import('../lib/prisma')
  const { getAuthReadPrisma } = await import('../lib/auth-read-prisma')
  const { webAccountStore: store } = await import('../lib/web-account-runtime')
  const { getCurrentUserById, createSessionToken, getCurrentUserFromSessionToken, isAuthServiceUnavailableError } = await import('../lib/auth')
  const { withWebAccountIngress, getWebAccountRequestActor } = await import('../lib/web-account-ingress')
  const { webAccountCookieName } = await import('../lib/web-account-web-policy')
  const fixture = new PrismaClient({ datasources: { db: { url } } })
  const reserve = getAuthReadPrisma()
  assert.notEqual(prisma, reserve)
  assert.equal(getAuthReadPrisma(), reserve)
  const users = ['auth-reserve-a-' + randomUUID(), 'auth-reserve-b-' + randomUUID()]
  const containers: string[] = []
  let listener: ReturnType<typeof createServer> | undefined
  const releases: Array<() => void> = []
  const outstanding: Promise<unknown>[] = []
  const hold = async (client: PrismaClient) => {
    const entered = latch(), release = latch()
    releases.push(release.signal)
    const task = client.$transaction(async tx => {
      await tx.$queryRaw`SELECT 1`
      entered.signal()
      await release.promise
    }, { maxWait: 2000, timeout: 30000 })
    // Surface rejection promptly while guaranteeing teardown awaits it.
    outstanding.push(task)
    await Promise.race([entered.promise, task.then(() => { throw new Error('hold ended early') })])
    return { release: release.signal, task }
  }
  try {
    for (const id of users) await fixture.user.create({ data: {
      id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'fixture-only',
      Profile: { create: { displayName: id } },
    } })
    const issued = new Date(Date.now() - 1000)
    const login = (userId: string) => ({ userId, authenticatedAt: issued, expiresAt: new Date(Date.now() + 600000) })
    const established = await store.establish(login(users[0]), 900)
    assert.equal(established.code, 'ESTABLISHED')
    if (established.code !== 'ESTABLISHED') throw Error('fixture establish failed')
    containers.push(established.actor.containerId)
    const initialView = { containerId: established.actor.containerId, generation: '1' }
    const added = await store.addOrReverify(established.handle, initialView, login(users[1]))
    assert.equal(added.code, 'SAVED')
    if (!('actor' in added)) throw Error('fixture add failed')
    const current = await store.resolve(established.handle)
    assert.ok(current)
    const legacy = await getCurrentUserById(users[0])
    assert.ok(legacy)
    const token = await createSessionToken(legacy)
    const dispatch = withWebAccountIngress(async (_req, res) => {
      const actor = getWebAccountRequestActor()
      assert.ok(actor)
      const user = await getCurrentUserById(actor.userId)
      assert.ok(user)
      assert.equal(user.id, actor.userId)
      res.end(user.id)
    }, store.resolve, () => true, undefined, store.resolveRecovery,
      { isPage: p => p === '/', isStaticAsset: () => false }, undefined, store.resolveDocument)
    listener = createServer((req, res) => { void Promise.resolve().then(() => dispatch(req, res)).catch(() => { res.writeHead(503); res.end() }) })
    await new Promise<void>(resolve => listener!.listen(0, '127.0.0.1', resolve))
    const addr = listener.address()
    assert.ok(addr && typeof addr !== 'string')
    const get = (path: string, headers: Record<string, string>) => new Promise<{ status: number; body: string; setCookie: boolean }>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: addr.port, path, headers }, res => {
        let body = ''
        res.on('data', chunk => { body += String(chunk) })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body, setCookie: res.headers['set-cookie'] !== undefined }))
      })
      req.on('error', reject)
      req.end()
    })
    const cookie = { cookie: webAccountCookieName + '=' + established.handle }
    const pinned = { ...cookie, 'x-ecfc-account-container': current.containerId, 'x-ecfc-account-generation': String(current.generation) }
    const document = { ...cookie, accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }

    const blocked = await hold(prisma)
    await assert.rejects(prisma.user.findUnique({ where: { id: users[0] } }), { code: 'P2024' })
    const baseline = await get('/', document)
    assert.equal(baseline.status, 200)
    assert.equal(baseline.body, current.userId)
    for (const response of await Promise.all(Array.from({ length: 6 }, () => get('/api/private', pinned)))) {
      assert.equal(response.status, 200)
      assert.equal(response.body, current.userId)
    }
    assert.equal((await get('/api/private', { ...pinned, 'x-ecfc-account-generation': String(current.generation - 1) })).status, 409)
    assert.equal((await get('/api/private', { ...pinned, 'x-ecfc-account-container': 'other' })).status, 409)
    assert.equal((await get('/api/private', { ...pinned, cookie: webAccountCookieName + '=invalid' })).status, 401)
    assert.equal((await getCurrentUserFromSessionToken(token))?.id, users[0])
    assert.equal(await store.hasEnrollmentHandle(established.handle), true)
    assert.equal((await store.admitWrite(established.handle, { containerId: current.containerId, generation: String(current.generation) })).code, 'ADMITTED')
    const candidateSlot = await fixture.webAccountSlot.findFirstOrThrow({ where: { containerId: current.containerId, userId: { not: current.userId } } })
    await assert.rejects(store.switch(established.handle, { containerId: current.containerId, generation: String(current.generation) }, candidateSlot.id),
      (error: unknown) => ['P2024', 'P2028'].includes(String((error as {code?: string}).code)))
    assert.equal((await store.resolve(established.handle))?.generation, current.generation)
    blocked.release()
    await blocked.task

    const reserveHolds = await Promise.all(Array.from({ length: 3 }, () => hold(reserve)))
    assert.ok(await prisma.user.findUnique({ where: { id: users[0] } }))
    const unavailable = await get('/', document)
    assert.equal(unavailable.status, 503)
    assert.match(unavailable.body, /<h1>暂时无法连接<\/h1>/)
    assert.match(unavailable.body, /无需重新登录/)
    const apiError = await get('/api/private', pinned)
    assert.equal(apiError.status, 503)
    assert.equal(JSON.parse(apiError.body).code, 'WEB_ACCOUNT_AUTH_UNAVAILABLE')
    assert.equal(unavailable.setCookie, false, 'temporary auth outage must not clear a valid session')
    await assert.rejects(getCurrentUserFromSessionToken(token), isAuthServiceUnavailableError)
    for (const item of reserveHolds) item.release()
    await Promise.all(reserveHolds.map(item => item.task))
    assert.equal((await get('/', document)).status, 200)

    // The original switch/write fence and revocation continue to consult current durable state.
    const otherSlot = await fixture.webAccountSlot.findFirstOrThrow({ where: { containerId: current.containerId, userId: { not: current.userId } } })
    const switched = await store.switch(established.handle, { containerId: current.containerId, generation: String(current.generation) }, otherSlot.id)
    assert.equal(switched.code, 'SWITCHED')
    assert.equal((await get('/api/private', pinned)).status, 409)
    assert.equal((await get('/', document)).body, otherSlot.userId)
    const revoked = new Date(Date.now() + 1000)
    await fixture.accountSecurityLog.create({ data: { userId: otherSlot.userId, action: 'PASSWORD_RESET_SUCCEEDED', createdAt: revoked } })
    assert.equal(await store.resolve(established.handle), null)
    assert.equal((await get('/api/private', { ...pinned, 'x-ecfc-account-generation': String(current.generation + 1) })).status, 401)
    await fixture.accountSecurityLog.create({ data: { userId: users[0], action: 'PASSWORD_RESET_SUCCEEDED', createdAt: revoked } })
    assert.equal(await getCurrentUserFromSessionToken(token), null)
  } finally {
    for (const release of releases) release()
    await Promise.allSettled(outstanding)
    if (listener) {
      listener.closeAllConnections()
      await new Promise<void>(resolve => listener!.close(() => resolve()))
    }
    await fixture.webAccountContainer.deleteMany({ where: { id: { in: containers } } })
    await fixture.user.deleteMany({ where: { id: { in: users } } })
    await Promise.all([fixture.$disconnect(), reserve.$disconnect(), prisma.$disconnect()])
  }
})
