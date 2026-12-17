import {test} from 'node:test'
import assert from 'node:assert/strict'
import {approvedContainer,createMysqlCpuReader,mysqlCpuDelta,parseCpuStat} from './packet-qa-mysql-cgroup.mjs'

const id='a'.repeat(64)
const row={id,image:'mirror.gcr.io/library/mysql@sha256:7dcddc01f13bab2f15cde676d44d01f61fc9f99fe7785e86196dfc07d358ae2b',
  running:true,pid:246,ports:[{HostIp:'127.0.0.1',HostPort:'3306'}],env:'not exported'}
const env={PACKET_LOAD_QA_PROFILE:'cpu-preflight',PACKET_LOAD_QA_MYSQL_CONTAINER:id,PACKET_LOAD_QA_ACK:'disposable-local-database',
  PACKET_LOAD_QA_DATABASE_URL:'mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'}
const stat=(usage,throttled=5)=>`usage_usec ${usage}\nuser_usec 30\nsystem_usec 20\nnr_periods 90\nnr_throttled 2\nthrottled_usec ${throttled}\n`
const proc=(start=70)=>`246 (mysqld daemon) ${Array(19).fill('0').join(' ')} ${start} 0`
function fake(overrides={}) {
 const p='/proc/246', root='/sys/fs/cgroup', group=root+'/qa/mysql'
 const files=new Map([[p+'/stat',proc()],[p+'/cgroup','0::/qa/mysql\n'],[group+'/cpu.stat',stat(100)],
  [group+'/cpu.max','100000 100000'],[root+'/qa/cpu.max','max 100000']])
 let clock=1000
 const sample=createMysqlCpuReader({env,platform:'linux',inspect:()=>row,
  read:f=>{ const result=files.get(f);if(result===undefined)throw Error('sensitive path');return result },
  resolve:p=>p,now:()=>clock,...overrides})
 return {sample,files,advance:()=>clock+=300,p,group}
}
test('v2 sampler preserves exact usage/quota and excludes secret strings',()=>{
 const f=fake(), before=f.sample()
 f.advance(); f.files.set(f.group+'/cpu.stat',stat(300,180))
 const delta=mysqlCpuDelta(before,f.sample())
 assert.deepEqual(delta,{status:'observed',durationMs:300,quotaMicros:100000,periodMicros:100000,effectiveCores:1,
  usage_usec:200,user_usec:0,system_usec:0,nr_periods:0,nr_throttled:0,throttled_usec:175})
 assert.doesNotMatch(JSON.stringify([before,delta]),/password|mysql@|\/sys|aaaa|246|not exported/)
})
test('reject reset, PID reuse, unexpected cgroup and unavailable counters',()=>{
 const f=fake(), before=f.sample();f.advance()
 f.files.set(f.group+'/cpu.stat',stat(50)); assert.equal(mysqlCpuDelta(before,f.sample()).reason,'counter-reset-or-quota-change')
 f.files.set(f.p+'/stat',proc(76)); assert.equal(f.sample().reason,'process-replaced')
 assert.equal(parseCpuStat('usage_usec 9'),null)
 assert.equal(fake({read:()=> '4:cpu:/docker'}).sample().status,'unsupported')
 assert.equal(fake({resolve:p=>p.endsWith('/qa/mysql')?'/other/private':p}).sample().reason,'unsafe-cgroup-path')
})
test('validates service provenance before opening proc and stays gated',()=>{
 assert.ok(approvedContainer(row,id))
 assert.equal(approvedContainer({...row,ports:[{HostIp:'0.0.0.0',HostPort:'3306'}]},id),false)
 assert.equal(approvedContainer({...row,image:'mysql:latest'},id),false)
 assert.equal(fake({env:{...env,PACKET_LOAD_QA_PROFILE:'matched10'},inspect:()=>{throw Error('must not inspect')}}).sample().reason,'disabled')
 assert.equal(fake({inspect:()=>({...row,id:'b'.repeat(64)})}).sample().reason,'unverified-container')
})
