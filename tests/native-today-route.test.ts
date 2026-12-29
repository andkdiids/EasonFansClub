import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import Module from 'node:module'
import test from 'node:test'
import sharp from 'sharp'

// Actual route+middleware+JWT with in-memory persistence and storage boundary;
// the companion opt-in MySQL workflow exercises persisted records and auth.
process.env.JWT_SECRET = randomBytes(48).toString('hex')
process.env.MOBILE_ACCESS_TOKEN_SECRET = randomBytes(48).toString('hex')
const people = ['user-a', 'user-b', 'admin-a', 'super-a'].map(id => ({ id, uid: 42, username: id, nickname: id, role: id === 'super-a' ? 'SUPER_ADMIN' : id === 'admin-a' ? 'ADMIN' : 'USER', status: 'ACTIVE', isDeleted: false }))
const first = { id: 'approved', date: new Date('2004-02-29T00:00:00Z'), month: 2, day: 29, type: 'CUSTOM', title: 'approved fixture', content: 'approved text fixture', moderationStatus: 'NORMAL', imageUrl: null, source: 'ADMIN', reference: null, status: 'APPROVED' }
const rows: Record<string, unknown>[] = [first, { ...first, id: 'pending', status: 'PENDING' }]
const storage = new Map<string, Buffer>()
const events: { recipientId: string; key: string }[] = []
const revoked = new Set<string>()
let cookieId: string | null = null, archiveFailure = false
const db = {
  mobileAuthSession: { findFirst: async ({ where }: { where: { id: string; userId: string; revokedAt: null; expiresAt: { gt: Date } } }) => where.id === `session-${where.userId}` && !revoked.has(where.userId) ? { userId: where.userId } : null },
  todayEvent: {
    findMany: async ({ where }: { where: { month: number; day: number; status: string } }) => { if (archiveFailure) throw Error('fixture database unavailable'); assert.equal(where.status, 'APPROVED'); return rows.filter(row => row.month === where.month && row.day === where.day && row.status === where.status) },
    create: async ({ data }: { data: Record<string, unknown> }) => { const row = { ...data, id: 'created-' + rows.length, moderationStatus: 'NORMAL' }; rows.push(row); return row },
  },
  musicAlbum: { findMany: async ({ where }: { where: { status: string } }) => { assert.equal(where.status, 'PUBLISHED'); return [] } }, musicConcert: { findMany: async ({ where }: { where: { status: string } }) => { assert.equal(where.status, 'PUBLISHED'); return [] } },
  bannedWord: { findMany: async () => [] }, sensitiveWord: { findMany: async () => [] },
  user: { findFirst: async ({ where }: { where: { id: string } }) => { const user = people.find(person => person.id === where.id); return user ? { ...user, nicknameModerationStatus: 'NORMAL', nicknameViolationDisplay: null, avatarUrl: null, Profile: null } : null }, findMany: async () => [{ id: 'admin-a' }, { id: 'super-a' }] },
  adminPermission: { findMany: async ({ where }: { where: { userId: string } }) => where.userId === 'admin-a' ? [{ permissionKey: 'today_manage' }] : [] },
  rateLimitLog: { upsert: async () => ({ count: 1, expiresAt: new Date(Date.now() + 3600_000) }), deleteMany: async () => ({ count: 0 }) },
  $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(db),
}

