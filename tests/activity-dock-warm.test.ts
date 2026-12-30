import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTIVITY_DOCK_WARM_TTL, buildDockListStamp, buildGrowthDockCache, invalidateGrowthDockCache, cacheDockQuery, canStartDockValidation, finishDockValidation } from '../lib/activity-dock-warm'
test('cold load, warm reuse, a single queued invalidation, and stale retry',()=>{
  const a=buildDockListStamp()
  assert.equal(canStartDockValidation(a,false,100),true)
  assert.equal(canStartDockValidation(a,false,101),false)
  assert.equal(finishDockValidation(a,true,105),false)
  assert.equal(canStartDockValidation(a,false,105+ACTIVITY_DOCK_WARM_TTL-1),false)
  assert.equal(canStartDockValidation(a,false,105+ACTIVITY_DOCK_WARM_TTL),true)
  assert.equal(canStartDockValidation(a,true,105+ACTIVITY_DOCK_WARM_TTL),false)
  assert.equal(finishDockValidation(a,true),true)
  assert.equal(canStartDockValidation(a,false),true)
  assert.equal(canStartDockValidation(a,false),false)
  assert.equal(finishDockValidation(a,false),false)
  assert.equal(canStartDockValidation(a,false),true)
})
test('separate mounted accounts receive independent memory and search data stays bounded',()=>{
  const one=buildGrowthDockCache<string>()
  const two=buildGrowthDockCache<string>()
  one.overview='a private account value';one.scroll.today=200
  assert.equal(two.overview,null);assert.equal(two.scroll.today,0)
  const items=new Map<string,number>()
  for(let index=0;index<80;index++)cacheDockQuery(items,String(index),index)
  assert.equal(items.size,8)
  assert.equal(items.has('0'),false)
  cacheDockQuery(items,'72',2)
  cacheDockQuery(items,'new',3)
  assert.equal(items.has('72'),true)
  assert.equal(items.has('73'),false)
})

test('a wallet update invalidates warm and pending snapshots only for that account',()=>{
 const one=buildGrowthDockCache<number>(),two=buildGrowthDockCache<number>();
 one.overview=6950;one.freshUntil=Date.now()+30_000;one.pending=Promise.resolve();
 const oldRevision=one.revision;invalidateGrowthDockCache(one);
 assert.equal(one.freshUntil,0);assert.notEqual(one.revision,oldRevision);assert.equal(two.revision,0);
 assert.equal(one.overview,6950,'retain visible last snapshot while refetching');
})
