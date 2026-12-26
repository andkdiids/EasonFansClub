import assert from 'node:assert/strict'
import test from 'node:test'
import { isProfileCheckInMessageWindow, profileCheckInMessageDayRange } from '../lib/profile-checkin-message-window'
import { isProfileModuleVisible, normalizeUserPrivacySettings } from '../lib/user-privacy-types'

test('three days follow Beijing calendar midnight, not a rolling 72-hour window',()=>{
  const before=profileCheckInMessageDayRange(new Date('2026-12-27T15:59:59.999Z'))
  const after=profileCheckInMessageDayRange(new Date('2026-12-27T16:00:00.000Z'))
  assert.equal(before.gte.toISOString(),'2026-12-24T16:00:00.000Z')
  assert.equal(before.lt.toISOString(),'2026-12-27T16:00:00.000Z')
  assert.equal(after.gte.toISOString(),'2026-12-25T16:00:00.000Z')
  assert.equal(after.lt.toISOString(),'2026-12-28T16:00:00.000Z')
  assert.equal(isProfileCheckInMessageWindow('ONE_MONTH'),false)
  assert.equal(isProfileCheckInMessageWindow('THREE_DAYS'),true)
})

test('legacy privacy wins; new window never changes unrelated gates',()=>{
  const legacy=normalizeUserPrivacySettings({showCheckInMessages:false})
  assert.equal(legacy.profileCheckInMessageWindow,'ALL')
  assert.equal(isProfileModuleVisible(legacy,'recent-messages',false),false)
  assert.equal(isProfileModuleVisible(legacy,'recent-messages',true),true)
  const hidden=normalizeUserPrivacySettings({showCheckInMessages:true,profileCheckInMessageWindow:'ONLY_ME'})
  assert.equal(hidden.showCheckInMessages,true)
  assert.equal(isProfileModuleVisible(hidden,'recent-messages',false),false)
  assert.equal(isProfileModuleVisible(hidden,'posts',false),true)
  assert.equal(isProfileModuleVisible(hidden,'salon',false),true)
})
