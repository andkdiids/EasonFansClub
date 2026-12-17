import test from 'node:test'
import assert from 'node:assert/strict'
import { createCpuIntervalSampler } from './packet-qa-cpu-window.mjs'
import { createMysqlCpuReader } from './packet-qa-mysql-cgroup.mjs'

const snapshot = (epochMs, count) => ({status:'observed',epochMs,usage_usec:count,user_usec:count,system_usec:count,
  nr_periods:count,nr_throttled:count,throttled_usec:count,quotaMicros:100000,periodMicros:100000,effectiveCores:1,
  ignored:'must-not-be-exported'})
test('intervals report only bounded counters, with PSI unsupported/reset not assigned zero',()=>{
  let time=1000,count=1,host=10
  const sampler=createCpuIntervalSampler({readMysql:()=>snapshot(time,count),now:()=>time,
    readPsi:p=>p.endsWith('/io') ? '' : 'some avg10=0.04 avg60=0.10 total='+host+'\nfull total=20'})
  assert.equal(sampler().phase,'qa-cpu-window-start')
  time+=275;count+=7;host+=2
  const sample=sampler()
  assert.deepEqual([sample.startEpochMs,sample.endEpochMs,sample.mysqlStartEpochMs,sample.mysqlEndEpochMs],[1000,1275,1000,1275])
  assert.equal(sample.mysql.usage_usec,7)
  assert.equal(sample.hostPsiTotalDeltaUsec.cpu.some,2)
  assert.equal(sample.hostPsiTotalDeltaUsec.memory.full,0)
  assert.equal(sample.hostPsiTotalDeltaUsec.io.some,null)
  assert.doesNotMatch(JSON.stringify(sample),/must-not-be-exported|\/proc\//)
  time+=290;count=0;host=1
  assert.deepEqual(sampler().mysql,{status:'unsupported',reason:'counter-reset-or-quota-change'})
  time+=275;count+=9;host+=2
  assert.equal(sampler().mysql.status,'unsupported')
})
test('disappearing cgroup never fabricates zero or restores same arm series',()=>{
  let time=1000,state=true
  const sampler=createCpuIntervalSampler({readMysql:()=>state?snapshot(time,10):{status:'unsupported',reason:'unreadable-cgroup'},
    now:()=>time,readPsi:()=>{throw Error('PRIVATE') }})
  sampler();state=false;time+=275;assert.equal(sampler().mysql.reason,'unreadable-cgroup')
  state=true;time+=275;const sample=sampler()
  assert.equal(sample.mysql.status,'unsupported')
  assert.doesNotMatch(JSON.stringify(sample),/PRIVATE/)
})
test('matched CPU reader requires explicit edge and opt-in before inspecting',()=>{
  const env={PACKET_LOAD_QA_PROFILE:'matched10',PACKET_LOAD_QA_ACK:'disposable-local-database',
    PACKET_LOAD_QA_DATABASE_URL:'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa',
    PACKET_LOAD_QA_MYSQL_CONTAINER:'a'.repeat(64)}
  let inspected=0
  const run=extra=>createMysqlCpuReader({platform:'linux',env:{...env,...extra},inspect:()=>{inspected++;return null}})()
  assert.equal(run({}).reason,'disabled')
  assert.equal(run({PACKET_LOAD_QA_CPU_WINDOWS:'1',PACKET_LOAD_QA_REAL_EDGE_PORT:'3000'}).reason,'disabled')
  assert.equal(inspected,0)
  assert.equal(run({PACKET_LOAD_QA_CPU_WINDOWS:'1',PACKET_LOAD_QA_REAL_EDGE_PORT:'8080'}).reason,'unverified-container')
  assert.equal(inspected,1)
})
