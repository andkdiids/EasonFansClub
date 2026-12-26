import assert from 'node:assert/strict'
import test from 'node:test'
import { randomBytes } from 'node:crypto'

const database = process.env.POST_NEXT_ISOLATED_MYSQL_URL

test('real isolated MySQL and authenticated next route: preserve public order, lifecycle, scopes and stable fallback', { skip: !database, timeout: 60_000 }, async () => {
  const url = new URL(database!)
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '33396')
  assert.equal(url.pathname, '/ecfc_post_next_qa')
  process.env.DATABASE_URL = url.href
  process.env.JWT_SECRET = randomBytes(32).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(32).toString('hex')
  process.env.MOBILE_REFRESH_TOKEN_SECRET = randomBytes(32).toString('hex')
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient({ datasources: { db: { url: url.href } } })
  const globalPrisma = globalThis as typeof globalThis & { prisma?: typeof prisma }
  assert.equal(globalPrisma.prisma, undefined)
  globalPrisma.prisma = prisma
  const { POST } = await import('../app/api/posts/[postId]/next/route')
  const { getMobileUserById, issueMobileSession } = await import('../lib/mobile-auth')
  const users = ['next-one', 'next-two', 'next-author', 'next-other']
  const lead = Date.now() - 3600_000
  const post = (id: string, offset: number) => ({
    id, title: 'Fixture ' + id, content: 'Fixture body', summary: 'Fixture summary',
    boardId: 'next-board', authorId: users[2], publishedAt: new Date(lead - offset), createdAt: new Date(lead - offset),
  })
  try {
    assert.equal(await prisma.post.count(), 0, 'fresh dedicated fixture database required')
    await prisma.board.createMany({ data: [{ id: 'next-board', slug: 'next-qa', name: 'QA' }, { id: 'next-other-board', slug: 'next-other-qa', name: 'Other' }] })
    await prisma.user.createMany({ data: users.map(id => ({ id, username: id, usernameNormalized: id, email: id + '@example.invalid', emailVerifiedAt: new Date(), nickname: id, passwordHash: 'fixture-not-a-login', status: 'ACTIVE' })) })
    await prisma.profile.createMany({ data: users.map(userId => ({ userId, displayName: userId })) })
    await prisma.post.createMany({ data: [
      post('post-current', 0), { ...post('post-next-b', 6000), publishedAt: new Date(lead - 8000) }, post('post-next-a', 6000),
      { ...post('post-private', 1000), visibility: 'PRIVATE', authorId: users[0] },
      { ...post('post-expired', 2000), expiresAt: new Date(lead - 1) },
      { ...post('post-deleted', 3000), isDeleted: true },
      { ...post('post-pending', 4000), moderationStatus: 'PENDING' },
      { ...post('post-other-board', 5000), boardId: 'next-other-board' },
      { ...post('post-video-failed', 5500) },
      { ...post('post-nonfriend', 6500), authorId: users[3] },
    ] })
    await prisma.webPostVideoSubmission.create({ data: { postId: 'post-video-failed', state: 'FAILED', assetIds: [], topicNames: [], requiresReview: false } })
    await prisma.friendFollow.createMany({ data: [
      { followerId: users[0], followedId: users[2] }, { followerId: users[2], followedId: users[0] },
    ] })
    const one = await getMobileUserById(users[0]); const two = await getMobileUserById(users[1])
    assert.ok(one && two)
    const token1 = (await issueMobileSession(one)).accessToken
    const token2 = (await issueMobileSession(two)).accessToken
    const call = async (postId: string, body: object, token = token1) => {
      const response = await POST(new Request('http://127.0.0.1:33396/api/posts/' + postId + '/next', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(body),
      }), { params: Promise.resolve({ postId }) })
      assert.equal(response.headers.get('Cache-Control'), 'private, no-store, max-age=0')
      return { status: response.status, body: await response.json() }
    }
    const scope = 'viewer:' + users[0]
    assert.deepEqual(await call('post-current', { scope }), { status: 200, body: { nextId: 'post-next-b' } })
    assert.deepEqual(await call('post-next-b', { scope }), { status: 200, body: { nextId: 'post-next-a' } })
    const candidates = ['post-current', 'post-private', 'post-expired', 'post-deleted', 'post-pending', 'post-other-board', 'post-video-failed', 'post-next-a', 'post-next-b']
    assert.deepEqual(await call('post-current', { scope, candidates, source: '/forum?board=next-qa' }), { status: 200, body: { nextId: 'post-next-a' } })
    assert.deepEqual(await call('post-current', { scope, candidates: ['post-nonfriend', 'post-next-b'], source: '/forum?sort=friends' }), { status: 200, body: { nextId: 'post-next-b' } })
    assert.deepEqual(await call('post-current', { scope, candidates: ['post-private', 'post-expired', 'post-deleted', 'post-video-failed'], source: '/forum' }), { status: 200, body: { nextId: null } })
    assert.equal((await call('post-private', { scope })).status, 404)
    assert.equal((await call('post-current', { scope }, token2)).status, 409)
    assert.equal((await call('post-current', { scope, candidates: ['post-private'], source: '/me/history' })).status, 400)
    assert.equal((await call('post-current', { scope, candidates: Array.from({ length: 49 }, (_, i) => 'fake-' + i), source: '/forum' })).status, 400)
    assert.equal((await call('post-current', { scope, source: '/forum?' + 'q'.repeat(9000) })).status, 413)
    const invalid = await POST(new Request('http://127.0.0.1:33396/api/posts/post-current/next', { method: 'POST', headers: { Authorization: 'Bearer invalid', 'Content-Type': 'application/json' }, body: JSON.stringify({ scope: 'guest' }) }), { params: Promise.resolve({ postId: 'post-current' }) })
    assert.equal(invalid.status, 401)
    const initialRateRows = await prisma.rateLimitLog.count()
    let limited = false
    for (let i = 0; i < 20; i++) {
      const result = await call('post-current', { scope })
      if (result.status === 429) { limited = true; break }
    }
    assert.ok(limited, 'authenticated high frequency calls are throttled')
    assert.equal(await prisma.rateLimitLog.count(), initialRateRows, 'read admission must not write rate-limit rows')
  } finally {
    await prisma.webPostVideoSubmission.deleteMany({ where: { postId: 'post-video-failed' } })
    await prisma.post.deleteMany({ where: { boardId: { in: ['next-board', 'next-other-board'] } } })
    await prisma.user.deleteMany({ where: { id: { in: users } } })
    await prisma.board.deleteMany({ where: { id: { in: ['next-board', 'next-other-board'] } } })
    await prisma.$disconnect()
  }
})
