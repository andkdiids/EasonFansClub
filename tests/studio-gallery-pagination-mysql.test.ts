import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'

const isolatedUrl = process.env.STUDIO_GALLERY_ISOLATED_MYSQL_URL

test('isolated MySQL: real gallery list/count, filter, sort, visibility, viewer state and exact card identity', { skip: !isolatedUrl, timeout: 90_000 }, async () => {
  const endpoint = new URL(isolatedUrl!)
  assert.equal(endpoint.protocol, 'mysql:')
  assert.equal(endpoint.hostname, '127.0.0.1')
  assert.equal(endpoint.port, '33391')
  assert.equal(endpoint.pathname, '/ecfc_studio_gallery_qa')
  process.env.DATABASE_URL = endpoint.href
  process.env.JWT_SECRET = randomBytes(32).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(32).toString('hex')
  process.env.MOBILE_REFRESH_TOKEN_SECRET = randomBytes(32).toString('hex')
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient({ datasources: { db: { url: endpoint.href } } })
  const globalPrisma = globalThis as typeof globalThis & { prisma?: typeof prisma }
  assert.equal(globalPrisma.prisma, undefined)
  globalPrisma.prisma = prisma
  try {
    assert.equal(await prisma.studioProject.count(), 0)
    const ids = ['gallery-author', 'gallery-viewer', 'gallery-other', 'gallery-deleted']
    await prisma.user.createMany({ data: ids.map(id => ({ id, username: id, usernameNormalized: id,
      email: id + '@example.invalid', emailVerifiedAt: new Date(), nickname: id, passwordHash: 'fixture-not-a-login', status: 'ACTIVE', isDeleted: id === 'gallery-deleted' })) })
    await prisma.profile.createMany({ data: ids.map(userId => ({ userId, displayName: userId })) })
    const fixtures = Array.from({ length: 101 }, (_, i) => ({
      id: 'gallery-work-' + String(i).padStart(3, '0'), userId: ids[0], toolSlug: i % 2 ? 'beads' : 'avatar-frame',
      title: 'Gallery fixture ' + i, data: { version: 1, tool: i % 2 ? 'beads' : 'avatar-frame' },
      visibility: 'PUBLIC' as const, reviewStatus: 'APPROVED' as const, updatedAt: new Date('2026-01-01T00:00:00Z'),
      likeCount: i % 7, favoriteCount: i % 3,
    }))
    await prisma.studioProject.createMany({ data: [...fixtures,
      { ...fixtures[0], id: 'gallery-private', visibility: 'PRIVATE' },
      { ...fixtures[0], id: 'gallery-pending', reviewStatus: 'PENDING' },
      { ...fixtures[0], id: 'gallery-deleted-work', userId: ids[3] },
    ] })
    await prisma.studioProjectLike.create({ data: { projectId: fixtures[100].id, userId: ids[1] } })
    await prisma.studioProjectFavorite.create({ data: { projectId: fixtures[100].id, userId: ids[2] } })
    const { listPublicStudioProjects } = await import('../lib/studio/public')
    const collected: string[] = []
    for (let page = 1; page <= 7; page++) {
      const result = await listPublicStudioProjects({ page, pageSize: 16, viewerId: ids[1] })
      assert.equal(result.total, 101)
      assert.equal(result.page, page)
      assert.equal(result.projects.length, page === 7 ? 5 : 16)
      assert.equal(result.hasMore, page < 7)
      collected.push(...result.projects.map(project => project.id))
      if (page === 1) {
        assert.equal(result.projects[0].isLiked, true)
        assert.equal(result.projects[0].isFavorited, false)
      }
    }
    assert.deepEqual(collected, fixtures.map(item => item.id).reverse())
    const other = await listPublicStudioProjects({ pageSize: 16, viewerId: ids[2] })
    assert.equal(other.projects[0].isLiked, false)
    assert.equal(other.projects[0].isFavorited, true)
    const filtered = await listPublicStudioProjects({ sort: 'hot', page: 999, pageSize: 16, toolSlug: 'beads' })
    assert.equal(filtered.total, 50)
    assert.equal(filtered.page, 4)
    assert.equal(filtered.projects.length, 2)
    assert.ok(filtered.projects.every(project => project.toolSlug === 'beads'))
    const { GET } = await import('../app/api/studio/gallery/route')
    const response = await GET(new Request('http://127.0.0.1:33392/api/studio/gallery?page=7&pageSize=16'))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control') || '', /private.*no-store/)
    const body = await response.json()
    assert.equal(body.total, 101)
    assert.equal(body.projects.length, 5)
    const { getMobileUserById, issueMobileSession } = await import('../lib/mobile-auth')
    const viewer = await getMobileUserById(ids[1])
    assert.ok(viewer)
    const session = await issueMobileSession(viewer)
    const author = await prisma.user.findUniqueOrThrow({ where: { id: ids[0] }, select: { uid: true } })
    const { GET: getFriends } = await import('../app/api/friends/list/route')
    const lookup = () => getFriends(new Request('http://127.0.0.1:33392/api/friends/list?exactUid=' + author.uid, { headers: { Authorization: 'Bearer ' + session.accessToken } }))
    const lookupResponse = await lookup()
    assert.equal(lookupResponse.status, 200)
    const card = await lookupResponse.json()
    assert.equal(card.viewerId, ids[1])
    assert.deepEqual(card.results.map((result: { id: string; uid: number }) => [result.id, result.uid]), [[ids[0], author.uid]])
    await prisma.block.create({ data: { blockerId: ids[0], blockedId: ids[1] } })
    assert.deepEqual((await (await lookup()).json()).results, [])
  } finally {
    await prisma.$disconnect()
  }
})
