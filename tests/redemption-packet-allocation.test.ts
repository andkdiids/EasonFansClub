import test from 'node:test'
import assert from 'node:assert/strict'
import { generatePacketAllocation as generate, validatePacketAllocation as validate } from '../lib/redemption-packet-allocation'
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


test('varied small draws can reach every feasible ordered composition without forcing the mean',()=>{
  const pools = new Set<string>()
  for (let seed=1;seed<=256;seed++) {
    let x=seed
    const draw=(low:number,high:number)=> {
      x=(Math.imul(x,1664525)+1013904223)>>>0
      return low+Math.floor(x / 4294967296 * (high-low))
    }
    const pool=generate(7,3,1,4,'VARIED',draw)
    assert.equal(pool.reduce((sum,value)=>sum+value,0),7)
    pools.add(pool.join(','))
  }
  const feasible = new Set<string>()
  for(let a=1;a<=4;a++)for(let b=1;b<=4;b++)for(let c=1;c<=4;c++){
    if(a+b+c===7)feasible.add([a,b,c].join(','))
  }
  assert.deepEqual(pools,feasible)
})

test('38,000 across 1,200 shares retains a real high tail with no receipt-order bias',()=>{
  let x=0x57b5a7
  const draw=(low:number,high:number)=> {
    x^=x<<13;x^=x>>>17;x^=x<<5
    return low+Math.floor((x>>>0) / 4294967296 * (high-low))
  }
  let highCount=0
  let firstHigh=0
  let lastHigh=0
  let above200=0
  for(let i=0;i<200;i++){
    const pool=generate(38000,1200,7,270,'VARIED',draw)
    assert.equal(pool.reduce((a,b)=>a+b),38000)
    assert.ok(pool.every(x=>x>=7&&x<=270))
    highCount+=pool.filter(x=>x>=100).length
    firstHigh+=pool.slice(0,100).filter(x=>x>=100).length
    lastHigh+=pool.slice(-100).filter(x=>x>=100).length
    above200+=pool.filter(x=>x>=200).length
  }
  assert.ok(highCount>=4320&&highCount<=7920, String(highCount))
  assert.ok(above200>35, String(above200))
  assert.ok(Math.abs(firstHigh-lastHigh)<100, [firstHigh,lastHigh].join('/'))
})

test('equal-probability mode does not award the average to every recipient',()=>{
  let calls=0
  const distinct=generate(128,4,1,63,'UNIFORM',(_low,hi)=>[7,21][calls++]??hi-1)
  assert.deepEqual(distinct,[7,57,21,43])
  assert.equal(distinct.reduce((sum,x)=>sum+x,0),128)
})
