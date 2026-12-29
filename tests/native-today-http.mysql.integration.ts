import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import Module from 'node:module'
import test from 'node:test'
import sharp from 'sharp'

test('native Today archive and contribution use the actual authenticated HTTP, middleware, persisted moderation and owner-validated image routes', { timeout: 180_000 }, async t => {
  // This test is opt-in and refuses every database except a dedicated local CI schema.
  assert.equal(process.env.NATIVE_TODAY_HTTP_QA, '1')
  const database = new URL(process.env.DATABASE_URL || '')
  assert.deepEqual([database.protocol, database.hostname, database.port, database.pathname, database.search], ['mysql:', '127.0.0.1', '33437', '/ecfc_today_http_qa', ''])
  assert.equal((globalThis as { prisma?: unknown }).prisma, undefined)
  process.env.JWT_SECRET = randomBytes(48).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(48).toString('hex')
  process.env.MOBILE_PUSH_ENABLED = '0'
  const objects = new Map<string, { body: Buffer; contentType: string }>()
  const COS_HOST = 'https://ecfc-1306412725.cos.ap-guangzhou.myqcloud.com/'
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }
  const previous = loader._load
  class FixtureStorageError extends Error {}
  loader._load = function(request, parent, isMain) {
    if (request === '@/lib/site-media-storage') return { SiteMediaStorageError: FixtureStorageError, uploadSiteImage: async ({ key, body, contentType }: { key: string; body: Buffer; contentType: string }) => {
      assert.ok(Buffer.isBuffer(body) && body.length > 0); assert.equal(objects.has(key), false); objects.set(key, { body: Buffer.from(body), contentType }); return COS_HOST + key
    } }
    return previous.call(this, request, parent, isMain)
  }
  t.after(() => { loader._load = previous })
  const { prisma: db } = await import('@/lib/prisma'); t.after(() => db.$disconnect())
  assert.equal(await db.user.count(), 0)
  assert.equal(await db.todayEvent.count(), 0)
  const { createMobileAccessToken } = await import('@/lib/mobile-auth')
  const { setBetaAccessRequired } = await import('@/lib/mobile-beta'); await setBetaAccessRequired(false)
  const { middleware } = await import('../middleware')
  const { NextRequest } = await import('next/server')
  const today = await import('../app/api/today/route')
  const upload = await import('../app/api/uploads/today-image/route')
  const seed = async (role: 'USER' | 'ADMIN' | 'SUPER_ADMIN') => {
    const name = 'today-qa-' + randomUUID()
    const user = await db.user.create({ data: { username: name, usernameNormalized: name, nickname: name, passwordHash: 'fixture-only', status: 'ACTIVE', role, points: 100, Profile: { create: { displayName: name } } } })
    const session = await db.mobileAuthSession.create({ data: { userId: user.id, refreshTokenHash: randomBytes(32).toString('hex'), expiresAt: new Date(Date.now() + 900_000) } })
    return { ...user, sessionId: session.id, token: await createMobileAccessToken(user.id, session.id) }
  }
  const a = await seed('USER'), b = await seed('USER'), reviewer = await seed('ADMIN'), superAdmin = await seed('SUPER_ADMIN')
  await db.adminPermission.create({ data: { userId: reviewer.id, permissionKey: 'today_manage', enabled: true } })
  const album = await db.musicAlbum.create({ data: { name: 'Synthetic archive album', releaseYear: 2000, releaseDate: new Date('2000-02-29T00:00:00Z'), status: 'PUBLISHED' } })
  await db.musicAlbum.create({ data: { name: 'Hidden unpublished fixture album', releaseYear: 2004, releaseDate: new Date('2004-02-29T00:00:00Z'), status: 'DRAFT' } })
  const tour = await db.musicTour.create({ data: { name: 'Synthetic tour', status: 'PUBLISHED' } })
  const concert = await db.musicConcert.create({ data: { tourId: tour.id, city: 'Hong Kong', concertDate: new Date('2012-02-29T00:00:00Z'), status: 'PUBLISHED' } })
  const approved = await db.todayEvent.create({ data: { date: new Date('2004-02-29T00:00:00Z'), month: 2, day: 29, title: 'approved fixture', type: 'CUSTOM', content: 'approved synthetic content', status: 'APPROVED', source: 'ADMIN', submittedById: superAdmin.id } })
  const hidden = await db.todayEvent.create({ data: { date: new Date('2008-02-29T00:00:00Z'), month: 2, day: 29, title: 'pending fixture', type: 'CUSTOM', content: 'pending synthetic content', status: 'PENDING', source: 'ADMIN', submittedById: b.id } })
  await db.todayEvent.create({ data: { date: new Date('2008-02-29T00:00:00Z'), month: 2, day: 29, title: 'rejected fixture', type: 'CUSTOM', content: 'rejected synthetic content', status: 'REJECTED', source: 'ADMIN', submittedById: b.id } })
  let local = ''
  const server = createServer(async (req, res) => { try {
    const headers = new Headers(); for (const [key, value] of Object.entries(req.headers)) if (typeof value === 'string') headers.set(key, value)
    const url = local + req.url, path = new URL(url).pathname, method = req.method || 'GET'
    const send = async (response: Response) => { res.writeHead(response.status, Object.fromEntries(response.headers)); res.end(Buffer.from(await response.arrayBuffer())) }
    const ingress = await middleware(new NextRequest(url, { method, headers }))
    if (ingress.headers.get('x-middleware-next') !== '1') { await send(ingress); return }
    const request = new Request(url, { method, headers, ...(method === 'POST' ? { body: Readable.toWeb(req) as ReadableStream, duplex: 'half' } : {}) } as RequestInit)
    if (path === '/api/today' && method === 'GET') await send(await today.GET(request))
    else if (path === '/api/today' && method === 'POST') await send(await today.POST(request))
    else if (path === '/api/uploads/today-image' && method === 'POST') await send(await upload.POST(request))
    else await send(new Response(null, { status: 404 }))
  } catch(error){ console.error('isolated today route failure', error); res.destroy() } })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => { server.closeAllConnections(); server.close() })
  const address = server.address(); assert.ok(address && typeof address !== 'string'); local = `http://127.0.0.1:${address.port}`
  const archive = (token?: string, date = '2000-02-29') => fetch(`${local}/api/today?archive=1&date=${date}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
  const post = (token: string, body: Record<string, unknown>) => fetch(`${local}/api/today`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const png = await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 7, g: 103, b: 41, alpha: 1 } } }).png().toBuffer()
  const image = (token?: string, scope = '') => { const form = new FormData(); form.set('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'archive-fixture.png'); return fetch(`${local}/api/uploads/today-image${scope}`, { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {}, body: form }) }
  assert.equal((await archive()).status, 401)
  assert.equal((await archive('invalid')).status, 401)
  assert.equal((await archive(a.token, '2026-02-29')).status, 400)
  const r = await archive(a.token); assert.equal(r.status, 200, await r.clone().text()); assert.match(r.headers.get('cache-control') || '', /private.*no-store/); assert.match(r.headers.get('vary') || '', /Authorization/i)
  const initial = await r.json() as { canSubmit: boolean; date: { month: number; day: number }; events: Array<{ id: string; year: number; href: string; status: string; previewImageUrl?: string | null; originalImageUrl?: string | null }> }
  assert.equal(initial.canSubmit, true); assert.deepEqual(initial.date, { month: 2, day: 29 })
  assert.deepEqual(initial.events.map(item => item.id), [`auto-concert-${concert.id}`, approved.id, `auto-album-${album.id}`]); assert.ok(initial.events.every(item => item.status === 'APPROVED')); assert.ok(!initial.events.some(item => item.id === hidden.id))
  assert.equal((await image()).status, 401)
  assert.equal((await image(a.token, '?scope=admin')).status, 401)
  assert.equal(objects.size, 0)
  const uploaded = await image(a.token); assert.equal(uploaded.status, 200, await uploaded.clone().text())
  const { url } = await uploaded.json() as { url: string }
  assert.ok(url.includes(`/today/${a.id}/`)); assert.ok(objects.size >= 4); assert.ok([...objects.keys()].every(key => key.startsWith(`today/${a.id}/`)))
  assert.ok([...objects.values()].some(value => value.body.equals(png)), 'original PNG bytes must survive storage variant creation')
  const draft = { date: '2000-02-29', type: 'CUSTOM', title: 'new archive fixture', content: 'synthetic original archive text', reference: 'synthetic source', imageUrl: url }
  assert.equal((await post(b.token, draft)).status, 400)
  assert.equal((await post(a.token, { ...draft, date: '2026-02-29' })).status, 400)
  assert.equal(await db.todayEvent.count(), 3)
  const pending = await post(a.token, draft); assert.equal(pending.status, 201, await pending.clone().text())
  const pendingReceipt = await pending.json() as { event: { id: string; status: string } }; assert.equal(pendingReceipt.event.status, 'PENDING')
  const row = await db.todayEvent.findUniqueOrThrow({ where: { id: pendingReceipt.event.id } }); assert.equal(row.submittedById, a.id); assert.equal(row.reviewedById, null); assert.equal(row.month, 2); assert.equal(row.day, 29)
  const notifications = await db.notification.findMany({ where: { key: `today-review:${row.id}` }, select: { recipientId: true } }); assert.deepEqual(notifications.map(n => n.recipientId).sort(), [reviewer.id, superAdmin.id].sort())
  const readAsB = await archive(b.token); assert.equal(readAsB.status, 200); assert.ok(!(await readAsB.json() as typeof initial).events.some(item => item.id === row.id))
  const direct = await post(superAdmin.token, { ...draft, imageUrl: undefined, title: 'approved directly fixture' }); assert.equal(direct.status, 201, await direct.clone().text()); const directReceipt = await direct.json() as { event: { id: string; status: string } }; assert.equal(directReceipt.event.status, 'APPROVED')
  const visible = await archive(b.token); assert.equal(visible.status, 200); assert.ok((await visible.json() as typeof initial).events.some(item => item.id === directReceipt.event.id))
  await db.mobileAuthSession.update({ where: { id: a.sessionId }, data: { revokedAt: new Date() } })
  assert.equal((await archive(a.token)).status, 401)
  assert.equal((await post(a.token, draft)).status, 401)
  assert.equal((await image(a.token)).status, 401)
  assert.equal((await db.user.findMany({ select: { points: true } })).every(user => user.points === 100), true)
})
