import assert from 'node:assert/strict'
import test from 'node:test'
import { describeReward, parseRewardSnapshot } from '@/lib/redemption-reward'

const avatarFrame = {
  id: 'fixture-frame', name: '雪夜', imageUrl: '/frame.png',
  validity: 'DAYS', days: 7, endsAt: null,
}

test('avatar frame snapshot freezes the selected frame and does not carry payment or badge awards', () => {
  const snapshot = parseRewardSnapshot({ type: 'AVATAR_FRAME', pointsAmount: 150, badgeName: 'unexpected', avatarFrame })
  assert.deepEqual(snapshot, { type: 'AVATAR_FRAME', badgeId: null, badgeName: null, badgeIconUrl: null, pointsAmount: 0, avatarFrame })
  assert.equal(describeReward(snapshot!), '头像框「雪夜」')
})

test('invalid frame snapshots fail closed and previously issued rewards keep the original shape', () => {
  assert.equal(parseRewardSnapshot({ type: 'AVATAR_FRAME' }), null)
  assert.equal(parseRewardSnapshot({ type: 'AVATAR_FRAME', avatarFrame: { ...avatarFrame, days: 0 } }), null)
  assert.equal(parseRewardSnapshot({ type: 'AVATAR_FRAME', avatarFrame: { ...avatarFrame, validity: 'FIXED_DATE', endsAt: 'bad' } }), null)
  assert.deepEqual(parseRewardSnapshot({ type: 'POINTS', pointsAmount: 74 }), {
    type: 'POINTS', badgeId: null, badgeName: null, badgeIconUrl: null, pointsAmount: 74,
  })
})
