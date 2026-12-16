import test from 'node:test'
import assert from 'node:assert/strict'
import { feasiblePacketAmountRange, generatePacketAllocation as generate, validatePacketAllocation as validate } from '../lib/redemption-packet-allocation'
test('uniform feasibility and exhaustive triple-coordinate marginals', () => {
  assert.ok(validate(38462,1000,1,63,'UNIFORM'))
  assert.ok(validate(2,1,1,3,'UNIFORM'))
  for (const width of [3,5,63]) {
    const pools=Array.from({length:width},(_,i)=>{let n=0;return generate(3*(width+1)/2,3,1,width,'UNIFORM',(_lo,hi)=>n++===0?i:hi-1)})
    for(let j=0;j<3;j++) assert.deepEqual(pools.map(x=>x[j]).sort((a,b)=>a-b),Array.from({length:width},(_,i)=>i+1))
  }
  assert.equal(generate(38500,1000,1,76,'UNIFORM').reduce((a,b)=>a+b),38500)
})
test('varied conservation allows tight but feasible budgets without changing the configuration',()=> {
  assert.equal(validate(1001,1000,1,63,'VARIED'),null)
  assert.equal(validate(62999,1000,1,63,'VARIED'),null)
  assert.deepEqual(generate(21,7,3,3,'VARIED'),Array(7).fill(3))
  for(const budget of [12000,32000,38462,50000])for(let n=0;n<25;n++){
    const xs=generate(budget,1000,1,63,'VARIED')
    assert.equal(xs.length,1000)
    assert.equal(xs.reduce((a,b)=>a+b),budget)
    assert.ok(xs.every(x=>x>=1&&x<=63))
  }
})


test('every mathematically feasible integer has a route into a varied pool',()=>{
  const { min, max } = feasiblePacketAmountRange(151,100,1,1000)
  assert.deepEqual({min,max},{min:1,max:52})
  for(let target=min;target<=max;target++){
    let calls=0
    const pool=generate(151,100,1,1000,'VARIED',(low,high)=>{
      if(calls++===0)return 0
      if(calls===2)return target
      return Math.floor((low+high-1)/2)
    })
    assert.ok(pool.includes(target))
    assert.equal(pool.reduce((sum,value)=>sum+value,0),151)
    assert.equal(pool.length,100)
  }
})


test('equal-probability mode does not award the average to every recipient',()=>{
  let calls=0
  const distinct=generate(128,4,1,63,'UNIFORM',(_low,hi)=>[7,21][calls++]??hi-1)
  assert.deepEqual(distinct,[7,57,21,43])
  assert.equal(distinct.reduce((sum,x)=>sum+x,0),128)
})
