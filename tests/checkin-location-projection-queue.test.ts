import assert from 'node:assert/strict'
import test from 'node:test'
import {createReservedProjectionQueue} from '../lib/checkin-location-projection-queue'

test('location admission reserves capacity before writes, preserves committed work and limits processing',async()=>{
  const queue=createReservedProjectionQueue(3,1)
  const a=queue.reserve(),b=queue.reserve(),c=queue.reserve()
  assert.ok(a&&b&&c)
  assert.equal(queue.reserve(),null)
  c.cancel()
  const d=queue.reserve();assert.ok(d)
  let release!:()=>void
  const gate=new Promise<void>(resolve=>{release=resolve})
  const seen:string[]=[]
  const first=a.submit(async()=>{seen.push('first');await gate})
  const second=b.submit(async()=>{seen.push('second');throw Error('fixture')})
  const error=assert.rejects(second,/fixture/)
  const third=d.submit(async()=>{seen.push('third')})
  a.cancel();b.cancel()
  assert.deepEqual(queue.snapshot(),{reserved:3,active:1,waiting:2})
  assert.equal(queue.reserve(),null)
  release()
  await Promise.all([first,error,third])
  await new Promise<void>(resolve=>setImmediate(resolve))
  assert.deepEqual(seen,['first','second','third'])
  assert.deepEqual(queue.snapshot(),{reserved:0,active:0,waiting:0})
})
