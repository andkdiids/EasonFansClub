import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import Module from 'node:module'
import test from 'node:test'

const database = process.env.PROFILE_POST_DELETE_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' ||
    isolated.pathname !== '/ecfc_profile_post_delete_qa')) {
  throw new Error('Profile batch deletion requires its dedicated isolated loopback MySQL database')
}

test('production bulk delete route authenticates, keeps failures retriable and never purges referenced media', {
  skip: !isolated, timeout: 75_000,
}, async () => {
  const url = isolated!
  // CREATE/DROP TRIGGER are not supported by the server's prepared-statement
  // protocol. Run fixture-only DDL through the same mysql CLI used by this job.
  // The loopback/schema guard above applies first; never put a password in argv.
  const ddl = (statement: string) => {
    execFileSync('mysql', [
      '--protocol=TCP', '--host=127.0.0.1', '--port=' + (url.port || '3306'),
      '--user=' + decodeURIComponent(url.username), '--database=ecfc_profile_post_delete_qa',
      '--delimiter=//', '--execute=' + statement + '//',
    ], { env: { ...process.env, MYSQL_PWD: decodeURIComponent(url.password) }, stdio: ['ignore', 'pipe', 'pipe'] })
  }
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  // Match the project's existing route integration tests: replace only Next's
  // request-local storage adapter, not user checks, Prisma, route or service.
  let sessionCookie: string | null = null
  const invalidatedPaths: string[] = []
  type Load = (request: string, parent?: unknown, isMain?: boolean) => unknown
  const loader = Module as unknown as { _load: Load }
  const load = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = load.call(this, request, parent, isMain)
    if (request === 'next/headers') return {
      ...(actual as object), cookies: async () => ({ getAll: () => sessionCookie ? [{ value: sessionCookie }] : [] }),
    }
    if (request === 'next/cache') return {
      ...(actual as object), revalidatePath: (path: string) => invalidatedPaths.push(path), revalidateTag: () => {},
    }
    return actual
  }
  let api: typeof import('../app/api/users/me/posts/bulk-delete/route')
  let auth: typeof import('../lib/auth')
  try {
    api = await import('../app/api/users/me/posts/bulk-delete/route')
    auth = await import('../lib/auth')
  } finally {
    loader._load = load
  }
  const { prisma } = await import('../lib/prisma')
  const { loadProfilePostGroupViews } = await import('../lib/profile-post-group-views')
  const suffix = randomUUID().replaceAll('-', '').slice(0, 12)
  const id = (key: string) => 'qa-del-' + suffix + '-' + key
  const owner = id('owner'), other = id('visitor'), board = id('board'), group = id('group')
  const first = id('first'), retry = id('retry'), race = id('race'), foreign = id('foreign'), keep = id('keep')
  const asset = id('asset-shared')
  const trigger = 'qa_del_' + suffix
  const origin = 'https://ecfc.fans'
  function request(payload: unknown, requestOrigin = origin) {
    return new Request(origin + '/api/users/me/posts/bulk-delete', {
      method: 'POST', headers: { origin: requestOrigin, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
  }
  async function submit(postIds: unknown, expected: number) {
    const response = await api.POST(request({ postIds }))
    assert.equal(response.status, expected)
    return await response.json() as {
      ok: boolean; deleted?: number; failed?: number; deletedIds?: string[]; alreadyDeletedIds?: string[];
      errors?: Array<{ postId: string; code: string; message: string }>;
    }
  }
  async function live(postId: string) {
    const post = await prisma.post.findUnique({ where: { id: postId }, select: { isDeleted: true } })
    assert.ok(post)
    return !post.isDeleted
  }
  async function projection() {
    const views = await loadProfilePostGroupViews({ ownerId: owner, canViewPendingPosts: true, isSelf: true })
    const result = views.find(view => view.id === group)
    assert.ok(result)
    return result
  }
  try {
    for (const userId of [owner, other]) await prisma.user.create({ data: {
      id: userId, username: userId, usernameNormalized: userId, passwordHash: 'isolated-test-only',
      nickname: userId, Profile: { create: { displayName: userId } },
    } })
    await prisma.board.create({ data: { id: board, name: board, slug: board } })
    await prisma.userPostGroup.create({ data: { id: group, userId: owner, name: 'Isolated collection' } })
    for (const postId of [first, retry, race, foreign, keep]) await prisma.post.create({ data: {
      id: postId, title: postId, content: 'isolated synthetic post', authorId: postId === foreign ? other : owner,
      boardId: board, userPostGroupId: postId === first || postId === keep ? group : null,
      status: 'PUBLISHED', publicationStatus: 'PUBLISHED', moderationStatus: 'APPROVED',
    } })
    await prisma.userPostGroup.update({ where: { id: group }, data: { coverPostId: first } })
    await prisma.livePhotoAsset.create({ data: { id: asset, ownerId: owner, requestKey: asset,
      sourceCoverKey: asset + '/source-cover', sourceVideoKey: asset + '/source-video', status: 'READY' } })
    await prisma.postMedia.createMany({ data: [
      { postId: first, type: 'LIVE_PHOTO', livePhotoId: asset, url: '/media/qa-first-cover.webp' },
      { postId: keep, type: 'LIVE_PHOTO', livePhotoId: asset, url: '/media/qa-kept-cover.webp' },
    ] })
    await prisma.friendActivity.createMany({ data: [
      { id: id('activity-owner'), actorId: owner, type: 'POST', targetUrl: '/posts/' + first },
      { id: id('activity-foreign'), actorId: other, type: 'POST', targetUrl: '/posts/' + first },
      { id: id('activity-other-type'), actorId: owner, type: 'CHECKIN', targetUrl: '/posts/' + first },
    ] })
    const before = await projection()
    assert.equal(before.postCount, 2)
    assert.match(before.coverUrl || '', /qa-first-cover/)

    await submit([first], 401)
    const user = await auth.getCurrentUserById(owner)
    assert.ok(user)
    sessionCookie = await auth.createSessionToken(user)
    assert.equal((await api.POST(request({ postIds: [first] }, 'https://outside.invalid'))).status, 403)
    for (const malformed of [undefined, [], [first, 42], [first, ' '], Array(101).fill(first)]) await submit(malformed, 400)
    for (const unauthorized of [foreign, id('missing')]) {
      await submit([first, unauthorized], 403)
      assert.equal(await live(first), true, 'preflight forbids every mutation if one ID is unauthorised')
    }

    // A trigger on the dedicated synthetic schema gives a deterministic transaction failure.
    // It only matches a generated fixture ID and never touches real data.
    ddl(`CREATE TRIGGER \`${trigger}\` BEFORE UPDATE ON \`Post\` FOR EACH ROW BEGIN
      IF NEW.id = '${retry}' AND NEW.isDeleted = 1 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'isolated bulk QA'; END IF;
    END`)
    const mixed = await submit([first, retry, first], 200)
    assert.equal(mixed.ok, false)
    assert.equal(mixed.deleted, 1)
    assert.equal(mixed.failed, 1)
    assert.deepEqual(mixed.deletedIds, [first])
    assert.deepEqual(mixed.errors?.map(error => error.postId), [retry])
    assert.equal(await live(first), false)
    assert.equal(await live(retry), true)
    assert.equal(await live(foreign), true)
    assert.ok(invalidatedPaths.includes('/posts/' + first))
    assert.equal(await prisma.friendActivity.count({ where: { id: id('activity-owner') } }), 0)
    assert.equal(await prisma.friendActivity.count({ where: { id: { in: [id('activity-foreign'), id('activity-other-type')] } } }), 2)
    assert.equal(await prisma.livePhotoAsset.count({ where: { id: asset, status: 'READY' } }), 1)
    assert.equal(await prisma.postMedia.count({ where: { livePhotoId: asset } }), 2)
    const after = await projection()
    assert.equal(after.postCount, 1)
    assert.match(after.coverUrl || '', /qa-kept-cover/)

    ddl(`DROP TRIGGER \`${trigger}\``)
    const next = await submit([first, retry], 200)
    assert.equal(next.ok, true)
    assert.deepEqual(next.deletedIds, [retry])
    assert.deepEqual(next.alreadyDeletedIds, [first])
    const simultaneous = await Promise.all([submit([race], 200), submit([race], 200)])
    assert.deepEqual(simultaneous.flatMap(result => result.deletedIds || []), [race])
    assert.deepEqual(simultaneous.flatMap(result => result.alreadyDeletedIds || []), [race])
    assert.equal(await live(race), false)
  } finally {
    ddl(`DROP TRIGGER IF EXISTS \`${trigger}\``)
    await prisma.$disconnect()
  }
})
