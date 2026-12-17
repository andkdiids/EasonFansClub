import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
const preload=new URL('./packet-qa-phase-preloader.mjs',import.meta.url).href
const local='mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'
function run(env) {
  const result=spawnSync(process.execPath,['--import',preload,'-e','setTimeout(()=>{},420)'],{encoding:'utf8',timeout:4000,env:{...process.env,...env}})
  assert.equal(result.status,0,result.stderr)
  return result.stdout.trim().split('\n').filter(Boolean).map(line=>JSON.parse(line))
}
test('phase preloader is silent unless exact disposable DB and explicit QA role match',()=>{
  const env={PACKET_LOAD_QA_ACK:'disposable-local-database', PACKET_LOAD_QA_PHASES:'1',
    PACKET_LOAD_QA_DATABASE_URL:local,DATABASE_URL:local+'?connection_limit=8',PACKET_LOAD_QA_PHASE_ROLE:'web'}
  assert.deepEqual(run({...env,PACKET_LOAD_QA_PHASES:'0'}),[])
  assert.deepEqual(run({...env,DATABASE_URL:'mysql://example.invalid/anything'}),[])
  assert.deepEqual(run({...env,PACKET_LOAD_QA_PHASE_ROLE:'unknown'}),[])
  const [sample]=run(env)
  assert.equal(sample.phase,'qa-process-window')
  assert.equal(sample.role,'web')
  assert.ok(sample.endMs>sample.startMs && sample.count>0)
  assert.ok(sample.loopP99Ms>0 && sample.cpuMicros>=0)
  assert.ok(sample.eventLoopUtilization>=0 && sample.eventLoopUtilization<=1)
})
