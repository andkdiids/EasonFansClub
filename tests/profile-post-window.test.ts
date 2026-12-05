import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isProfilePostWindow, PROFILE_POST_WINDOWS, profilePostWindowCutoff } from '../lib/profile-post-window'

test('supports only the six exact values without coercion', () => {
  assert.equal(PROFILE_POST_WINDOWS.length, 6)
  for (const value of PROFILE_POST_WINDOWS) assert.equal(isProfilePostWindow(value), true)
  for (const value of [null, true, 'all', ' ALL ', '', {}, 'ONE_DAY']) {
    assert.equal(isProfilePostWindow(value), false)
  }
})

test('three days means exactly 72 hours across a year boundary', () => {
  assert.equal(profilePostWindowCutoff('THREE_DAYS', new Date('2027-01-02T10:15:38.210+08:00')).toISOString(), '2026-12-30T02:15:38.210Z')
})

test('month clamps Beijing March 31 to leap or ordinary February', () => {
  assert.equal(profilePostWindowCutoff('ONE_MONTH', new Date('2028-03-31T01:23:45.678+08:00')).toISOString(), '2028-02-28T17:23:45.678Z')
  assert.equal(profilePostWindowCutoff('ONE_MONTH', new Date('2027-03-31T01:23:45.678+08:00')).toISOString(), '2027-02-27T17:23:45.678Z')
})

test('three and six months preserve the same local time across year boundaries', () => {
  const now = new Date('2027-04-30T21:19:09.000+08:00')
  assert.equal(profilePostWindowCutoff('THREE_MONTHS', now).toISOString(), '2027-01-30T13:19:09.000Z')
  assert.equal(profilePostWindowCutoff('SIX_MONTHS', now).toISOString(), '2026-10-30T13:19:09.000Z')
})
