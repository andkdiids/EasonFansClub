import assert from 'node:assert/strict'
import test from 'node:test'
import { historicalDrawBatches, recoverLegacyPharmacyUser, type HistoricalPharmacyDraw } from '@/lib/pharmacy-ranking-history'
import { applyPharmacyRankingBatch, pharmacyRankingScore, type PharmacyRankingSnapshot } from '@/lib/pharmacy-ranking-core'

const snapshot: PharmacyRankingSnapshot={evidence:'VERIFIED',targets:[{badgeId:'a',hidden:false,limited:false},{badgeId:'hidden',hidden:true,limited:true}]}
const batch=(key:string, ids:(string|null)[], time:number):HistoricalPharmacyDraw[]=>ids.map((badgeId,index)=>({
  id:key+'-'+index,idempotencyKey:index?key+':'+index:key,drawAt:new Date(time),drawCost:4,badgeId,prizeType:badgeId?'BADGE':'POINTS',
  isDuplicate:index>0&&badgeId===ids[index-1],balanceBefore:100-index*4,balanceAfter:96-index*4,
}))

test('historical one real batch verifies strict suffix order rather than UUID or returned order',()=>{
  const records=batch('abc',['a','a','a','hidden',null],1000).reverse()
  const result=recoverLegacyPharmacyUser(records,snapshot)
  assert.equal(result.orderEvidence,'SINGLE_BATCH')
  assert.equal(result.state.actualDraws,5)
  assert.equal(result.state.completionOrdinal,4)
  assert.equal(result.state.cost,20)
  assert.equal(pharmacyRankingScore(result.state,'FORTUNE'),4)
})
test('cross-batch completion is never fabricated from pre-lock times',()=>{
  const result=recoverLegacyPharmacyUser([...batch('one',['a'],2000),...batch('two',['hidden'],1000)],snapshot)
  assert.equal(result.orderEvidence,'AMBIGUOUS_COMPLETION')
  assert.equal(result.state.actualDraws,2)
  assert.deepEqual(result.state.obtainedTargetIds,['a','hidden'])
  assert.equal(result.state.completionOrdinal,null)
  assert.equal(pharmacyRankingScore(result.state,'FORTUNE'),null)
  assert.equal(pharmacyRankingScore(result.state,'BLACK'),null)
})
test('verified unfinished historical membership safely ranks by actual count and later captured completion locks',()=>{
  const result=recoverLegacyPharmacyUser([...batch('one',['a'],2000),...batch('two',['a'],1000)],snapshot)
  assert.equal(result.orderEvidence,'INCOMPLETE_COLLECTION')
  assert.equal(pharmacyRankingScore(result.state,'BLACK'),2)
  const next=applyPharmacyRankingBatch(result.state,snapshot,[{id:'new',ordinal:3,drawAt:new Date(3000).toISOString(),cost:4,badgeId:'hidden',duplicateReward:false}])
  assert.equal(next.completionOrdinal,3)
  assert.equal(pharmacyRankingScore(next,'FORTUNE'),3)
})
test('unknown target snapshot preserves real totals without ranking',()=>{
  const result=recoverLegacyPharmacyUser(batch('one',['a'],1000),{evidence:'HISTORICAL_INCOMPLETE',targets:[]})
  assert.equal(result.state.actualDraws,1)
  assert.deepEqual(result.state.obtainedBadgeIds,['a'])
  assert.equal(pharmacyRankingScore(result.state,'BLACK'),null)
})
test('legacy malformed group, missing ordinal suffix and inconsistent chain fail closed',()=>{
  assert.throws(()=>historicalDrawBatches(batch('one',['a','hidden'],1000)),/BATCH_SHAPE/)
  const rows=batch('one',['a','a','a','hidden',null],1000)
  assert.throws(()=>historicalDrawBatches(rows.map((r,i)=>i===3?{...r,idempotencyKey:'bad'}:r)),/BATCH_KEY/)
  assert.throws(()=>historicalDrawBatches(rows.map((r,i)=>i===3?{...r,balanceBefore:999}:r)),/BATCH_BALANCE/)
})
