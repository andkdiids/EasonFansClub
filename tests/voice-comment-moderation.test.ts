import assert from 'node:assert/strict'
import test from 'node:test'
import {replayVoiceRestrictions} from '../lib/voice-comment-moderation'
type E=Parameters<typeof replayVoiceRestrictions>[0][number]
const t=new Date('2026-12-28T00:00:00Z')
function confirmed(ordinal:number):E{return {id:'event'+ordinal,kind:'CONFIRM',ordinal,counterEpoch:1,relatedEventId:null,createdAt:new Date(t.getTime()+ordinal*1000),penaltyStartsAt:new Date(t.getTime()+ordinal*1000),afterState:{penaltyDays:[1,7,30]}}}
function action(kind:string,ordinal:number,relatedEventId:string|null=null,epoch=1):E{return {id:kind+ordinal,kind,ordinal,counterEpoch:epoch,relatedEventId,createdAt:new Date(t.getTime()+ordinal*1000),penaltyStartsAt:null,afterState:{}}}
test('replay four confirmations and reverse an early event without removing remaining punishment',()=>{
 const events=[1,2,3,4].map(confirmed),now=new Date(t.getTime()+6000)
 assert.equal(replayVoiceRestrictions(events,now).penalty?.permanent,true)
 const corrected=replayVoiceRestrictions([...events,action('REVERSE',5,'event1')],now)
 assert.equal(corrected.count,3);assert.equal(corrected.penalty?.permanent,false)
 assert.equal(corrected.penalty?.endsAt?.getTime(),t.getTime()+4000+30*86400000)
})
test('release preserves count, reset starts new epoch, later reversal cannot erase unrelated effective restriction',()=>{
 const events=[1,2,3,4].map(confirmed),now=new Date(t.getTime()+12_000)
 const released=replayVoiceRestrictions([...events,action('RELEASE',5)],now)
 assert.deepEqual([released.count,released.penalty],[4,null])
 const reset=replayVoiceRestrictions([...events,action('RELEASE',5),action('RESET',6,null,2),{...confirmed(7),counterEpoch:2},action('REVERSE',8,'event1',2)],now)
 assert.equal(reset.count,1);assert.equal(reset.epoch,2);assert.equal(reset.penalty?.permanent,false)
 assert.throws(()=>replayVoiceRestrictions([confirmed(1),confirmed(3)],now),/VOICE_RESTRICTION_HISTORY_INCOMPLETE/)
})
