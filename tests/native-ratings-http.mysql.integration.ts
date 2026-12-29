import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'

test('native ratings HTTP uses real Bearer identity, rating transactions and personal rank ownership', { timeout: 180_000 }, async t => {
  assert.equal(process.env.NATIVE_RATINGS_HTTP_QA, '1')
  const url = new URL(process.env.DATABASE_URL || '')
  assert.deepEqual([url.protocol, url.hostname, url.port, url.pathname, url.search], ['mysql:', '127.0.0.1', '33437', '/ecfc_native_ratings_qa', ''])
  assert.equal((globalThis as { prisma?: unknown }).prisma, undefined)
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(48).toString('hex')
  process.env.JWT_SECRET = randomBytes(48).toString('hex')
  const { prisma: db } = await import('@/lib/prisma')
  t.after(() => db.$disconnect())
  assert.equal(await db.user.count(), 0)
  assert.equal(await db.rating.count(), 0)
  const { createMobileAccessToken } = await import('@/lib/mobile-auth')
  const { setBetaAccessRequired } = await import('@/lib/mobile-beta')
  await setBetaAccessRequired(false)
  const { middleware } = await import('../middleware')
  const { NextRequest } = await import('next/server')
  const song = await import('../app/api/ratings/songs/[songId]/route')
  const album = await import('../app/api/ratings/albums/[albumId]/route')
  const songs = await import('../app/api/ratings/songs/route')
  const albums = await import('../app/api/ratings/albums/route')
  const mine = await import('../app/api/ratings/me/route')
  const review = await import('../app/api/ratings/reviews/route')
  const like = await import('../app/api/ratings/reviews/[reviewId]/like/route')
  const removeReview = await import('../app/api/ratings/reviews/[reviewId]/route')
  const rank = await import('../app/api/ratings/personal-ranking/route')
  const options = await import('../app/api/ratings/personal-ranking/options/route')
  const items = await import('../app/api/ratings/personal-ranking/items/route')
  const item = await import('../app/api/ratings/personal-ranking/items/[itemId]/route')
  const order = await import('../app/api/ratings/personal-ranking/order/route')
  const comments = await import('../app/api/ratings/public-comments/route')

  const seed = async () => {
    const name = 'synthetic-rating-' + randomUUID()
    const user = await db.user.create({ data: { username: name, usernameNormalized: name, nickname: name, passwordHash: 'fixture-only', status: 'ACTIVE', role: 'USER', points: 1000, Profile: { create: { displayName: name } } } })
    const session = await db.mobileAuthSession.create({ data: { userId: user.id, refreshTokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 900_000) } })
    return { id: user.id, sessionId: session.id, uid: user.uid, token: await createMobileAccessToken(user.id, session.id) }
  }
  const [a, b] = await Promise.all([seed(), seed()])
  const ca = await db.musicAlbum.create({ data: { name: '合成测试专辑甲', releaseYear: 2000, status: 'PUBLISHED', language: '粤语', artist: 'fixture' } })
  const ma = await db.musicAlbum.create({ data: { name: '合成测试专辑乙', releaseYear: 2001, status: 'PUBLISHED', language: '国语', artist: 'fixture' } })
  const hidden = await db.musicAlbum.create({ data: { name: '未发表测试专辑', releaseYear: 2002, status: 'DRAFT', language: '粤语', artist: 'fixture' } })
  const [s1, s2, hs] = await Promise.all([
    db.musicSong.create({ data: { albumId: ca.id, title: '合成歌曲甲', releaseYear: 2000, trackNumber: 1, language: '粤语', artist: 'fixture' } }),
    db.musicSong.create({ data: { albumId: ma.id, title: '合成歌曲乙', releaseYear: 2001, trackNumber: 1, language: '国语', artist: 'fixture' } }),
    db.musicSong.create({ data: { albumId: hidden.id, title: '未发表测试歌曲', releaseYear: 2002, trackNumber: 1, artist: 'fixture' } }),
  ])
  let local = ''
  const server = createServer(async (req, res) => {
    try {
      const headers = new Headers()
      for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value)
      const url = local + req.url, path = new URL(url).pathname, method = req.method || 'GET'
      const send = async (response: Response) => { res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())) }
      const ingress = await middleware(new NextRequest(url, { method, headers }))
      if (ingress.headers.get('x-middleware-next') !== '1') { await send(ingress); return }
      const request = new Request(url, { method, headers, ...(['POST', 'PATCH', 'DELETE'].includes(method) ? { body: Readable.toWeb(req) as ReadableStream, duplex: 'half' } : {}) } as RequestInit)
      const parts = path.split('/')
      if (method === 'GET' && path === '/api/ratings/songs') await send(await songs.GET(request))
      else if (method === 'GET' && path === '/api/ratings/albums') await send(await albums.GET(request))
      else if (/^\/api\/ratings\/songs\/[^/]+$/.test(path)) {
        const ctx = { params: Promise.resolve({ songId: parts[4]! }) }
        await send(method === 'GET' ? await song.GET(request, ctx) : method === 'POST' ? await song.POST(request, ctx) : new Response(null, { status: 405 }))
      } else if (/^\/api\/ratings\/albums\/[^/]+$/.test(path)) {
        const ctx = { params: Promise.resolve({ albumId: parts[4]! }) }
        await send(method === 'GET' ? await album.GET(request, ctx) : method === 'POST' ? await album.POST(request, ctx) : new Response(null, { status: 405 }))
      } else if (method === 'GET' && path === '/api/ratings/me') await send(await mine.GET(request))
      else if (method === 'POST' && path === '/api/ratings/reviews') await send(await review.POST(request))
      else if (method === 'POST' && /^\/api\/ratings\/reviews\/[^/]+\/like$/.test(path)) await send(await like.POST(request, { params: Promise.resolve({ reviewId: parts[4]! }) }))
      else if (method === 'DELETE' && /^\/api\/ratings\/reviews\/[^/]+$/.test(path)) await send(await removeReview.DELETE(request, { params: Promise.resolve({ reviewId: parts[4]! }) }))
      else if (method === 'GET' && path === '/api/ratings/personal-ranking') await send(await rank.GET(request))
      else if (method === 'GET' && path === '/api/ratings/personal-ranking/options') await send(await options.GET(request))
      else if (method === 'POST' && path === '/api/ratings/personal-ranking/items') await send(await items.POST(request))
      else if (method === 'PATCH' && path === '/api/ratings/personal-ranking/order') await send(await order.PATCH(request))
      else if (/^\/api\/ratings\/personal-ranking\/items\/[^/]+$/.test(path)) {
        const ctx = { params: Promise.resolve({ itemId: parts[5]! }) }
        await send(method === 'PATCH' ? await item.PATCH(request, ctx) : method === 'DELETE' ? await item.DELETE(request, ctx) : new Response(null, { status: 405 }))
      } else if (method === 'GET' && path === '/api/ratings/public-comments') await send(await comments.GET(request))
      else await send(new Response(null, { status: 404 }))
    } catch (error) { console.error('isolated native ratings fixture', error); res.destroy() }
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address(); assert.ok(address && typeof address === 'object')
  local = 'http://127.0.0.1:' + address.port
  const call = (path: string, token?: string, method = 'GET', body?: unknown, extra: Record<string, string> = {}) => fetch(local + path, {
    method, headers: { 'X-ECFC-Client': 'android', ...(token ? { authorization: 'Bearer ' + token } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extra },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000),
  })
  const get = async (path: string, token: string, isPrivate = false) => {
    const r = await call(path, token)
    assert.equal(r.status, 200, await r.clone().text())
    if (isPrivate) {
      assert.match(r.headers.get('cache-control') || '', /private.*no-store/)
      assert.match(r.headers.get('vary') || '', /Cookie/i)
      assert.match(r.headers.get('vary') || '', /Authorization/i)
    }
    return r.json()
  }
  const mutation = async (path: string, token: string, status: number, method: string, body?: unknown) => {
    const r = await call(path, token, method, body)
    assert.equal(r.status, status, await r.clone().text())
    return r.json()
  }
  const root = '/api/ratings', first = root + '/songs/' + s1.id, second = root + '/songs/' + s2.id, albumPath = root + '/albums/' + ca.id
  for (const path of [root + '/songs', first, root + '/albums', albumPath, root + '/me', root + '/personal-ranking', root + '/personal-ranking/options', root + '/public-comments?type=song&targetId=' + s1.id]) {
    assert.equal((await call(path)).status, 401, 'anonymous: ' + path)
  }
  for (const path of [first, albumPath, root + '/me', root + '/personal-ranking']) assert.equal((await call(path, 'invalid-token')).status, 401)
  assert.equal((await call(first, undefined, 'POST', { score: 8 })).status, 401)
  assert.equal((await call(first, a.token, 'POST', { score: 8 }, { origin: 'https://outside.invalid', 'sec-fetch-site': 'cross-site' })).status, 403)
  assert.equal((await call(root + '/songs/' + hs.id, a.token)).status, 404)

  const cantonese = await get(root + '/songs?language=CANTONESE&q=' + encodeURIComponent('合成'), a.token)
  assert.deepEqual(cantonese.items.map((x: { id: string }) => x.id), [s1.id])
  const mandarin = await get(root + '/songs?language=MANDARIN', a.token)
  assert.deepEqual(mandarin.items.map((x: { id: string }) => x.id), [s2.id])
  assert.equal((await get(root + '/albums', a.token)).total, 2)
  assert.equal((await get(first, a.token, true)).myRating, null)
  await mutation(first, a.token, 400, 'POST', { score: 0 })
  await mutation(first, a.token, 400, 'POST', { score: 7.5 })
  await mutation(first, a.token, 400, 'POST', { score: 9, content: '甲'.repeat(301) })
  const created = await mutation(first, a.token, 201, 'POST', { score: 9, content: '合成评分评价甲' })
  assert.equal(created.rating.score, 9); assert.ok(created.review.id)
  await mutation(first, a.token, 409, 'POST', { score: 10 })
  const aView = await get(first, a.token, true)
  const bView = await get(first, b.token, true)
  assert.equal(aView.myRating.score, 9); assert.equal(aView.myReview.id, created.review.id)
  assert.equal(bView.myRating, null); assert.equal(bView.myReview, null)
  assert.equal(aView.reviews[0].isOwn, true); assert.equal(bView.reviews[0].isOwn, false)
  assert.equal(bView.reviews[0].user.uid, a.uid)
  assert.equal((await get(root + '/me', a.token, true)).total, 1)
  assert.equal((await get(root + '/me', b.token, true)).total, 0)
  await mutation(root + '/reviews', b.token, 400, 'POST', { target: 'song', targetId: s1.id, content: '没有评分' })
  await mutation(root + '/reviews/' + created.review.id, b.token, 403, 'DELETE')
  const liked = await mutation(root + '/reviews/' + created.review.id + '/like', b.token, 200, 'POST')
  assert.equal(liked.liked, true)
  assert.equal((await get(first, b.token, true)).reviews[0].liked, true)
  assert.equal((await get(first, a.token, true)).reviews[0].liked, false)
  const unlike = await mutation(root + '/reviews/' + created.review.id + '/like', b.token, 200, 'POST')
  assert.equal(unlike.liked, false)
  await mutation(first, b.token, 201, 'POST', { score: 7 })
  const aggregate = await get(first, a.token, true)
  assert.deepEqual([aggregate.stats.ratingCount, aggregate.stats.averageScore, aggregate.stats.reviewCount], [2, 8, 1])
  await mutation(root + '/reviews/' + created.review.id, a.token, 200, 'DELETE')
  const after = await get(first, a.token, true)
  assert.equal(after.myRating.score, 9); assert.equal(after.myReview, null)
  assert.deepEqual([after.stats.ratingCount, after.stats.averageScore, after.stats.reviewCount], [2, 8, 0])
  await mutation(root + '/reviews', a.token, 201, 'POST', { target: 'song', targetId: s1.id, content: '重发表合成评价' })
  assert.equal((await get(root + '/public-comments?type=song&sort=latest&targetId=' + s1.id, b.token)).total, 1)
  await mutation(albumPath, a.token, 201, 'POST', { score: 6 })
  assert.equal((await get(albumPath, a.token, true)).myRating.score, 6)
  assert.equal((await get(albumPath, b.token, true)).myRating, null)
  assert.equal((await get(root + '/me?target=album', a.token, true)).total, 1)
  assert.equal((await get(root + '/me?target=song', a.token, true)).total, 1)

  const ranking = root + '/personal-ranking', rankItems = ranking + '/items'
  let aRank = await get(ranking + '?type=SONG', a.token, true)
  assert.equal(aRank.items.length, 0); assert.equal(aRank.limit, 27)
  assert.equal((await get(ranking + '?type=ALBUM', a.token, true)).limit, 10)
  const opts = await get(ranking + '/options?type=SONG', a.token, true)
  assert.deepEqual(opts.items.map((x: { id: string }) => x.id).sort(), [s1.id, s2.id].sort())
  aRank = await mutation(rankItems, a.token, 201, 'POST', { type: 'SONG', targetId: s1.id })
  const firstRankId = aRank.items[0].id
  await mutation(rankItems, a.token, 409, 'POST', { type: 'SONG', targetId: s1.id })
  await mutation(rankItems, a.token, 404, 'POST', { type: 'SONG', targetId: hs.id })
  assert.equal((await get(ranking + '?type=SONG', b.token, true)).items.length, 0)
  const optsA = await get(ranking + '/options?type=SONG', a.token, true)
  const optsB = await get(ranking + '/options?type=SONG', b.token, true)
  assert.equal(optsA.items.find((x: { id: string }) => x.id === s1.id).added, true)
  assert.equal(optsB.items.find((x: { id: string }) => x.id === s1.id).added, false)
  await mutation(rankItems + '/' + firstRankId, b.token, 403, 'PATCH', { note: '不可越权' })
  await mutation(rankItems + '/' + firstRankId, b.token, 403, 'DELETE')
  aRank = await mutation(rankItems + '/' + firstRankId, a.token, 200, 'PATCH', { note: '仅本人可见' })
  assert.equal(aRank.items[0].note, '仅本人可见')
  aRank = await mutation(rankItems, a.token, 201, 'POST', { type: 'SONG', targetId: s2.id })
  const itemIds = aRank.items.map((x: { id: string }) => ({ id: x.id }))
  const oldRevision = aRank.revision
  aRank = await mutation(ranking + '/order', a.token, 200, 'PATCH', { type: 'SONG', revision: oldRevision, items: itemIds.reverse() })
  assert.deepEqual(aRank.items.map((x: { targetId: string }) => x.targetId), [s2.id, s1.id])
  await mutation(ranking + '/order', a.token, 409, 'PATCH', { type: 'SONG', revision: oldRevision, items: itemIds })
  await mutation(ranking + '/order', a.token, 400, 'PATCH', { type: 'SONG', revision: aRank.revision, items: [{ id: 'foreign' }] })
  aRank = await mutation(rankItems + '/' + firstRankId, a.token, 200, 'DELETE')
  assert.deepEqual(aRank.items.map((x: { targetId: string }) => x.targetId), [s2.id])
  const albumRank = await mutation(rankItems, a.token, 201, 'POST', { type: 'ALBUM', targetId: ca.id })
  assert.equal(albumRank.items[0].targetId, ca.id)
  assert.equal((await get(ranking + '?type=SONG', b.token, true)).items.length, 0)
  assert.equal(await db.rating.count(), 3)
  const { getGrowthTask } = await import('@/lib/growth-tasks/registry')
  const ratingTask = getGrowthTask('FIRST_EASMUSIC_RATING')
  assert.ok(ratingTask)
  const completionCount = await db.growthTaskCompletion.count({ where: { taskCode: 'FIRST_EASMUSIC_RATING' } })
  assert.equal(completionCount, new Date() >= ratingTask.eligibleFrom ? 2 : 0)
  const granted = await db.pointLog.findMany({ where: { userId: a.id, growthTaskCode: { in: ['SONG_REVIEW_CREATED', 'SONG_REVIEW_LIKED'] } }, select: { growthTaskCode: true, points: true, before: true, after: true, sourceEventId: true } })
  assert.equal(new Set(granted.map(g => g.sourceEventId)).size, granted.length)
  for (const g of granted) assert.equal(g.before + g.points, g.after)
  assert.equal(granted.filter(g => g.growthTaskCode === 'SONG_REVIEW_LIKED').length <= 1, true)
  await db.mobileAuthSession.update({ where: { id: b.sessionId }, data: { revokedAt: new Date() } })
  assert.equal((await call(first, b.token)).status, 401)
  assert.equal((await call(ranking + '?type=SONG', b.token)).status, 401)
  assert.equal((await get(first, a.token, true)).myRating.score, 9)
})
