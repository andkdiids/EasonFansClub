import assert from 'node:assert/strict'
import test from 'node:test'
import { pharmacyRankingSettlementCutoff, readPharmacyRankingPointBands } from '../lib/pharmacy-ranking-settlement'
import { DEFAULT_PHARMACY_RANK_POINTS, pharmacyRankingPoints } from '../lib/pharmacy-ranking-core'

const end = new Date('2026-12-28T12:00:00.000Z')
const after = (ms:number) => new Date(end.getTime()+ms)

test('settlement requires a formally ended period and completion grace',()=>{
  assert.equal(pharmacyRankingSettlementCutoff({status:'ACTIVE',endsAt:end,updatedAt:end},after(59_999)),null)
  assert.deepEqual(pharmacyRankingSettlementCutoff({status:'ACTIVE',endsAt:end,updatedAt:end},after(60_000)),end)
  assert.equal(pharmacyRankingSettlementCutoff({status:'DRAFT',endsAt:end,updatedAt:end},after(60_000)),null)
  assert.equal(pharmacyRankingSettlementCutoff({status:'PAUSED',endsAt:null,updatedAt:end},after(60_000)),null)
  assert.deepEqual(pharmacyRankingSettlementCutoff({status:'ENDED',endsAt:null,updatedAt:end},after(60_000)),end)
  assert.deepEqual(pharmacyRankingSettlementCutoff({status:'ENDED',endsAt:after(300_000),updatedAt:end},after(60_000)),end)
})

test('stored point rules validate ranks and bounds, unknown data never fabricates points',()=>{
  const bands=readPharmacyRankingPointBands(DEFAULT_PHARMACY_RANK_POINTS.map(x=>({...x})))
  assert.deepEqual([1,2,5,6,10,11,20,21,50,51].map(rank=>pharmacyRankingPoints(rank,bands)),[100,90,60,50,50,30,30,10,10,0])
  for(const raw of [null,[],[{through:1,points:2147483648}],[{through:1,points:2},{through:1,points:1}],[{through:1,points:2},{through:2,points:3}]]){
    assert.throws(()=>readPharmacyRankingPointBands(raw),/RANKING_INVALID_POINTS/)
  }
})
