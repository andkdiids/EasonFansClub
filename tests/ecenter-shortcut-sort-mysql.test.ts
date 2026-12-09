import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { EcenterFeatureItem } from '../lib/ecenter-features'

const database = process.env.ECENTER_SORT_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_shortcut_sort_qa')) {
  throw new Error('Ecenter preference integration test requires its isolated loopback MySQL schema')
}

test('Ecenter shortcut order persists through production PATCH/GET and a new authenticated session', { skip: !isolated }, async () => {
  process.env.DATABASE_URL = database!
  process.env.MOBILE_ACCESS_TOKEN_SECRET = randomUUID() + randomUUID()
  const { prisma } = await import('../lib/prisma')
  const { issueMobileSession, getMobileUserById, revokeMobileSession } = await import('../lib/mobile-auth')
  const api = await import('../app/api/users/me/e-center-preferences/route')
  const { getEcenterFeaturesForUser } = await import('../lib/ecenter-features')
  const suffix = randomUUID().slice(0, 8)
  const a = 'ecsort-a-' + suffix
  const b = 'ecsort-b-' + suffix

  async function login(userId: string) {
    const user = await getMobileUserById(userId)
    assert.ok(user)
    return issueMobileSession(user)
  }
  function request(method: 'GET' | 'PATCH', token: string, payload?: object) {
    return new Request('https://ecfc.fans/api/users/me/e-center-preferences', {
      method,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: method === 'PATCH' ? JSON.stringify(payload) : undefined,
    })
  }
  async function get(token: string): Promise<EcenterFeatureItem[]> {
    const response = await api.GET(request('GET', token))
    assert.equal(response.status, 200)
    assert.match(response.headers.get('cache-control') ?? '', /no-store/)
    return (await response.json()).features
  }
  async function patch(token: string, payload: object): Promise<EcenterFeatureItem[]> {
    const response = await api.PATCH(request('PATCH', token, payload))
    assert.equal(response.status, 200)
    return (await response.json()).features
  }
  const keys = (features: readonly EcenterFeatureItem[]) => features.map(f => f.featureKey)
  const prefs = (features: readonly EcenterFeatureItem[], hideMarket = false) => features
    .map((f, sortOrder) => ({ itemKey: f.featureKey, sortOrder, hidden: hideMarket && f.featureKey === 'STICKERS', editable: f.editable }))
    .filter(f => f.editable)
    .map(({ itemKey, sortOrder, hidden }) => ({ itemKey, sortOrder, hidden }))

  try {
    for (const id of [a, b]) await prisma.user.create({ data: { id, username: id, usernameNormalized: id, passwordHash: 'isolated-test-only', nickname: id, Profile: { create: { displayName: id } } } })
    const session = await login(a)
    const other = await login(b)
    const defaults = await get(session.accessToken)
    assert.ok(keys(defaults).includes('STUDIO'))
    const market = defaults.find(f => f.featureKey === 'STICKERS')
    assert.ok(market)
    assert.equal(keys(defaults).indexOf('STICKERS') + 1, keys(defaults).indexOf('STUDIO'))
    const marketAtEnd = [...defaults.filter(f => f.featureKey !== 'STICKERS'), market]
    const marketAtStart = [market, ...marketAtEnd.slice(0, -1)]
    await patch(other.accessToken, { preferences: prefs(marketAtStart) })
    const otherOrder = keys(await get(other.accessToken))
    const saved = await patch(session.accessToken, { preferences: prefs(marketAtEnd) })
    assert.ok(keys(saved).indexOf('STICKERS') > keys(saved).indexOf('STUDIO'))
    const stored = await prisma.userCenterShortcutPreference.findUnique({
      where: { userId_itemKey: { userId: a, itemKey: 'STICKERS' } },
      select: { sortOrder: true, hidden: true },
    })
    assert.deepEqual(stored, { sortOrder: marketAtEnd.length - 1, hidden: false })
    assert.deepEqual(keys(await get(session.accessToken)), keys(saved))
    assert.deepEqual(keys(await getEcenterFeaturesForUser(false, a)), keys(saved))
    await revokeMobileSession({ refreshToken: session.refreshToken })
    assert.equal((await api.GET(request('GET', session.accessToken))).status, 401)
    const fresh = await login(a)
    assert.deepEqual(keys(await get(fresh.accessToken)), keys(saved))
    const hidden = await patch(fresh.accessToken, { preferences: prefs(saved, true) })
    assert.ok(hidden.find(f => f.featureKey === 'STICKERS')?.hidden)
    assert.ok(!keys(await getEcenterFeaturesForUser(false, a)).includes('STICKERS'))
    const restored = await patch(fresh.accessToken, { preferences: prefs(hidden) })
    assert.deepEqual(keys(restored), keys(saved))
    const reset = await patch(fresh.accessToken, { reset: true })
    assert.deepEqual(keys(reset), keys(defaults))
    assert.equal(await prisma.userCenterShortcutPreference.count({ where: { userId: a } }), 0)
    assert.deepEqual(keys(await get(other.accessToken)), otherOrder)
  } finally {
    await prisma.$disconnect()
  }
})
