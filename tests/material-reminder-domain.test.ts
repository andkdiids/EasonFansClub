import test from 'node:test'
import assert from 'node:assert/strict'
import { materialReminderWindow, parseReminderOffsets, reminderCanClaim, reminderIdentityKey, type MaterialReminderConfig, type MaterialReminderMaterial } from '../lib/material-reminder-domain'

const material:MaterialReminderMaterial={id:'material',title:'物料',coverImageUrl:null,stockRemaining:3,status:'PUBLISHED',publishedAt:new Date('2026-12-26T08:00:00+08:00'),
  exchangeStartAt:new Date('2026-12-27T20:00:00+08:00'),exchangeEndAt:new Date('2026-12-27T23:59:59.999+08:00'),
  redemptionRule:'DEFAULT',linkedActivityId:null,linkedActivity:null}
const config:MaterialReminderConfig={enabled:true,title:null,description:null,imageUrl:null,startOffsetMinutes:null,endOffsetMinutes:null,stoppedForDate:null}
const at=(value:string)=>new Date(value)
test('Beijing midnight reminder is independent of the actual 20:00 redemption and ends inclusively',()=>{
  const pending=materialReminderWindow(material,config,at('2026-12-26T23:59:59.999+08:00'))!
  assert.equal(pending.state,'PENDING')
  assert.equal(pending.displayStartAt.toISOString(),'2026-12-26T16:00:00.000Z')
  assert.equal(pending.displayEndAt.toISOString(),'2026-12-27T15:59:59.999Z')
  assert.equal(pending.redemptionDate,'2026-12-27')
  const preview=materialReminderWindow(material,config,at('2026-12-27T00:00:00+08:00'))!
  assert.equal(preview.state,'UPCOMING');assert(reminderCanClaim(preview.state))
  assert.equal(materialReminderWindow(material,config,at('2026-12-27T20:00:00+08:00'))?.state,'ACTIVE')
  assert.equal(materialReminderWindow(material,config,at('2026-12-27T23:59:59.999+08:00'))?.state,'ACTIVE')
  assert.equal(materialReminderWindow(material,config,at('2026-12-28T00:00:00+08:00'))?.state,'ENDED')
})
test('stock, downlisting, cancellation, early end and a rescheduled day use actual material/activity identity',()=>{
  const now=at('2026-12-27T10:00:00+08:00')
  assert.equal(materialReminderWindow({...material,stockRemaining:0},config,now)?.state,'SOLD_OUT')
  assert(!reminderCanClaim('SOLD_OUT'))
  for(const status of ['DRAFT','PAUSED','ENDED','ARCHIVED'])assert.equal(materialReminderWindow({...material,status},config,now)?.state,'DISABLED')
  assert.equal(materialReminderWindow(material,{...config,stoppedForDate:'2026-12-27'},now)?.state,'ENDED')
  const next={...material,exchangeStartAt:at('2026-12-28T20:00:00+08:00'),exchangeEndAt:at('2026-12-28T23:59:59.999+08:00')}
  const rescheduled=materialReminderWindow(next,{...config,stoppedForDate:'2026-12-27'},at('2026-12-28T08:00:00+08:00'))!
  assert.equal(rescheduled.state,'UPCOMING')
  assert.notEqual(reminderIdentityKey(rescheduled),reminderIdentityKey(materialReminderWindow(material,config,now)!))
  const activity={...material,redemptionRule:'ACTIVITY_REGISTRATION_REQUIRED',linkedActivityId:'activity-a',linkedActivity:{id:'activity-a',status:'PUBLISHED',startsAt:next.exchangeStartAt,endsAt:next.exchangeEndAt}}
  assert.equal(materialReminderWindow(activity,config,now)?.redemptionDate,'2026-12-28')
  assert.equal(materialReminderWindow(activity,config,now)?.activityKey,'activity-a')
  assert.equal(materialReminderWindow({...activity,linkedActivity:{...activity.linkedActivity,status:'CANCELLED'}},config,now),null)
})
test('strict custom Beijing input preserves date-relative minutes, rejects an invalid calendar or reverse window',()=>{
  assert.deepEqual(parseReminderOffsets('','',material.exchangeStartAt),{startOffsetMinutes:null,endOffsetMinutes:null})
  assert.deepEqual(parseReminderOffsets('2026-12-27T08:15:00+08:00','2026-12-27T22:05:00+08:00',material.exchangeStartAt),{startOffsetMinutes:495,endOffsetMinutes:1326})
  assert.equal(parseReminderOffsets('2026-02-30T10:00:00+08:00','',material.exchangeStartAt),null)
  assert.equal(parseReminderOffsets('2026-12-27T10:00:00Z','',material.exchangeStartAt),null)
  assert.equal(parseReminderOffsets('2026-12-27T18:00:00+08:00','2026-12-27T08:00:00+08:00',material.exchangeStartAt),null)
})
