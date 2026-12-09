import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { performance } from 'node:perf_hooks'
import test from 'node:test'
import { assertLoopbackFollowQa } from '../lib/follow-perf-qa'

type Variant = 'baseline' | 'candidate'
type FollowShape = 'hot' | 'spread' | 'get'
type HttpBody = { ok?: boolean; relation?: string; kind?: string }
type HttpObservation = { status: number; expected: boolean; ms: number }

const base = 'http://127.0.0.1:31827'
const fixtureSecret = 'isolated-follow-http-only-not-a-production-secret'
const qaEnabled = process.env.FOLLOW_HTTP_QA === '1'

test('loopback Node HTTP + real Next middleware/handlers: authenticated follow and read controls', {
  skip: !qaEnabled, timeout: 86_000,
}, async t => {
  const db = assertLoopbackFollowQa(process.env.FOLLOW_PERF_DATABASE_URL, process.env.NODE_ENV)
  assert.equal(new URL(db).port, '3306')
  assert.equal(process.env.JWT_SECRET, fixtureSecret)
  assert.equal(process.env.FOLLOW_HTTP_BASE, base)
  assert.ok(!('prisma' in globalThis), 'Use a fresh isolated test process')
  const configuredVariant = process.env.FOLLOW_HTTP_VARIANT
  assert.ok(configuredVariant === 'baseline' || configuredVariant === 'candidate')
  const variant: Variant = configuredVariant
  process.env.DATABASE_URL = db
  const { prisma } = await import('../lib/prisma')
  const { authCookieName, createSessionToken } = await import('../lib/auth')
  const tag = 'fhttp-' + randomUUID().slice(0, 7)
  const all: string[] = []
  const deadline = performance.now() + 72_000

  const path = (target: string, shape: FollowShape) => shape === 'get'
    ? '/api/users/' + encodeURIComponent(target) + '/connections?tab=followers'
    : '/api/friends/' + encodeURIComponent(target) + '/follow'

  function call(target: string, shape: FollowShape, cookie?: string, crossOrigin = false) {
    const headers = new Headers({
      Origin: crossOrigin ? 'https://unrelated.invalid' : base,
      'Sec-Fetch-Site': crossOrigin ? 'cross-site' : 'same-origin',
    })
    if (cookie) headers.set('Cookie', cookie)
    return fetch(base + path(target, shape), {
      method: shape === 'get' ? 'GET' : 'POST', headers, redirect: 'manual',
      signal: AbortSignal.timeout(2500),
    })
  }

  async function seed(concurrency: number, shape: FollowShape, stamp: string) {
    const actors = Array.from({ length: concurrency }, (_, i) => tag + '-' + stamp + '-a' + i)
    const targets = Array.from({ length: shape === 'hot' ? 1 : concurrency }, (_, i) => tag + '-' + stamp + '-b' + i)
    const ids = [...actors, ...targets]
    await prisma.user.createMany({ data: ids.map(id => ({ id, username: id, usernameNormalized: id, passwordHash: 'synthetic-test', nickname: 'Synthetic' })) })
    all.push(...ids)
    await prisma.profile.createMany({ data: ids.map(userId => ({ userId, displayName: 'Synthetic' })) })
    const users = await prisma.user.findMany({
      where: { id: { in: actors } },
      select: { id: true, uid: true, username: true, nickname: true, role: true },
    })
    const cookies = new Map(await Promise.all(users.map(async user => [user.id, authCookieName + '=' + await createSessionToken(user)] as const)))
    return { actors, targets, cookies }
  }

  async function threads() {
    const rows = await prisma.$queryRaw<Array<{ Variable_name: string; Value: string | Uint8Array }>>`SHOW GLOBAL STATUS LIKE 'Threads_running'`
    const raw = rows[0]?.Value
    const value = Number(raw instanceof Uint8Array ? Buffer.from(raw).toString('utf8') : raw)
    assert.ok(Number.isFinite(value) && value >= 0, 'Isolated thread counter unavailable')
    return value
  }

  try {
    assert.equal(await prisma.user.count(), 0, 'Disposable fixture cannot contain other users')
    const warm = await seed(1, 'hot', 'warm')
    const [target] = warm.targets
    const cookie = warm.cookies.get(warm.actors[0])
    assert.ok(cookie)
    const unauthorized = await call(target, 'hot')
    assert.equal(unauthorized.status, 401)
    await unauthorized.arrayBuffer()
    const [header, body, signature] = cookie.split('.')
    assert.ok(signature)
    const tampered = [header, body, (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1)].join('.')
    const badSignature = await call(target, 'hot', tampered)
    assert.equal(badSignature.status, 401)
    await badSignature.arrayBuffer()
    const crossSite = await call(target, 'hot', cookie, true)
    assert.equal(crossSite.status, 403)
    assert.equal((await crossSite.json() as { code: string }).code, 'CSRF_BLOCKED')
    for (let i = 0; i < 2; ++i) {
      const read = await call(target, 'get', cookie)
      assert.equal(read.status, 200)
      await read.arrayBuffer()
    }
    assert.equal(await prisma.friendFollow.count(), 0, 'Unauthorized, tampered and cross-site checks cannot write')
    const valid = await call(target, 'hot', cookie)
    assert.equal(valid.status, 200)
    assert.equal((await valid.json() as HttpBody).relation, 'FOLLOWING')
    assert.equal(await prisma.friendFollow.count(), 1, 'Legitimate signed auth reaches the real handler exactly once')
    const baselineThreads = await threads()
    const levels: readonly number[] = process.env.FOLLOW_HTTP_RAMP_QA === '1' ? [1, 5, 10, 25, 50] : [1, 5, 10]
    for (const [level, concurrency] of levels.entries()) {
      const shapes: readonly FollowShape[] = level % 2 === (variant === 'candidate' ? 1 : 0)
        ? ['hot', 'get', 'spread'] : ['spread', 'get', 'hot']
      for (const shape of shapes) {
        assert.ok(performance.now() < deadline, 'Stopped before next wave: time budget exhausted')
        const { actors, targets, cookies } = await seed(concurrency, shape, concurrency + '-' + shape)
        const wall = performance.now()
        const outcomes: PromiseSettledResult<HttpObservation>[] = await Promise.allSettled(actors.map(async (actor, i): Promise<HttpObservation> => {
          const start = performance.now()
          const key = cookies.get(actor)
          assert.ok(key)
          const response = await call(targets[shape === 'hot' ? 0 : i], shape, key)
          const body = await response.json() as HttpBody
          return {
            status: response.status,
            expected: shape === 'get' ? body.kind === 'followers' : body.ok === true && body.relation === 'FOLLOWING',
            ms: performance.now() - start,
          }
        }))
        const responses: HttpObservation[] = outcomes.flatMap(o => o.status === 'fulfilled' ? [o.value] : [])
        const times: number[] = responses.map(r => r.ms).sort((a, b) => a - b)
        const p = (fraction: number): number | null => times.length ? Math.round(times[Math.ceil(times.length * fraction) - 1] * 100) / 100 : null
        const successes = responses.filter(r => r.status === 200 && r.expected).length
        const errors = Object.fromEntries([401, 403, 409, 429, 500, 503].map(status => [status, responses.filter(r => r.status === status).length]))
        t.diagnostic(JSON.stringify({
          label: 'isolated loopback Node HTTP + real Next route/middleware (not next dev server)', variant, shape, concurrency,
          successes, failures: concurrency - successes, clientFailure: concurrency - responses.length,
          errors, p50: p(.50), p95: p(.95), p99: p(.99), wallMs: Math.round(performance.now() - wall),
        }))
        assert.equal(successes, concurrency, 'Stopped after HTTP failure or actual limit; do not retry or ramp')
        const threshold = shape === 'get' ? 500 : 1000
        assert.ok((p(.95) ?? Infinity) <= threshold, 'Stopped on HTTP p95 threshold')
        const [edges, projection, notices] = await Promise.all([
          prisma.friendFollow.count({ where: { followerId: { in: actors }, followedId: { in: targets } } }),
          prisma.follow.count({ where: { followerId: { in: actors }, followingId: { in: targets } } }),
          prisma.notification.count({ where: { actorId: { in: actors }, recipientId: { in: targets }, type: 'FOLLOW' } }),
        ])
        const expected = shape === 'get' ? 0 : concurrency
        assert.deepEqual([edges, projection, notices], [expected, expected, expected], 'Do not ramp when effects differ from the HTTP outcomes')
        let active = await threads()
        for (let i = 0; active > baselineThreads + 2 && i < 5; i++) {
          await new Promise(resolve => setTimeout(resolve, 180))
          active = await threads()
        }
        assert.ok(active <= baselineThreads + 2, 'Stopped because database activity did not drain to baseline')
      }
    }
  } finally {
    try {
      if (all.length) {
        await prisma.notification.deleteMany({ where: { OR: [{ actorId: { in: all } }, { recipientId: { in: all } }] } })
        await prisma.friendFollow.deleteMany({ where: { followerId: { in: all } } })
        await prisma.follow.deleteMany({ where: { followerId: { in: all } } })
        await prisma.user.deleteMany({ where: { id: { in: all } } })
      }
    } finally { await prisma.$disconnect() }
  }
})
