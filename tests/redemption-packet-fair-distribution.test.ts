import assert from 'node:assert/strict'
import test from 'node:test'
import { createShuffledPacketAmounts, packetNoExpiryTimestamp, packetState } from '../lib/redemption-packet-domain'

test('random amounts use the exact budget, including a large packet and tight bounds', () => {
  for (const [budget, count, min, max] of [[54,8,3,11],[100_000,100_000,1,1],[2_147_483_647,3,1,2_147_483_647]]) {
    const parts = createShuffledPacketAmounts(budget, count, min, max)
    assert.equal(parts.length,count)
    assert.equal(parts.reduce((a,b)=>a+b,0),budget)
    assert.ok(parts.every(value=>value>=min&&value<=max))
  }
})

test('every claim position can get the largest amount and the minimum is not reserved for last', () => {
  const all = new Set<string>()
  for (let i=0;i<3;i++) for (let j=0;j<2;j++) {
    let calls=0
    const choices=[i,j]
    const amounts=createShuffledPacketAmounts(10,3,1,8,(lo, hi)=>++calls<=3 ? hi-1 : choices[calls-4])
    all.add(amounts.join(','))
  }
  assert.deepEqual(all,new Set(['8,1,1','1,8,1','1,1,8']))
})

test('open-until-sold-out compatibility value remains active until exhausted or stopped',()=>{
  const row={status:'ACTIVE',startsAt:new Date('2026-12-16'),endsAt:new Date(packetNoExpiryTimestamp),claimedSlots:0,totalSlots:3}
  assert.equal(packetState(row,new Date('2099-01-01')),'ACTIVE')
  assert.equal(packetState({...row,claimedSlots:3},new Date('2099-01-01')),'SOLD_OUT')
  assert.equal(packetState({...row,status:'ENDED'},new Date('2099-01-01')),'ENDED')
})
