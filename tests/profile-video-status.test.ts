import assert from 'node:assert/strict'
import {test} from 'node:test'
import {parseProfileVideoIds, profileVideoStatus, PROFILE_VIDEO_BATCH_SIZE} from '../lib/profile-video-status'

test('profile video status request accepts one bounded batch of exact IDs', () => {
  assert.deepEqual(parseProfileVideoIds('id1,id2,id1'), ['id1', 'id2'])
  assert.equal(parseProfileVideoIds(''), null)
  assert.equal(parseProfileVideoIds('id1,,id2'), null)
  assert.equal(parseProfileVideoIds('a/b'), null)
  assert.equal(parseProfileVideoIds('x'.repeat(65)), null)
  assert.equal(parseProfileVideoIds(Array.from({length: PROFILE_VIDEO_BATCH_SIZE + 1}, (_, i) => 'id' + i).join(',')), null)
})

test('profile video card distinguishes processing, failure, review and completed lifecycle', () => {
  assert.equal(profileVideoStatus('PROCESSING', 'WAITING_REVIEW', 'APPROVED'), 'PROCESSING')
  assert.equal(profileVideoStatus('FAILED', 'WAITING_REVIEW', 'APPROVED'), 'FAILED')
  assert.equal(profileVideoStatus('READY', 'WAITING_REVIEW', 'PENDING'), 'WAITING_REVIEW')
  assert.equal(profileVideoStatus('READY', 'SCHEDULED', 'PENDING'), 'WAITING_REVIEW')
  assert.equal(profileVideoStatus('READY', 'SCHEDULED', 'APPROVED'), undefined)
  assert.equal(profileVideoStatus('READY', 'PUBLISHED', 'APPROVED'), undefined)
  assert.equal(profileVideoStatus('READY', 'WAITING_REVIEW', 'REJECTED'), undefined)
  assert.equal(profileVideoStatus(null, 'WAITING_REVIEW', 'PENDING'), undefined)
})
