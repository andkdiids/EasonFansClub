import assert from 'node:assert/strict'
import test from 'node:test'
import { initialTrim, adjustTrim, validateTrim, trimTimeLabel, trimLimitMs } from '../lib/post-video-trim'
test('configured caps, unlimited, and exact bound', () => {
  for (const setting of [15, 30, 60] as const) {
    const endMs = setting * 1_000
    assert.deepEqual(initialTrim(endMs+1,setting),{startMs:0,endMs,requiresTrim:true})
    assert.equal(initialTrim(endMs,setting).requiresTrim,false)
  }
  assert.equal(initialTrim(7200123,null).endMs,7200123)
  for (const x of [undefined,0,'30',NaN]) assert.throws(() => trimLimitMs(x))
})
test('shrink, cap start/end, preserve width on move, including sub-second', () => {
  const clip={startMs:40000,endMs:70000}
  assert.deepEqual(adjustTrim(120000,30,clip,'end',99000),clip)
  assert.deepEqual(adjustTrim(120000,30,clip,'start',5000),clip)
  assert.deepEqual(adjustTrim(120000,30,clip,'start',69999),{startMs:69999,endMs:70000})
  assert.deepEqual(adjustTrim(120000,30,clip,'end',5000),{startMs:40000,endMs:40001})
  assert.deepEqual(adjustTrim(120000,30,clip,'move',100000),{startMs:90000,endMs:120000})
  assert.deepEqual(adjustTrim(120000,30,clip,'move',-5000),{startMs:0,endMs:30000})
})
test('interval validator rejects invalid bounds instead of clamping', () => {
  for (const clip of [{startMs:-1,endMs:1},{startMs:1,endMs:1},{startMs:0,endMs:30001},{startMs:1.2,endMs:2},{startMs:0,endMs:NaN}])
    assert.throws(() => validateTrim(120000,30,clip))
  assert.deepEqual(validateTrim(120000,30,{startMs:90000,endMs:120000}),{startMs:90000,endMs:120000})
  assert.throws(() => initialTrim(Infinity,null))
})
test('timestamp display never silently rounds a fractional or hour-long bound', () => {
  assert.equal(trimTimeLabel(0),'00:00')
  assert.equal(trimTimeLabel(45005),'00:45.005')
  assert.equal(trimTimeLabel(3600010),'01:00:00.01')
})
