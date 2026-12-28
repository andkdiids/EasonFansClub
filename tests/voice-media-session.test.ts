import test from 'node:test'
import assert from 'node:assert/strict'
import {createVoiceMediaCoordinator} from '../lib/voice-media-session'
test('switching between short voice leases pauses music once, old release cannot resume',()=>{
 const media=createVoiceMediaCoordinator();let pauses=0,resumes=0,stops=0
 media.register({suspend(){pauses++;return {resume:()=>{resumes++}}}})
 const first=media.begin(()=>{stops++}),second=media.begin(()=>{stops++})
 assert.deepEqual([pauses,resumes,stops],[1,0,1]);assert.equal(first.release(),false);assert.equal(second.release(),true);assert.equal(resumes,1)
})
test('user pause/seek discards restore; user starts music stops voice; account retirement never resumes',()=>{
 const media=createVoiceMediaCoordinator();let resumes=0,stopped=0
 media.register({suspend:()=>({resume:()=>{resumes++}})})
 let lease=media.begin(()=>{stopped++});media.musicAction(false);assert.equal(lease.isCurrent(),true);lease.release();assert.equal(resumes,0)
 lease=media.begin(()=>{stopped++});media.musicAction(true);assert.equal(lease.isCurrent(),false);assert.equal(stopped,1);assert.equal(lease.release(),false)
 lease=media.begin(()=>{stopped++});media.retire();assert.equal(stopped,2);assert.equal(lease.release(),false);assert.equal(resumes,0)
})
test('CD bridge takes priority; when no CD is active existing music bridge controls capture',()=>{
 const media=createVoiceMediaCoordinator();let cd=0,normal=0,hasCd=false,restored=0
 media.register({suspend(){normal++;return {resume:()=>{restored++}}}},1)
 const off=media.register({suspend(){cd++;return hasCd?{resume:()=>{restored++}}:undefined}},10)
 media.begin(()=>{}).release();assert.deepEqual([cd,normal,restored],[1,1,1])
 hasCd=true;const lease=media.begin(()=>{});assert.deepEqual([cd,normal],[2,1]);off();assert.equal(lease.release(),false);assert.equal(restored,1)
})
