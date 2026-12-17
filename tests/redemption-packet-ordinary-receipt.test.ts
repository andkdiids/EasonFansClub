import assert from 'node:assert/strict'
import test from 'node:test'
import { checkOrdinaryReceipt, ordinaryReceiptPilotEnabled, ordinaryReceiptViewerScope, supportsOrdinaryReceipt } from '../lib/redemption-packet-ordinary-receipt'

const id='50983213-35ef-454c-930d-f73e1f8ecc83'
const owner='qa-account-ordinary'
const claim={id,packetId:'test-packet',userId:owner,requestKey:'ab4ee664-f769-46ae-af1b-936b7759ebf5',pointsAmount:17,status:'GRANTED',
  createdAt:new Date('2026-12-18T00:00:00Z'),rewardSnapshot:{type:'POINTS',pointsAmount:17},journal:{pointsBusinessKey:'redemption:packet-'+id}}
const proof={businessKey:'redemption:packet-'+id,userId:owner,action:'USER_REWARD',points:17,before:100,after:117}

test('ordinary pilot proves the same owner, claim, delta and amount',()=>{
  assert.equal(checkOrdinaryReceipt(claim,proof)?.pointsAmount,17)
  assert.equal(checkOrdinaryReceipt(claim,proof)?.requestKey,claim.requestKey)
  for(const invalid of [null,{...proof,userId:'different-owner'},{...proof,action:'ADMIN'},{...proof,after:127},
    {...proof,points:27,after:127},{...proof,businessKey:'redemption:packet-other'}]){
    assert.equal(checkOrdinaryReceipt(claim,invalid),null)
  }
  assert.equal(checkOrdinaryReceipt({...claim,status:'PENDING'},proof),null)
  assert.equal(checkOrdinaryReceipt({...claim,rewardSnapshot:{type:'POINTS',pointsAmount:27}},proof),null)
  assert.equal(checkOrdinaryReceipt({...claim,journal:{pointsBusinessKey:'redemption:packet-other'}},proof),null)
  assert.equal(checkOrdinaryReceipt({...claim,journal:{}},proof)?.pointsAmount,17)
})

test('ordinary pilot is default-off, bounded to explicitly selected owners and one points share',()=>{
  assert.equal(ordinaryReceiptPilotEnabled(owner,'0',owner),false)
  assert.equal(ordinaryReceiptPilotEnabled(owner,'1','another-account'),false)
  assert.equal(ordinaryReceiptPilotEnabled(owner,'1',owner),true)
  assert.equal(ordinaryReceiptPilotEnabled(owner,'1',owner+','+owner),false)
  assert.notEqual(ordinaryReceiptViewerScope(owner),ordinaryReceiptViewerScope('another-account'))
  const fixedReward={type:'POINTS',pointsAmount:17}
  assert.equal(supportsOrdinaryReceipt({perUser:1,fixedReward,minimumPoints:0}),true)
  assert.equal(supportsOrdinaryReceipt({perUser:1,fixedReward:{type:'RANDOM_POINTS'},minimumPoints:3}),true)
  assert.equal(supportsOrdinaryReceipt({perUser:1,fixedReward:null,minimumPoints:3}),true)
  assert.equal(supportsOrdinaryReceipt({perUser:2,fixedReward,minimumPoints:0}),false)
  for(const type of ['MIXED_BADGE','COMBINED_V1','BADGE_AND_POINTS','BADGE','AVATAR_FRAME','SHUN_ITEM']){
    assert.equal(supportsOrdinaryReceipt({perUser:1,fixedReward:{type},minimumPoints:4}),false)
  }
})
