import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Module from 'node:module'
import test from 'node:test'

const database = process.env.POST_BROWSE_HISTORY_TEST_DATABASE_URL
const url = database ? new URL(database) : null
if (url && (url.protocol !== 'mysql:' || url.hostname !== '127.0.0.1' || url.pathname !== '/ecfc_post_browse_qa')) {
  throw new Error('Expected the isolated loopback footprint QA database')
}

test('detail visit route isolates real account histories and redacts a post after access is revoked', { skip: !url }, async () => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let session: string | undefined
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
  const load = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = load.call(this, request, parent, isMain)
    return request === 'next/headers' ? { ...(actual as object), cookies: async () => ({
      getAll: () => session ? [{ value: session }] : [], get: () => undefined,
    }) } : actual
  }
  const [route, auth] = await (async () => {
    try {
      return [await import('../app/api/posts/[postId]/view/route'), await import('../lib/auth')] as const
    } finally { loader._load = load }
  })()
  const { prisma } = await import('../lib/prisma')
  const { createPostBrowsePermit } = await import('../lib/post-browse-permit')
  const { getRecentActivityPage } = await import('../lib/recent-activity')
  const id = (label: string) => 'qa-foot-' + suffix + '-' + label
  const suffix = randomUUID()
  const [actor, other, author, board, post] = ['actor', 'other', 'author', 'board', 'post'].map(id)
  const origin = 'https://ecfc.fans'
  const visit = (permit?: string, requestOrigin = origin) => route.POST(new Request(origin + '/api/posts/' + post + '/view', {
    method: 'POST', headers: { origin: requestOrigin, ...(permit ? { 'x-ecfc-browse-permit': permit } : {}) },
  }), { params: Promise.resolve({ postId: post }) })
  const footprint = (userId: string) => getRecentActivityPage({ userId, tab: 'views', range: 'all', page: 1 }, prisma)
  try {
    for (const uid of [actor, other, author]) await prisma.user.create({ data: {
      id: uid, username: uid, usernameNormalized: uid, passwordHash: 'isolated-test-only', nickname: uid,
      Profile: { create: { displayName: uid } },
    } })
    await prisma.board.create({ data: { id: board, name: board, slug: board } })
    await prisma.post.create({ data: { id: post, authorId: author, boardId: board, title: 'qa canary title', content: 'qa canary body' } })
    const permit = createPostBrowsePermit(actor, post)
    assert.ok(permit)
    assert.equal((await visit(permit)).status, 200)
    assert.equal(await prisma.profilePostViewHistory.count({ where: { postId: post } }), 0)
    const user = await auth.getCurrentUserById(actor)
    assert.ok(user)
    session = await auth.createSessionToken(user)
    assert.equal((await visit(permit, 'https://outside.invalid')).status, 403)
    assert.equal((await visit()).status, 200)
    assert.equal((await visit(createPostBrowsePermit(other, post))).status, 200)
    assert.equal(await prisma.profilePostViewHistory.count({ where: { postId: post } }), 0)
    const responses = await Promise.all([visit(permit), visit(permit)])
    assert.ok(responses.every(response => response.status === 200))
    assert.equal(await prisma.profilePostViewHistory.count({ where: { postId: post } }), 1)
    assert.equal((await footprint(actor)).items[0]?.post?.id, post)
    assert.deepEqual((await footprint(other)).items, [])
    await prisma.post.update({ where: { id: post }, data: { visibility: 'PRIVATE' } })
    assert.equal((await visit(permit)).status, 404)
    const hidden = (await footprint(actor)).items
    assert.equal(hidden[0]?.post, null)
    assert.equal(hidden[0]?.postStatus, 'UNAVAILABLE')
    for (const protectedValue of [post, author, 'qa canary title', 'qa canary body']) {
      assert.ok(!JSON.stringify(hidden).includes(protectedValue))
    }
  } finally {
    await prisma.post.deleteMany({ where: { id: post } })
    await prisma.board.deleteMany({ where: { id: board } })
    await prisma.user.deleteMany({ where: { id: { in: [actor, other, author] } } })
    await prisma.$disconnect()
  }
})
