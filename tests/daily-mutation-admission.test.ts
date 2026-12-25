import test from 'node:test'
import assert from 'node:assert/strict'
import {createDailyMutationAdmission} from '../lib/daily-mutation-admission'

test('shared admission is FIFO, rejects saturation and never frees an admitted aborted operation',async()=>{
  const gate=createDailyMutationAdmission(2,2,500)
  const actor=new AbortController()
  const first=await gate.acquire(actor.signal)
  const second=await gate.acquire()
  assert.ok(first&&second)
  const queueOne=gate.acquire(),queueTwo=gate.acquire()
  assert.deepEqual(gate.snapshot(),{active:2,waiting:2})
  assert.equal(await gate.acquire(),null)
  actor.abort()
  assert.deepEqual(gate.snapshot(),{active:2,waiting:2})
  first()
  const third=await queueOne;assert.ok(third)
  assert.deepEqual(gate.snapshot(),{active:2,waiting:1})
  first() // idempotent, never release anybody else's operation
  assert.deepEqual(gate.snapshot(),{active:2,waiting:1})
  second()
  const fourth=await queueTwo;assert.ok(fourth)
  assert.deepEqual(gate.snapshot(),{active:2,waiting:0})
  third();fourth()
  assert.deepEqual(gate.snapshot(),{active:0,waiting:0})
})

test('timed out and disconnected waiters never acquire later or touch business state',async()=>{
  const gate=createDailyMutationAdmission(1,3,30)
  const held=await gate.acquire();assert.ok(held)
  const abort=new AbortController()
  const cancelled=gate.acquire(abort.signal)
  const expired=gate.acquire()
  abort.abort()
  assert.equal(await cancelled,null)
  assert.equal(await expired,null)
  assert.deepEqual(gate.snapshot(),{active:1,waiting:0})
  held()
  const fresh=await gate.acquire();assert.ok(fresh);fresh()
  assert.deepEqual(gate.snapshot(),{active:0,waiting:0})
})
