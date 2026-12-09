import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'

const database = process.env.ADMIN_USER_SEARCH_TEST_DATABASE_URL
const isolated = database ? new URL(database) : null
if (isolated && (isolated.protocol !== 'mysql:' || isolated.hostname !== '127.0.0.1' || isolated.pathname !== '/ecfc_admin_user_search_qa')) {
  throw new Error('Admin lookup QA only accepts the isolated loopback schema')
}

test('actual MySQL applies all tiers before offset, preserves scope and never writes a grant', { skip: !isolated }, async () => {
  process.env.DATABASE_URL = database!
  const { prisma } = await import('../lib/prisma')
  const { searchUserRewardUsers } = await import('../lib/user-rewards')
  const { findUsersForBadgeGrant } = await import('../lib/badge-service')
  const { rankAdminUsers } = await import('../lib/admin-user-search-server')
  const prefix = randomUUID().slice(0, 8)
  const term = 'abcqa' + prefix
  const uid = 12345
  const create = async (label: string, n: number, values: {
    id?: string; username?: string; nickname?: string; phone?: string; email?: string; display?: string; noProfile?: boolean; isDeleted?: boolean
  } = {}) => {
    const id = values.id ?? prefix + '-' + label
    const username = values.username ?? prefix + '-' + label
    return prisma.user.create({ data: {
      id, uid: n, username, usernameNormalized: username.toLowerCase(), nickname: values.nickname ?? username,
      passwordHash: 'disposable-qa-only', phone: values.phone, email: values.email, isDeleted: values.isDeleted,
      ...(!values.noProfile ? { Profile: { create: { displayName: values.display ?? '隔离测试 ' + label } } } : {}),
    }, select: { id: true, uid: true } })
  }
  try {
    const rewardCount = await prisma.userReward.count()
    for (let i = 1; i <= 26; i++) await create('fuzzy-' + i, i, { nickname: '常见 12345 昵称 ' + i })
    const uidHit = await create('uid', uid, { noProfile: true })
    for (const input of ['12345', '0012345', 'UID 00012345', 'uid:12345']) {
      const result = await searchUserRewardUsers(input)
      assert.equal(result[0]?.id, uidHit.id, input)
      assert.deepEqual(result[0]?.searchMatch, { field: 'UID', mode: 'EXACT' })
      assert.equal((await findUsersForBadgeGrant(input))[0]?.id, uidHit.id)
    }
    for (const junk of ['12345abc', '2147483648', '0x3039', '1e4'])
      assert.ok(!(await searchUserRewardUsers(junk)).some(({ id }) => id === uidHit.id), junk)
    assert.equal((await rankAdminUsers('12345', { scope: 'DIRECTORY', limit: 20 })).some(({ id }) => id === uidHit.id), false)

    const expected = await Promise.all([
      create('id', 98, { id: term }),
      create('login', 97, { username: term }),
      create('nickname', 96, { nickname: term }),
      create('phone', 95, { phone: term }),
      create('email', 94, { email: term }),
      create('login-prefix', 93, { username: term + '-u' }),
      create('nick-prefix', 92, { nickname: term + '-n' }),
      create('login-contains', 91, { username: 'inside-' + term }),
      create('nick-contains', 90, { nickname: 'inside-' + term }),
      create('phone-contains', 89, { phone: 'inside-' + term }),
      create('email-contains', 88, { email: 'inside-' + term }),
      create('profile', 87, { display: 'inside-' + term }),
    ])
    const tie = await create('nick-tie', 85, { nickname: term })
    expected.splice(2, 0, tie) // deterministic UID asc only within the same relevance tier
    const all = await searchUserRewardUsers(term)
    assert.deepEqual(all.map(({ id }) => id), expected.map(({ id }) => id))
    const pages = await Promise.all([0, 4, 8, 12].map((offset) => rankAdminUsers(term, { scope: 'DIRECTORY', limit: 4, offset })))
    assert.deepEqual(pages.flat().map(({ id }) => id), expected.map(({ id }) => id))
    const descending = await rankAdminUsers(term, { scope: 'DIRECTORY', limit: 4, sort: 'desc' })
    assert.deepEqual(descending.map(({ id }) => id), [expected[0].id, expected[1].id, expected[3].id, expected[2].id])
    for (const scope of ['MOBILE_DIRECTORY', 'BADGE', 'CHECKIN', 'MATERIAL'] as const)
      assert.ok((await rankAdminUsers(term, { scope, limit: 40 })).every(({ searchMatch }) => !['PHONE', 'EMAIL'].includes(searchMatch.field)), scope)
    const disabled = await create('deleted', 84, { nickname: term, isDeleted: true })
    assert.ok((await rankAdminUsers(term, { scope: 'DIRECTORY', limit: 40 })).some(({ id }) => id === disabled.id))
    assert.ok(!(await searchUserRewardUsers(term)).some(({ id }) => id === disabled.id))
    const wildcard = await create('literal-special', 83, { nickname: 'foo!%_bar' })
    assert.deepEqual((await searchUserRewardUsers('!%_')).map(({ id }) => id), [wildcard.id])
    assert.equal(await prisma.userReward.count(), rewardCount)
  } finally {
    await prisma.$disconnect()
  }
})
