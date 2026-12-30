import assert from 'node:assert/strict'
import test from 'node:test'
import { createBirthdayRewardSchedule } from '../lib/birthday-reward-worker'

test('worker runs immediately at Beijing midnight; once per date, retries failed and already running jobs', async () => {
 let now=new Date('2026-12-30T15:59:50Z'), held=false, failures=0;
 const calls:string[]=[]; const status:string[]=[]
 const s=createBirthdayRewardSchedule({now:()=>now,held:()=>held,onResult:(_d,x)=>status.push(x),run:async date=>{
   calls.push(date)
   if(date==='2026-12-31'&&failures++===0)throw Error('synthetic failure')
   return {status:'completed'}
 }})
 await s.tick(); await s.tick()
 assert.deepEqual(calls,['2026-12-30'])
 now=new Date('2026-12-30T16:00:01Z'); await s.tick()
 await s.tick(); assert.equal(calls.length,2)
 now=new Date('2026-12-30T16:05:02Z');held=true;await s.tick();assert.equal(calls.length,2)
 held=false;await s.tick();await s.tick()
 assert.deepEqual(calls,['2026-12-30','2026-12-31','2026-12-31'])
 assert.deepEqual(status,['completed','failed','completed'])
 await s.stop();now=new Date('2026-12-31T16:00:00Z');await s.tick();assert.equal(calls.length,3)
})

test('overlapping ticks coalesce, running lease can be retried and shutdown fences further work', async () => {
 let now=new Date('2026-12-30T16:00:00Z'), resolve!:()=>void, check!:()=>boolean, calls=0;
 const s=createBirthdayRewardSchedule({now:()=>now,held:()=>false,onResult:()=>{},run:async (_date,canContinue)=>{
   calls++;check=canContinue
   if(calls===1){await new Promise<void>(r=>resolve=r);return {status:'already_running'}}
   return {status:'already_completed'}
 }})
 const a=s.tick(),b=s.tick();assert.equal(calls,1);assert.equal(a,b);resolve();await a
 now=new Date('2026-12-30T16:05:01Z');await s.tick();await s.tick();assert.equal(calls,2)
 await s.stop();assert.equal(check(),false)
})
