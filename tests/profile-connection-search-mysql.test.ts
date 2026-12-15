import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma'
import { loadProfileConnections, normalizeConnectionSearch } from '../lib/profile-connections'

test('profile connection search trims and bounds queries', () => {
  assert.equal(normalizeConnectionSearch('  UID 00042  '), 'UID 00042')
  assert.equal(normalizeConnectionSearch('x'.repeat(70)).length, 64)
  assert.equal(normalizeConnectionSearch(null), '')
})

test('isolated MySQL: full relationship search before pagination, public nickname and literal input', {
  skip: process.env.PROFILE_CONNECTION_SEARCH_MYSQL_QA !== '1', timeout: 120_000,
}, async () => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname) && /_qa$/.test(url.pathname))
  const scope = 'conn-qa-' + randomUUID().slice(0, 8)
  const owner = scope + '-owner'
  const outside = scope + '-outside'
  const peers = Array.from({ length: 425 }, (_, i) => scope + '-peer-' + i)
  const ids = [owner, outside, ...peers]
  const fixture = (id: string, i: number) => ({
    id, username: id, usernameNormalized: id, passwordHash: 'fixture-only',
    uid: i === 2 ? 42 : 90500 + i,
    nickname: i === 2 ? '旧藏 RareNeedle ABC' : i === 3 ? 'SECRET-MODERATION-TEXT' : i === 1 ? 'OutsideOnlyNick' : '名册 ' + i,
    ...(i === 3 ? { nicknameModerationStatus: 'VIOLATION' as const, nicknameViolationDisplay: '公开替代号' } : {}),
  })
  try {
    await prisma.user.createMany({ data: ids.map(fixture) })
    await prisma.profile.createMany({ data: ids.map(id => ({ userId: id, displayName: '不可用于检索的旧资料名称' })) })
    await prisma.friendFollow.createMany({ data: peers.map((id, i) => ({ followerId: owner, followedId: id, createdAt: new Date(1700000000000 + i) })) })
    await prisma.friendFollow.create({ data: { followerId: outside, followedId: owner } })

    const first = await loadProfileConnections(owner, 'following', 1, owner)
    assert.equal(first.total, 425)
    assert.equal(first.users.some(row => row.id === peers[0]), false)
    for (const q of ['rareNeedle', '旧藏', '00042', '0042', '42', 'UID 00042']) {
      const search = await loadProfileConnections(owner, 'following', 1, owner, q)
      assert.ok(search.users.some(row => row.id === peers[0] && row.relation === 'FOLLOWING'), q)
    }
    assert.equal((await loadProfileConnections(owner, 'following', 1, owner, 'SECRET-MODERATION-TEXT')).total, 0)
    assert.equal((await loadProfileConnections(owner, 'following', 1, owner, '公开替代号')).total, 1)
    assert.equal((await loadProfileConnections(owner, 'following', 1, owner, '不可用于检索')).total, 0)
    assert.equal((await loadProfileConnections(owner, 'following', 1, owner, '%')).total, 0)
    assert.equal((await loadProfileConnections(owner, 'following', 1, owner, 'OutsideOnlyNick')).total, 0)
    assert.equal((await loadProfileConnections(owner, 'followers', 1, owner, 'outsideonly')).users[0]?.id, outside)
    const full1 = await loadProfileConnections(owner, 'following', 1, owner, '名册')
    const full2 = await loadProfileConnections(owner, 'following', 2, owner, '名册')
    assert.equal(full1.total, 423)
    assert.equal(full1.users[0].id, peers.at(-1))
    assert.equal(new Set([...full1.users, ...full2.users].map(row => row.id)).size, 60)
  } finally {
    await prisma.friendFollow.deleteMany({ where: { OR: [{ followerId: { in: ids } }, { followedId: { in: ids } }] } })
    await prisma.profile.deleteMany({ where: { userId: { in: ids } } })
    await prisma.user.deleteMany({ where: { id: { in: ids } } })
    await prisma.$disconnect()
  }
})
