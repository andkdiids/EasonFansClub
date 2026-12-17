import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseQaWaitMarker, routeWaitStages, startQaRouteWait } from '../../lib/qa-route-wait.mjs'
import { matchedProbeSlots, matchedWaveCount } from './packet-qa-matched-window.mjs'
import { validCoverage } from './packet-qa-verify-route-wait.mjs'
import { appWaitFile } from './packet-qa-route-wait-preloader.mjs'

const rows = () => Array.from({length:matchedWaveCount},(_,i)=>i+1).flatMap(wave=>['idle','mixed'].flatMap(phase=>
  matchedProbeSlots.map(slot=>{
    const route=slot%2 ? 'forum' : 'notifications'
    const totalMs=routeWaitStages[route].length
    return {wave,phase,slot,route,startEpochMs:1700000000000,totalMs,stageMs:Array(totalMs).fill(1)}
  })))
test('full bounded schedule passes; coverage may not omit any slot or substitute a duplicate',()=>{
  const records = rows(), valid={schema:2,overflow:false,records}
  assert.equal(records.length,520)
  assert.equal(validCoverage(valid,true),true)
  assert.equal(validCoverage({...valid,records:records.slice(1)},true),false)
  assert.equal(validCoverage({...valid,records:[records[1],...records.slice(1)]},true),false)
  assert.equal(validCoverage({...valid,overflow:true},true),false)
  assert.equal(validCoverage({...valid,records:[{...records[0],uid:'private'},...records.slice(1)]},true),false)
  assert.equal(validCoverage({...valid,records:[{...records[0],phase:'invalid'},...records.slice(1)]},true),false)
  assert.equal(validCoverage({...valid,schema:1},true),false)
})
test('only bounded parity-correct slots are marked; default-off never reads headers',()=>{
  assert.equal(startQaRouteWait({get headers(){throw Error('no read')}},'forum'),undefined)
  assert.deepEqual(parseQaWaitMarker('20:mixed:15','forum'),{wave:20,phase:'mixed',slot:15})
  assert.deepEqual(parseQaWaitMarker('1:idle:4','notifications'),{wave:1,phase:'idle',slot:4})
  for (const bad of ['1:idle:4','1:idle:17','1:idle:004','0:idle:5','21:idle:5','1:other:5','1:idle:5:user-id']) {
    assert.equal(parseQaWaitMarker(bad,'forum'),null)
  }
})
test('arm quota/path/auth fixture gate is preserved and matched workflow remains manual-only',()=>{
  const url='mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'
  const env={PACKET_LOAD_QA_ACK:'disposable-local-database',PACKET_LOAD_QA_PHASE_ROLE:'web',PACKET_LOAD_QA_APP_WAIT:'1',
    PACKET_LOAD_QA_PROFILE:'matched10',PACKET_LOAD_QA_REAL_EDGE_PORT:'8081',PACKET_LOAD_QA_DATABASE_URL:url,
    DATABASE_URL:url+'?connection_limit=12&pool_timeout=2',RUNNER_TEMP:'/tmp/a',PACKET_LOAD_QA_APP_WAIT_FILE:'/tmp/a/packet-qa-phase-samples/baseline-app-wait.json'}
  if(process.platform==='linux')assert.equal(appWaitFile(env,'linux'),env.PACKET_LOAD_QA_APP_WAIT_FILE)
  assert.equal(appWaitFile({...env,PACKET_LOAD_QA_APP_WAIT:'0'},'linux'),null)
  assert.equal(appWaitFile({...env,DATABASE_URL:url+'?connection_limit=8&pool_timeout=2'},'linux'),null)
  const workflow=readFileSync(new URL('../../.github/workflows/packet-linux-mixed-qa.yml',import.meta.url),'utf8')
  assert.match(workflow,/app_wait_sampling:[\s\S]{0,150}default: false/)
  assert.match(workflow,/PACKET_LOAD_QA_APP_WAIT:.*workflow_dispatch.*matched10.*inputs.app_wait_sampling/)
})
