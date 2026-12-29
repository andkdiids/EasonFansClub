import assert from 'node:assert/strict'
import test from 'node:test'
import { historicalDrawBatches, recoverLegacyPharmacyUser, type HistoricalPharmacyDraw, legacyDebitClusters, replayProvenLegacyPharmacyClusters } from '@/lib/pharmacy-ranking-history'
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


// The active-period repair uses an independently exclusive debit chain, unlike
// the default conservative historical replay. Exactly 66 of 71 committed draws.
test('active legacy debit clusters prove 66/71, retain hidden target and keep later captured scores locked',()=>{
 const targets=Array.from({length:10},(_,i)=>({badgeId:'target-'+i,hidden:i===9,limited:false}))
 const verified:PharmacyRankingSnapshot={evidence:'VERIFIED',targets}
 let balance=2000,ordinal=0,index=0
 const rows:HistoricalPharmacyDraw[]=[]
 for(const count of [10,10,10,10,10,10,5,1,1,1,1]){
  const time=index<8?1_000_000+index*10_000:2_000_000+(index-8)*1_000
  const key='batch-'+index++
  for(let i=0;i<count;i++){
   ordinal++
   const badgeId=ordinal===66?'target-9':'target-'+((ordinal-1)%9)
   rows.push({id:key+'-'+i,idempotencyKey:i?key+':'+i:key,drawAt:new Date(time),drawCost:7,badgeId,prizeType:'BADGE',isDuplicate:ordinal>9&&ordinal!==66,balanceBefore:balance,balanceAfter:balance-7})
   balance-=7
  }
 }
 assert.equal(rows.length,69)
 const clusters=legacyDebitClusters(rows)!
 assert.equal(clusters.length,2)
 let state=replayProvenLegacyPharmacyClusters(clusters,verified)
 assert.equal(state.completionOrdinal,66)
 for(let n=70;n<=71;n++)state=applyPharmacyRankingBatch(state,verified,[{id:'modern-'+n,ordinal:n,drawAt:new Date(3_000_000+n).toISOString(),cost:7,badgeId:'target-0',duplicateReward:true}])
 assert.equal(state.actualDraws,71);assert.equal(pharmacyRankingScore(state,'FORTUNE'),66);assert.equal(pharmacyRankingScore(state,'BLACK'),66)
})
test('overlapping legacy requests use unique net-debit continuity rather than pre-lock time; gaps and free draws are unproven',()=>{
 const one:HistoricalPharmacyDraw={id:'first',idempotencyKey:'one',drawAt:new Date(20_000),drawCost:7,badgeId:'a',prizeType:'BADGE',isDuplicate:false,balanceBefore:100,balanceAfter:93}
 const two:HistoricalPharmacyDraw={...one,id:'second',idempotencyKey:'two',drawAt:new Date(10_000),badgeId:'hidden',balanceBefore:93,balanceAfter:86}
 const clusters=legacyDebitClusters([two,one])!
 assert.deepEqual(clusters[0].batches.flat().map(r=>r.id),['first','second'])
 assert.equal(replayProvenLegacyPharmacyClusters(clusters,snapshot).completionOrdinal,2)
 assert.equal(legacyDebitClusters([one,{...two,balanceBefore:90,balanceAfter:83}]),null)
 assert.equal(legacyDebitClusters([one,{...two,drawCost:0,balanceAfter:93}]),null)
 assert.throws(()=>replayProvenLegacyPharmacyClusters(clusters,{evidence:'HISTORICAL_INCOMPLETE',targets:[]}),/ORDER_UNPROVEN/)
})
