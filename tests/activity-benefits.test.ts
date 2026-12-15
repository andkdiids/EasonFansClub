import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activityDateRangeLabel } from '../lib/activity'
import { activityBenefitState } from '../lib/activity-benefits'

const now=new Date('2026-12-15T05:00:00Z')
const start=new Date(now.getTime()-3600_000)
const end=new Date(now.getTime()+3600_000)
const event={id:'activity-fixture',status:'PUBLISHED',type:'OFFLINE',endsAt:end,verificationMode:'QR'}
const response={status:'ACTIVE',verifiedAt:null,checkedInAt:null,checkInSource:null}
const base={owned:false,activity:event,registration:response,now,condition:'CHECK_IN' as const}
test('actual ownership overrides pending states, but registration alone grants nothing',()=>{
  assert.equal(activityBenefitState(base),'PENDING_CHECK_IN')
  assert.equal(activityBenefitState({...base,owned:true}),'OWNED')
  assert.equal(activityBenefitState({...base,registration:null}),'NOT_JOINED')
  assert.equal(activityBenefitState({...base,activity:{...event,status:'CANCELLED'}}),'UNAVAILABLE')
})
test('only real check-in qualifies QR attendance; automatic cleanup is not check-in',()=>{
  assert.equal(activityBenefitState({...base,registration:{...response,verifiedAt:start,checkedInAt:start,checkInSource:'QR'}}),'PENDING_GRANT')
  assert.equal(activityBenefitState({...base,registration:{...response,verifiedAt:start,checkedInAt:start,checkInSource:'AUTO_AFTER_ACTIVITY_END'}}),'PENDING_CHECK_IN')
  assert.equal(activityBenefitState({...base,registration:{...response,verifiedAt:end,checkedInAt:end,checkInSource:'QR'}}),'PENDING_CHECK_IN')
})
test('scheduled and participation rewards remain pending until actual award',()=>{
  assert.equal(activityBenefitState({...base,condition:'AFTER_ACTIVITY',activity:{...event,verificationMode:'NONE'}}),'PENDING_GRANT')
  assert.equal(activityBenefitState({...base,condition:'APPROVAL',approval:'APPROVED'}),'PENDING_GRANT')
  assert.equal(activityBenefitState({...base,condition:'APPROVAL',approval:'PENDING'}),'PENDING_APPROVAL')
})

test('the date range uses UTC+8, avoids duplicate same-day dates and keeps cross-year endpoints',()=>{
  assert.equal(activityDateRangeLabel('2026-12-19T10:30:00Z','2026-12-19T12:30:00Z'),'12月19日 18:30–20:30')
  assert.equal(activityDateRangeLabel('2026-12-31T15:50:00Z','2026-12-31T16:10:00Z'),'2026年12月31日 23:50–2027年1月1日 00:10')
})