import assert from 'node:assert/strict'
import {test} from 'node:test'
import {editionCapacity,editionGrantAllowed} from '../lib/badge-serial-capacity'
const full={total:727,issued:703,reserved:4,unnumbered:20}
test('history occupies capacity before backfill without allocating numbers',()=>{
  assert.deepEqual(editionCapacity(full),{publicSlots:20,newPublicSlots:0,preservesExisting:true})
  assert.equal(editionGrantAllowed(full,{issued:false,reserved:false,historicalOwner:false}),false)
  assert.equal(editionGrantAllowed(full,{issued:false,reserved:false,historicalOwner:true}),true)
})
test('limits reject overlapping reservations, revoked serial remains issued',()=>{
  assert.equal(editionCapacity({...full,reserved:5}).preservesExisting,false)
  assert.equal(editionGrantAllowed({total:1,issued:1,reserved:0,unnumbered:0},{issued:true,reserved:false}),true)
  assert.equal(editionGrantAllowed({total:1,issued:1,reserved:0,unnumbered:0},{issued:false,reserved:false,historicalOwner:false}),false)
  assert.throws(()=>editionCapacity({total:1,issued:1,reserved:1,unnumbered:0}))
})
test('consuming a reservation uses that exact slot; cannot consume an absent reservation',()=>{
  assert.equal(editionGrantAllowed(full,{issued:false,reserved:true,historicalOwner:false}),true)
  assert.equal(editionGrantAllowed({...full,reserved:0},{issued:false,reserved:true,historicalOwner:false}),false)
})