test('native Today archive checks exact path, date, session, moderation, and ownership; existing Cookie behavior remains', async t => {
  const loader = Module as unknown as { _load: (request: string, parent?: unknown, isMain?: boolean) => unknown }, original = loader._load
  class FixtureStorageError extends Error {}
  loader._load = function(request, parent, isMain) {
    if (request === '@/lib/prisma') return { prisma: db }
    if (request === '@/lib/auth') return { getCurrentUser: async () => people.find(p => p.id === cookieId) ?? null, getCurrentUserById: async (id: string) => people.find(p => p.id === id) ?? null, isAuthServiceUnavailableError: () => false }
    if (request === '@/lib/mobile-beta') return { resolveMobileBetaAccess: async () => null }
    if (request === '@/lib/realtime') return { emitRealtimeMany: () => undefined }
    if (request === '@/lib/notification-write') return { createManyNotifications: async ({ data }: { data: typeof events }) => { events.push(...data); return { count: data.length } } }
    if (request === '@/lib/site-media-storage') return { SiteMediaStorageError: FixtureStorageError, uploadSiteImage: async ({ key, body }: { key: string; body: Buffer }) => { storage.set(key, Buffer.from(body)); return 'https://ecfc-1306412725.cos.ap-guangzhou.myqcloud.com/' + key } }
    return original.call(this, request, parent, isMain)
  }
  t.after(() => { loader._load = original })
  const { createMobileAccessToken } = await import('@/lib/mobile-auth')
  const today = await import('../app/api/today/route'), upload = await import('../app/api/uploads/today-image/route'), { middleware } = await import('../middleware'), { NextRequest } = await import('next/server')
  const token = (id: string) => createMobileAccessToken(id, `session-${id}`)
  const a = await token('user-a'), b = await token('user-b'), superA = await token('super-a')
  const url = 'https://ecfc.fans'
  const headers = (token?: string, type?: string) => new Headers({ ...(token ? { authorization: `Bearer ${token}` } : {}), ...(type ? { 'content-type': type } : {}) })
  const ingress = (path: string, method: string, token?: string) => middleware(new NextRequest(url + path, { method, headers: headers(token) }))
  for (const [method, path] of [['GET', '/api/today?archive=1&date=2000-02-29'], ['POST', '/api/today'], ['POST', '/api/uploads/today-image']]) assert.equal((await ingress(path, method, a)).headers.get('x-middleware-next'), '1', path)
  for (const [method, path] of [['PATCH', '/api/today'], ['GET', '/api/today-extra'], ['POST', '/api/uploads/today-image?scope=admin'], ['GET', '/api/uploads/today-image']]) assert.equal((await ingress(path, method, a)).status, 401, path)
  const get = (token?: string, date = '2000-02-29') => today.GET(new Request(`${url}/api/today?archive=1&date=${date}`, { headers: headers(token) }))
  assert.equal((await get()).status, 401)
  cookieId = 'user-b'; assert.equal((await get('wrong')).status, 401); cookieId = null
  const legacy = await today.GET(new Request(`${url}/api/today`)); assert.equal(legacy.status, 200); assert.equal((await legacy.json()).canSubmit, false)
  cookieId = 'user-b'; assert.equal((await today.GET(new Request(`${url}/api/today`)).then(response => response.json())).canSubmit, true); cookieId = null
  assert.equal((await get(a, '2001-02-29')).status, 400)
  const r = await get(a); assert.equal(r.status, 200); assert.match(r.headers.get('Vary') || '', /Authorization/); assert.deepEqual((await r.json()).events.map((row: Record<string, unknown>) => row.id), ['approved'])
  archiveFailure = true; await assert.rejects(() => get(a)); archiveFailure = false
  const png = await sharp({ create: { width: 12, height: 12, channels: 4, background: { r: 0, g: 40, b: 15, alpha: 1 } } }).png().toBuffer()
  const imageRequest = (token?: string) => { const form = new FormData(); form.set('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'fixture.png'); return new Request(`${url}/api/uploads/today-image`, { method: 'POST', headers: headers(token), body: form }) }
  assert.equal((await upload.POST(imageRequest())).status, 401)
  const uploaded = await upload.POST(imageRequest(a)); assert.equal(uploaded.status, 200, await uploaded.clone().text()); const { url: imageUrl } = await uploaded.json()
  assert.ok(imageUrl.includes('/today/user-a/')); assert.ok([...storage.keys()].every(key => key.startsWith('today/user-a/'))); assert.ok([...storage.values()].some(bytes => bytes.equals(png)))
  const draft = { date: '2000-02-29', type: 'CUSTOM', title: 'valid synthetic title', content: 'valid synthetic text', reference: 'synthetic source', imageUrl }
  const post = (token: string, body: unknown) => today.POST(new Request(`${url}/api/today`, { method: 'POST', headers: headers(token, 'application/json'), body: JSON.stringify(body) }))
  assert.equal((await post(b, draft)).status, 400)
  assert.equal((await post(a, { ...draft, date: '2001-02-29' })).status, 400)
  assert.equal(rows.length, 2)
  const submitted = await post(a, draft); assert.equal(submitted.status, 201); const result = await submitted.json(); assert.equal(result.event.status, 'PENDING'); assert.equal(rows.at(-1)?.submittedById, 'user-a'); assert.deepEqual(events.map(item => item.recipientId), ['admin-a', 'super-a'])
  assert.deepEqual((await (await get(b)).json()).events.map((row: Record<string, unknown>) => row.id), ['approved'])
  const published = await post(superA, { ...draft, imageUrl: null }); assert.equal(published.status, 201); assert.equal((await published.json()).event.status, 'APPROVED'); assert.equal(rows.at(-1)?.reviewedById, 'super-a')
  assert.equal((await (await get(b)).json()).events.length, 2)
  revoked.add('user-a'); assert.equal((await get(a)).status, 401); assert.equal((await post(a,draft)).status, 401); assert.equal((await upload.POST(imageRequest(a))).status, 401)
})
