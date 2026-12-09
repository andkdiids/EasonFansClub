import assert from 'node:assert/strict'
import test from 'node:test'
import { adminUserExactUid, escapeAdminUserSearchLike } from '../lib/admin-user-search'
import { buildAdminUserSearchQuery, orderedAdminUserResults } from '../lib/admin-user-search-server'

test('UID normalization accepts only a complete positive Int32 UID', () => {
  for (const input of ['12345', '00012345', ' UID 0012345 ', 'uid:12345', 'Uid：0012345']) assert.equal(adminUserExactUid(input), 12345, input)
  for (const input of ['12345abc', '012345-1', '0', '-12345', '+12345', '1e5', '3.14', '0x3039', '2147483648', 'uid 0', 'uid: 123 45'])
    assert.equal(adminUserExactUid(input), null, input)
  assert.equal(adminUserExactUid('2147483647'), 2147483647)
})

test('SQL binds values and escapes LIKE metacharacters before deterministic bounded pagination', () => {
  const input = "i!_%' \\ 123"
  assert.equal(escapeAdminUserSearchLike(input), "i!!!_!%' \\ 123")
  const { sql, tiers } = buildAdminUserSearchQuery(input, { scope: 'REWARD', limit: 20, offset: 40 })
  assert.doesNotMatch(sql.sql, /i!!!_/)
  assert.match(sql.sql, /LIKE \? ESCAPE '!'/)
  assert.match(sql.sql, /ORDER BY matchRank ASC, u.uid ASC, u.id ASC\s+LIMIT \? OFFSET \?/)
  assert.deepEqual(sql.values.slice(-2), [20, 40])
  assert.ok(sql.values.includes(input))
  assert.ok(sql.values.includes('%' + escapeAdminUserSearchLike(input) + '%'))
  assert.equal(tiers[0].field, 'USER_ID')
  const truncated = buildAdminUserSearchQuery('0012345', { scope: 'REWARD', limit: 20, uidSource: '0012345abc' })
  assert.equal(truncated.tiers.some(({ field }) => field === 'UID'), false)
})

test('rank precedence lists actual matched fields and narrow contexts do not search contacts', () => {
  const tiers = buildAdminUserSearchQuery('0012345', { scope: 'REWARD', limit: 20 }).tiers.map(({ field, mode }) => field + ':' + mode)
  assert.deepEqual(tiers, [
    'UID:EXACT', 'USER_ID:EXACT', 'LOGIN:EXACT', 'NICKNAME:EXACT', 'PHONE:EXACT', 'EMAIL:EXACT',
    'LOGIN:PREFIX', 'NICKNAME:PREFIX', 'LOGIN:CONTAINS', 'NICKNAME:CONTAINS', 'PHONE:CONTAINS', 'EMAIL:CONTAINS', 'DISPLAY_NAME:CONTAINS',
  ])
  for (const scope of ['MOBILE_DIRECTORY', 'BADGE', 'MATERIAL', 'CHECKIN'] as const) {
    const { sql } = buildAdminUserSearchQuery('12345', { scope, limit: 20 })
    assert.doesNotMatch(sql.sql, /u\.phone|u\.email/, scope)
  }
  assert.match(buildAdminUserSearchQuery('12345', { scope: 'DIRECTORY', limit: 20 }).sql.sql, /INNER JOIN \`Profile\`/)
  assert.match(buildAdminUserSearchQuery('12345', { scope: 'REWARD', limit: 20 }).sql.sql, /LEFT JOIN \`Profile\`.*\s+WHERE u.uid > 0 AND u.isDeleted = false AND u.status = 'ACTIVE'/)
})

test('bounded database IDs are hydrated without changing relevance order', () => {
  const match = { field: 'UID', mode: 'EXACT' } as const
  const ranked = ['a', 'missing', 'b'].map((id) => ({ id, searchMatch: match }))
  assert.deepEqual(orderedAdminUserResults(ranked, [{ id: 'b' }, { id: 'a' }]).map(({ id }) => id), ['a', 'b'])
})
