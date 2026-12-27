import assert from 'node:assert/strict'
import test from 'node:test'
import { proveHistoricalPharmacyTargets } from '@/lib/pharmacy-ranking-history-proof'
const startAt=new Date(1000), firstDrawAt=new Date(1100)
const p={id:'row',type:'BADGE',badgeId:'a',enabled:true,weight:100,hidden:true,limited:true,createdAt:new Date(500),updatedAt:new Date(600)}
const input={campaignId:'round',startAt,firstDrawAt,prizes:[p],postStartPrizeAudits:[],observedBadgeIds:['a']}
test('unchanged historical membership can prove hidden and limited targets',()=>{
  assert.deepEqual(proveHistoricalPharmacyTargets(input),{snapshot:{evidence:'VERIFIED',targets:[{badgeId:'a',hidden:true,limited:true}]},reason:'UNCHANGED_MEMBERSHIP'})
})
test('probability-only audit with unchanged enable bit explains exact updated prize row',()=>{
  const result=proveHistoricalPharmacyTargets({...input,prizes:[{...p,updatedAt:new Date(2000)}],postStartPrizeAudits:[{targetType:'PHARMACY_CAMPAIGN',targetId:'round',createdAt:new Date(2005),metadata:{changes:[{id:'row',previouslyEnabled:true,units:100}]}}]})
  assert.equal(result.snapshot.evidence,'VERIFIED')
})
test('post-start prize membership edit, unknown update, or unseen award must not produce official target set',()=>{
  for(const result of [
    proveHistoricalPharmacyTargets({...input,prizes:[{...p,createdAt:new Date(1050)}]}),
    proveHistoricalPharmacyTargets({...input,prizes:[{...p,updatedAt:new Date(2000)}]}),
    proveHistoricalPharmacyTargets({...input,postStartPrizeAudits:[{targetType:'PHARMACY_PRIZE',targetId:'row',createdAt:new Date(2005),metadata:{}}]}),
    proveHistoricalPharmacyTargets({...input,postStartPrizeAudits:[{targetType:'PHARMACY_CAMPAIGN',targetId:'round',createdAt:new Date(2005),metadata:{changes:[{id:'row',previouslyEnabled:true,units:0}]}}]}),
    proveHistoricalPharmacyTargets({...input,observedBadgeIds:['other']}),
  ]){assert.equal(result.snapshot.evidence,'HISTORICAL_INCOMPLETE');assert.deepEqual(result.snapshot.targets,[])}
})
