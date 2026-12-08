import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { isLegacyUnfollowNotificationKey } from '../lib/legacy-unfollow-notification'

test('legacy cleanup only recognizes the exact removal key for the recipient', () => {
  assert.equal(isLegacyUnfollowNotificationKey('friend-removed:friendship-1:owner', 'owner'), true)
  for (const key of [null, 'follow:follow-id:owner', 'friend-removed:friendship-1:other', 'friend-removed::owner', 'friend-removed:friendship-1:owner:other']) {
    assert.equal(isLegacyUnfollowNotificationKey(key, 'owner'), false)
  }
})

test('unfollow updates relationships without publishing notification events', () => {
  const source = readFileSync('lib/friends.ts', 'utf8')
  const start = source.indexOf('export async function unfollowUser(')
  const end = source.indexOf('export type PairRelation', start)
  assert.ok(start >= 0 && end > start)
  const body = source.slice(start, end)
  for (const model of ['friendship', 'friendGroupMember', 'friendFollow', 'follow']) {
    assert.ok(body.includes('tx.' + model + '.deleteMany'))
  }
  assert.doesNotMatch(body, /createNotification|emitRealtime|directMessage|mobilePush/)
  assert.match(source.slice(0, start), /新的关注/)
})
