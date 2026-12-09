import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import Module from 'node:module'
import test from 'node:test'

const database = process.env.ENTERTAINMENT_THEME_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_ent_theme_qa')) {
  throw new Error('Entertainment theme QA requires its isolated loopback schema')
}

test('additive theme migration preserves existing preferences and authenticates per-account storage in MySQL', { skip: !isolated }, async () => {
  process.env.DATABASE_URL = database!
  process.env.AUTH_SECRET = process.env.JWT_SECRET = randomUUID() + randomUUID()
  let sessionCookie: string | null = null
  type Loader = (request: string, parent?: unknown, isMain?: boolean) => unknown
  const loader = Module as unknown as { _load: Loader }
  const load = loader._load
  loader._load = function (request, parent, isMain) {
    const actual = load.call(this, request, parent, isMain)
    if (request !== 'next/headers') return actual
    return { ...(actual as object), cookies: async () => ({ getAll: () => sessionCookie ? [{ value: sessionCookie }] : [] }) }
  }
  let api: typeof import('../app/api/profile/entertainment-theme/route')
  let auth: typeof import('../lib/auth')
  try {
    api = await import('../app/api/profile/entertainment-theme/route')
    auth = await import('../lib/auth')
  } finally {
    loader._load = load
  }
  const { prisma } = await import('../lib/prisma')
  const { getCurrentUserById, createSessionToken } = auth
  const suffix = randomUUID().slice(0, 8)
  const a = 'theme-a-' + suffix
  const b = 'theme-b-' + suffix
  const oldRowId = 'theme-old-' + suffix
  const origin = 'https://ecfc.fans'
  const request = (body: unknown, from = origin) => new Request(origin + '/api/profile/entertainment-theme', {
    method: 'PATCH', headers: { origin: from, 'content-type': 'application/json' }, body: JSON.stringify(body),
  })
  async function login(id: string) {
    const user = await getCurrentUserById(id)
    assert.ok(user)
    return createSessionToken(user)
  }
  async function get(expected: string | null) {
    const response = await api.GET()
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control') ?? '', /private.*no-store/)
    assert.equal((await response.json()).theme, expected)
  }
  async function save(value: unknown, expected: string | null) {
    const response = await api.PATCH(request({ theme: value, userId: b }))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).theme, expected)
  }
  try {
    for (const id of [a, b]) await prisma.user.create({ data: {
      id, username: id, usernameNormalized: id, passwordHash: 'isolated-test-only', nickname: id, Profile: { create: { displayName: id } },
    } })
    await prisma.$executeRaw`INSERT INTO UserDisplayPreference (id, userId, dailyPrescriptionTheme, createdAt, updatedAt) VALUES (${oldRowId}, ${a}, 'CLINIC_MINIMAL', NOW(), NOW())`
    const migration = readFileSync('prisma/migrations/20261209060000_add_entertainment_theme/migration.sql', 'utf8')
      .split(/\r?\n/).filter(line => !line.startsWith('--')).join('\n').trim()
    assert.match(migration, /^ALTER TABLE `UserDisplayPreference` ADD COLUMN `entertainmentTheme` VARCHAR\(24\) NULL;$/)
    await prisma.$executeRawUnsafe(migration) // the exact reviewed additive SQL, isolated schema only
    assert.equal((await api.GET()).status, 401)
    assert.equal((await api.PATCH(request({ theme: '#000000' }))).status, 401)
    sessionCookie = await login(a)
    await get(null)
    assert.equal((await api.PATCH(request({ theme: 'url(https://bad.invalid)' }))).status, 400)
    assert.equal((await api.PATCH(request({ theme: '#000000' }, 'https://outside.invalid'))).status, 403)
    await get(null)
    await save('#AB12EF', '#ab12ef')
    const independentSession = await login(b)
    sessionCookie = independentSession
    await get(null)
    await save('#ffffff', '#ffffff')
    sessionCookie = null
    assert.equal((await api.GET()).status, 401)
    sessionCookie = await login(a)
    await get('#ab12ef')
    assert.equal((await api.PATCH(request({ theme: 'forest', viewerId: b }))).status, 409)
    await get('#ab12ef')
    assert.equal((await api.PATCH(request({ theme: 'forest', viewerId: a }))).status, 200)
    sessionCookie = await login(a)
    await get('forest')
    const row = await prisma.userDisplayPreference.findUniqueOrThrow({ where: { userId: a } })
    assert.equal(row.id, oldRowId)
    assert.equal(row.dailyPrescriptionTheme, 'CLINIC_MINIMAL')
    await save('classic', null)
    await get(null)
    sessionCookie = independentSession
    await get('#ffffff')
    assert.equal((await prisma.userDisplayPreference.findUniqueOrThrow({ where: { userId: a } })).dailyPrescriptionTheme, 'CLINIC_MINIMAL')
  } finally {
    await prisma.$disconnect()
  }
})
