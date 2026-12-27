import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyPharmacyRankingBatch, emptyPharmacyRankingState, pharmacyRankingScore, pharmacyRankingPublicProgress, pharmacyCompetitionRanks, pharmacyRankingPoints, validatePharmacyRankingPoints, type PharmacyRankingDraw, type PharmacyRankingSnapshot } from '../lib/pharmacy-ranking-core'

const snapshot: PharmacyRankingSnapshot = { evidence: 'VERIFIED', targets: [
  {badgeId:'a',hidden:false,limited:false},{badgeId:'hidden-last',hidden:true,limited:true},
] }
const at='2026-12-28T00:00:00.000Z'
function batch(start:number, badges:(string|null)[],cost=74): PharmacyRankingDraw[] {
  return badges.map((badgeId,i)=>({id:'draw-'+(start+i),ordinal:start+i,drawAt:at,cost,badgeId,duplicateReward:badgeId==='a'}))
}
test('first draw of a previously owned target counts; repeats do not advance and hidden target remains secret',()=>{
  let s=applyPharmacyRankingBatch(emptyPharmacyRankingState('VERIFIED'),snapshot,batch(1,['a']))
  s=applyPharmacyRankingBatch(s,snapshot,batch(2,['a']))
  assert.equal(s.actualDraws,2);assert.equal(s.repeatedBadgeDraws,1);assert.equal(s.duplicateRewardDraws,2)
  assert.equal(pharmacyRankingScore(s,'FORTUNE'),null);assert.equal(pharmacyRankingScore(s,'BLACK'),2)
  assert.deepEqual(pharmacyRankingPublicProgress(s,snapshot),{collected:1,total:null,complete:false,evidence:'VERIFIED'})
})
test('ten-draw position locks at 74, actual reaches 80 and later free/repeat draws do not alter scores',()=>{
  let s=emptyPharmacyRankingState('VERIFIED')
  for(let i=1;i<=70;i+=10)s=applyPharmacyRankingBatch(s,snapshot,batch(i,Array(10).fill('a')))
  s=applyPharmacyRankingBatch(s,snapshot,batch(71,['a',null,'a','hidden-last','a','a','a','a','a','a']))
  assert.equal(s.completionOrdinal,74);assert.equal(s.actualDraws,80);assert.equal(s.tens,8)
  s=applyPharmacyRankingBatch(s,snapshot,batch(81,Array(5).fill('a'),0))
  assert.equal(s.actualDraws,85);assert.equal(s.actualDraws-s.completionOrdinal!,11)
  assert.equal(s.freeDraws,5);assert.equal(s.fives,1);assert.equal(s.cost,80*74)
  assert.equal(pharmacyRankingScore(s,'FORTUNE'),74);assert.equal(pharmacyRankingScore(s,'BLACK'),74)
  assert.deepEqual(pharmacyRankingPublicProgress(s,snapshot),{collected:2,total:2,complete:true,evidence:'VERIFIED'})
})
test('unknown historical target or order cannot fabricate a completion or an eligible score',()=>{
  const historical=applyPharmacyRankingBatch(emptyPharmacyRankingState('HISTORICAL_INCOMPLETE'),snapshot,batch(1,['a','hidden-last',null,null,null]))
  assert.equal(historical.actualDraws,5);assert.equal(historical.completionOrdinal,null)
  assert.equal(pharmacyRankingScore(historical,'FORTUNE'),null);assert.equal(pharmacyRankingScore(historical,'BLACK'),null)
  assert.equal(pharmacyRankingPublicProgress(historical,snapshot).complete,false)
})
test('a repeated or gapped batch is rejected instead of double counting',()=>{
  const s=applyPharmacyRankingBatch(emptyPharmacyRankingState('VERIFIED'),snapshot,batch(1,['a']))
  assert.throws(()=>applyPharmacyRankingBatch(s,snapshot,batch(1,['a'])),/RANKING_DRAW_ORDER/)
  assert.throws(()=>applyPharmacyRankingBatch(s,snapshot,batch(3,['a'])),/RANKING_DRAW_ORDER/)
  assert.throws(()=>applyPharmacyRankingBatch(s,snapshot,batch(2,['a','a'])),/RANKING_INVALID_BATCH/)
})
test('competition ties share the rank and points, with independent asc/desc boards',()=>{
  const entries=[{userId:'a',score:27,achievedAt:at},{userId:'b',score:37,achievedAt:at},{userId:'c',score:37,achievedAt:at},{userId:'d',score:42,achievedAt:at}]
  assert.deepEqual(pharmacyCompetitionRanks(entries,'FORTUNE').map(x=>[x.score,x.rank]),[[27,1],[37,2],[37,2],[42,4]])
  assert.deepEqual(pharmacyCompetitionRanks(entries,'BLACK').map(x=>[x.score,x.rank]),[[42,1],[37,2],[37,2],[27,4]])
  assert.deepEqual([1,2,3,4,5,6,10,11,20,21,50,51].map(x=>pharmacyRankingPoints(x)),[100,90,80,70,60,50,50,30,30,10,10,0])
  assert.throws(()=>validatePharmacyRankingPoints([{through:2,points:4},{through:1,points:3}]))
  assert.equal(pharmacyRankingScore(emptyPharmacyRankingState('VERIFIED'),'BLACK'),null)
})

