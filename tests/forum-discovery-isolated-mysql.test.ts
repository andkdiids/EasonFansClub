import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ForumDiscoveryResponse } from '../lib/forum-discovery'
import { runIsolatedForumLoad } from './fixtures/forum-discovery-http-load'

const isolatedDatabaseUrl = process.env.FORUM_DISCOVERY_ISOLATED_MYSQL_URL
const loadEnabled = process.env.FORUM_DISCOVERY_LOAD_QA === '1'

test('isolated MySQL: forum discovery preserves eligibility and keyset order', {
  skip: !isolatedDatabaseUrl,
  timeout: loadEnabled ? 900_000 : 60_000,
}, async () => {
  const endpoint = new URL(isolatedDatabaseUrl!)
  assert.equal(endpoint.protocol, 'mysql:')
  assert.equal(endpoint.hostname, '127.0.0.1')
  assert.equal(endpoint.port, '33397')
  assert.match(endpoint.pathname, /^\/ecfc_forum_discovery_qa_[a-f0-9]{8}$/)
  assert.ok([...endpoint.searchParams.keys()].every(key => key === 'connection_limit'))
  process.env.DATABASE_URL = endpoint.href
  process.env.JWT_SECRET = randomBytes(32).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(32).toString('hex')
  process.env.MOBILE_REFRESH_TOKEN_SECRET = randomBytes(32).toString('hex')
  const { PrismaClient } = await import('@prisma/client')
  const prisma = new PrismaClient({ datasources: { db: { url: endpoint.href } }, log: [{ emit: 'event', level: 'query' }] })
  const globalPrisma = globalThis as typeof globalThis & { prisma?: typeof prisma }
  assert.equal(globalPrisma.prisma, undefined, 'the app Prisma module must not have initialized outside the isolated URL')
  globalPrisma.prisma = prisma
  let queryCount = 0
  let queryDurationMs = 0
  let pinSqlTrace: string[] | null = null
  prisma.$on('query', event => {
    queryCount += 1
    queryDurationMs += event.duration
    pinSqlTrace?.push(event.query)
  })
  const { POST } = await import('../app/api/forum/discover/route')
  const variant = process.env.FORUM_DISCOVERY_LOAD_VARIANT
  const referenceTimeMs = loadEnabled ? Number(process.env.FORUM_DISCOVERY_LOAD_REFERENCE_MS) : Date.now()
  assert.ok(Number.isSafeInteger(referenceTimeMs) && referenceTimeMs > Date.UTC(2025, 0, 1) && referenceTimeMs <= Date.now())
  if (loadEnabled) assert.ok(variant === 'before' || variant === 'after')
  const { getMobileUserById, issueMobileSession } = await import('../lib/mobile-auth')
  const prefix = loadEnabled ? 'forum-load-v2' : 'forum-qa-' + randomUUID()
  const boardId = prefix + '-board'
  const ids = Array.from({ length: 15 }, (_, i) => prefix + '-author-' + i)
  const pinnedId = prefix + '-pin'
  const topics = ['repeat', 'distinct', 'newer', 'older', 'hidden'].map(name => prefix + '-topic-' + name)
  const hiddenIds = [prefix + '-private', prefix + '-expired', prefix + '-deleted']
  const lead = new Date(referenceTimeMs - 3600_000)
  try {
    assert.equal(await prisma.post.count(), 0, 'fresh dedicated fixture database required')
    await prisma.board.create({ data: { id: boardId, slug: 'qa-forum', name: 'Forum discovery fixture' } })
    await prisma.user.createMany({ data: ids.map(id => ({
      id, username: id, usernameNormalized: id, email: id + '@example.invalid',
      emailVerifiedAt: new Date(), nickname: id, passwordHash: 'fixture-not-a-login', status: 'ACTIVE',
    })) })
    await prisma.profile.createMany({ data: ids.map(userId => ({ userId, displayName: userId })) })
    const featured = Array.from({ length: 620 }, (_, i) => {
      const createdAt = new Date(lead.getTime() - i * 120_000)
      return { id: prefix + '-post-' + String(i).padStart(4, '0'), title: 'Fixture ' + i, content: 'Fixture body', boardId, authorId: ids[!loadEnabled && i >= 440 && i < 570 ? 4 : i % ids.length],
        createdAt, publishedAt: createdAt, likeCount: i % 23, replyCount: i % 5, favoriteCount: i % 7, viewCount: i % 61 }
    })
    await prisma.post.createMany({ data: [
      ...featured,
      { ...featured[0], id: pinnedId, isPinned: true, title: 'Fixture pin' },
      { ...featured[0], id: hiddenIds[0], visibility: 'PRIVATE' },
      { ...featured[0], id: hiddenIds[1], expiresAt: new Date(Date.now() - 1) },
      { ...featured[0], id: hiddenIds[2], isDeleted: true },
    ] })
    await prisma.topic.createMany({ data: topics.map(id => ({ id, name: id, normalizedName: id })) })
    const visibleTaggedPosts = [featured[0], featured[1], featured[585], featured[586]]
    await prisma.post.updateMany({ where: { id: { in: visibleTaggedPosts.map(post => post.id) } }, data: { likeCount: 0, replyCount: 0 } })
    await prisma.postTopic.createMany({ data: [
      ...featured.map(post => ({ postId: post.id, topicId: topics[1] })),
      ...featured.filter(post => post.authorId === ids[0]).map(post => ({ postId: post.id, topicId: topics[0] })),
      ...visibleTaggedPosts.map((post, i) => ({ postId: post.id, topicId: i < 2 ? topics[2] : topics[3] })),
      ...hiddenIds.map(postId => ({ postId, topicId: topics[4] })),
    ] })
    if (!loadEnabled) {
      const { getForumHeaderTopics } = await import('../lib/topic-service')
      const rankedTopics = await getForumHeaderTopics()
      assert.deepEqual(rankedTopics.map(topic => [topic.id, topic.participantCount]), [[topics[1], 15], [topics[2], 2], [topics[3], 2]])
      assert.equal(rankedTopics[0].postCount, 620, 'trending aggregation must cross the 500-row batch boundary')
    }
    await prisma.friendFollow.createMany({ data: [
      { followerId: ids[0], followedId: ids[1] },
      { followerId: ids[1], followedId: ids[0] },
      { followerId: ids[0], followedId: ids[2] }, // One-way follows are not mutual friends.
      { followerId: ids[0], followedId: ids[3] },
      { followerId: ids[3], followedId: ids[0] },
    ] })
    await prisma.block.create({ data: { blockerId: ids[3], blockedId: ids[0] } })
    if (loadEnabled && (variant === 'before' || variant === 'after')) {
      const viewerIds = ids.slice(4, 12)
      await prisma.friendFollow.createMany({
        data: viewerIds.flatMap(viewerId => ids.slice(0, 3).flatMap(authorId => [
          { followerId: viewerId, followedId: authorId },
          { followerId: authorId, followedId: viewerId },
        ])),
      })
      const accessTokens = await Promise.all(viewerIds.map(async id => {
        const user = await getMobileUserById(id)
        assert.ok(user)
        return (await issueMobileSession(user)).accessToken
      }))
      await runIsolatedForumLoad({
        isolatedUrl: endpoint, route: POST, accessTokens, variant, referenceTimeMs,
        fixtureBoard: 'qa-forum', queryCounter: () => ({ count: queryCount, durationMs: queryDurationMs }),
        mysqlCounters: async () => {
          const rows = await prisma.$queryRaw<Array<{ Variable_name: string; Value: string }>>`
            SHOW GLOBAL STATUS WHERE Variable_name IN
            ('Connections', 'Questions', 'Slow_queries', 'Innodb_rows_read', 'Bytes_sent', 'Bytes_received')
          `
          return Object.fromEntries(rows.map(row => [row.Variable_name, Number(row.Value)]))
        },
      })
      return
    }
    const viewer = await getMobileUserById(ids[0])
    assert.ok(viewer)
    const session = await issueMobileSession(viewer)
    const call = async (body: Record<string, unknown>) => {
      const before = queryCount
      const start = performance.now()
      const response = await POST(new Request('http://127.0.0.1:33398/api/forum/discover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.accessToken },
        body: JSON.stringify(body),
      }))
      const payload = await response.text()
      return { status: response.status, bytes: Buffer.byteLength(payload), ms: performance.now() - start,
        queries: queryCount - before, body: JSON.parse(payload) as ForumDiscoveryResponse }
    }
    const latest = await call({ mode: 'latest', limit: 12, includeTopics: false })
    assert.equal(latest.status, 200)
    assert.equal(latest.body.posts[0].id, pinnedId)
    assert.ok(latest.body.nextCursor)
    const latestNext = await call({ mode: 'latest', limit: 12, cursor: latest.body.nextCursor, includeTopics: false })
    assert.equal(latestNext.status, 200)
    assert.deepEqual([...latest.body.posts, ...latestNext.body.posts].map(post => post.id),
      [pinnedId, ...featured.slice(0, 23).map(post => post.id)])

    const friendPage = await call({ mode: 'friends', limit: 12, includeTopics: false })
    assert.equal(friendPage.status, 200)
    assert.ok(friendPage.body.nextCursor)
    const friendNext = await call({ mode: 'friends', limit: 12, includeTopics: false, cursor: friendPage.body.nextCursor })
    assert.equal(friendNext.status, 200)
    assert.deepEqual([...friendPage.body.posts, ...friendNext.body.posts].map(post => post.id),
      featured.filter(post => post.authorId === ids[1]).slice(0, 24).map(post => post.id))

    const allLatestIds = [...latest.body.posts, ...latestNext.body.posts].map(post => post.id)
    let latestTail = latestNext
    for (let i = 0; i < 60 && latestTail.body.hasMore; i += 1) {
      assert.ok(latestTail.body.nextCursor)
      latestTail = await call({ mode: 'latest', limit: 12, includeTopics: false, cursor: latestTail.body.nextCursor })
      assert.equal(latestTail.status, 200)
      assert.ok(latestTail.body.posts.length > 0)
      allLatestIds.push(...latestTail.body.posts.map(post => post.id))
    }
    assert.equal(latestTail.body.hasMore, false, 'synthetic latest traversal must terminate')
    assert.deepEqual(allLatestIds, [pinnedId, ...featured.map(post => post.id)])

    const seed = new Date().getTime().toString(36) + '.forum-qa-fixed'
    const first = await call({ mode: 'recommend', feedSeed: seed, limit: 12, includeTopics: false })
    assert.equal(first.status, 200)
    assert.equal(first.body.posts.length, 12)
    assert.equal(first.body.posts[0].id, pinnedId)
    assert.ok(first.body.nextCursor)
    const next = await call({ mode: 'recommend', feedSeed: seed, limit: 12, includeTopics: false,
      cursor: first.body.nextCursor, seenPostIds: first.body.posts.map(post => post.id),
      seenAuthorIds: [...new Set(first.body.posts.map(post => post.author.id))] })
    assert.equal(next.status, 200)
    assert.equal(next.body.posts.length, 12)
    const resultIds = [...first.body.posts, ...next.body.posts].map(post => post.id)
    assert.equal(new Set(resultIds).size, 24)
    assert.ok(hiddenIds.every(id => !resultIds.includes(id)))
    assert.equal(first.body.trendingTopics?.length ?? 0, 0)

    const rollingPostIds = new Set<string>()
    const rollingAuthorIds = new Set<string>()
    const usedCursors = new Set<string>()
    let recommendationAnchor: string | null = null
    let exhausted = false
    for (let page = 0; page < 100; page += 1) {
      const result = await call({ mode: 'recommend', feedSeed: seed, limit: 12, includeTopics: false,
        recommendationPaging: 'keyset-v2', cursor: recommendationAnchor,
        seenPostIds: [...rollingPostIds].slice(-500), seenAuthorIds: [...rollingAuthorIds].slice(-500) })
      assert.equal(result.status, 200)
      assert.ok(result.body.posts.length > 0)
      for (const post of result.body.posts) {
        assert.ok(!rollingPostIds.has(post.id), 'no repeats even after the 500-entry transport cap')
        rollingPostIds.add(post.id)
        rollingAuthorIds.add(post.author.id)
      }
      if (!result.body.hasMore) { exhausted = true; break }
      assert.ok(result.body.nextCursor?.startsWith('r2|'))
      assert.ok(!usedCursors.has(result.body.nextCursor!), 'a continuation cannot return its own cursor')
      usedCursors.add(result.body.nextCursor!)
      recommendationAnchor = result.body.nextCursor
    }
    assert.ok(exhausted, 'recommendation traversal terminates')
    assert.equal(rollingPostIds.values().next().value, pinnedId, 'ordinary pins still precede recommendation')
    assert.deepEqual([...rollingPostIds].sort(), [pinnedId, ...featured.map(post => post.id)].sort(),
      'entire 621-post stream across multiple windows, including a one-author window, remains visible without omissions')
    // Exercise the legacy cursor as well as the keyset traversal above. These
    // test fixtures do not change the actual board, visibility or sort rules.
    await prisma.post.update({ where: { id: pinnedId }, data: { isPinned: false } })
    const extraPinIds = featured.slice(0, 13).map(post => post.id)
    const extraPinSet = new Set(extraPinIds)
    const resultPins = (result: typeof first) => result.body.posts.filter(post => extraPinSet.has(post.id)).map(post => post.id)
    const legacyRequest = (offset: number, seenPostIds: string[] = []) => ({
      mode: 'recommend', feedSeed: seed, limit: 12, includeTopics: false,
      cursor: 'r|' + seed + '|0|' + offset,
      seenPostIds,
    })

    const noPins = await call(legacyRequest(0))
    assert.equal(noPins.status, 200)
    assert.equal(noPins.body.nextCursor, 'r|' + seed + '|1|0')

    const activatePins = (pinIds: string[]) => prisma.post.updateMany({
      where: { id: { in: pinIds } },
      data: { isPinned: true },
    })
    await activatePins(extraPinIds.slice(0, 12))
    const full = await call(legacyRequest(0))
    assert.equal(full.status, 200)
    assert.deepEqual(resultPins(full), extraPinIds.slice(0, 12))
    assert.equal(full.body.nextCursor, 'r|' + seed + '|1|12')

    // An activity pin gets the original secondary ordering and is the extra
    // lookahead row. An already seen pin still consumes one offset slot.
    await prisma.post.update({ where: { id: extraPinIds[12] }, data: { activityPinned: true } })
    pinSqlTrace = []
    const seenPage = await call(legacyRequest(0, [extraPinIds[0]]))
    const pinQueries = pinSqlTrace
    pinSqlTrace = null
    assert.equal(seenPage.status, 200)
    assert.deepEqual(resultPins(seenPage), extraPinIds.slice(1, 12))
    assert.equal(seenPage.body.nextCursor, 'r|' + seed + '|0|12')
    assert.equal(pinQueries.filter(sql =>
      /\bOR\s+[^\s]*\x60activityPinned\x60\s*=\s*\?/i.test(sql) && /\bFROM\s+\S*\x60Post\x60(?:\s|$)/i.test(sql),
    ).length, 1, 'one SQL query for the active-pinned window')
    assert.ok(!pinQueries.some(sql => /\bCOUNT\s*\([\s\S]*\bFROM\s+\S*\x60Post\x60(?:\s|$)/i.test(sql)),
      'the route did not issue a separate Post COUNT')
    const lastPin = await call(legacyRequest(12, extraPinIds.slice(0, 12)))
    assert.equal(lastPin.status, 200)
    assert.equal(lastPin.body.posts[0].id, extraPinIds[12])
    assert.equal(lastPin.body.nextCursor, 'r|' + seed + '|1|13')
    const exhaustedPins = await call(legacyRequest(99, extraPinIds))
    assert.equal(exhaustedPins.status, 200)
    assert.deepEqual(resultPins(exhaustedPins), [])
    assert.equal(exhaustedPins.body.nextCursor, 'r|' + seed + '|1|99')

    const summarize = ({ ms, queries, bytes }: typeof first) => ({ ms, queries, bytes })
    console.log(JSON.stringify({ directHandler: true, syntheticRows: featured.length + 4,
      latest: summarize(latest), latestNext: summarize(latestNext), recommend: summarize(first), recommendNext: summarize(next) }))
  } finally {
    try {
      await prisma.post.deleteMany({ where: { boardId } })
      await prisma.topic.deleteMany({ where: { id: { in: topics } } })
      await prisma.board.deleteMany({ where: { id: boardId } })
      await prisma.user.deleteMany({ where: { id: { in: ids } } })
    } finally {
      delete globalPrisma.prisma
      await prisma.$disconnect()
    }
  }
})
