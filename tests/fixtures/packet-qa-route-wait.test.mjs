import test from 'node:test'
import assert from 'node:assert/strict'
import { startQaRouteWait, routeWaitStages } from '../../lib/qa-route-wait.mjs'
import { appWaitFile } from './packet-qa-route-wait-preloader.mjs'
import { validCoverage } from './packet-qa-verify-route-wait.mjs'

const key = Symbol.for('ecfc.disposable.qa-route-wait')
test('normal request does not inspect headers or record timings',()=>{
  assert.equal(startQaRouteWait({get headers(){throw Error('must not read')}},'forum'),undefined)
})
test('strict marker and complete fixed stages emit exactly sanitized envelope',()=>{
  const rows=[]
  globalThis[key]=row=>rows.push(row)
  try {
    assert.equal(startQaRouteWait(new Request('https://example.test/private-foo',{headers:{'x-qa-route-wait':'control-uid-1'}}),'forum'),undefined)
    for (const [route,stages] of Object.entries(routeWaitStages)) {
      const timer=startQaRouteWait(new Request('https://example.test/private-foo',{headers:{
        'x-qa-route-wait':'control',cookie:'private-foo',authorization:'Bearer private-foo',
      }}),route)
      for(const phase of stages) timer.mark(phase)
      timer.finish()
    }
    const artifact={schema:1,overflow:false,records:rows}
    assert.ok(validCoverage(artifact))
    assert.doesNotMatch(JSON.stringify(artifact),/private-foo|Bearer|cookie|query/i)
    assert.equal(validCoverage({...artifact,records:[rows[0],rows[0]]}),false)
    assert.equal(validCoverage({...artifact,records:[{...rows[0],raw:'leak'},rows[1]]}),false)
    assert.equal(validCoverage({...artifact,overflow:true}),false)
    assert.equal(validCoverage({...artifact,records:[{...rows[0],stageMs:[]},rows[1]]}),false)
  } finally { delete globalThis[key] }
})
test('preloader requires explicit disposable Linux fixture and bounded fixed output path',()=>{
  const url='mysql://root:packet-hosted-disposable@127.0.0.1:3306/redemption_packet_load_qa'
  const env={PACKET_LOAD_QA_APP_WAIT:'1',PACKET_LOAD_QA_PROFILE:'app-wait-preflight',PACKET_LOAD_QA_PHASE_ROLE:'web',
    PACKET_LOAD_QA_ACK:'disposable-local-database',PACKET_LOAD_QA_DATABASE_URL:url,DATABASE_URL:url+'?connection_limit=8&pool_timeout=2',
    RUNNER_TEMP:'/tmp/isolated',PACKET_LOAD_QA_APP_WAIT_FILE:'/tmp/isolated/packet-qa-phase-samples/split-app-wait.json'}
  assert.equal(appWaitFile(env,'win32'),null)
  assert.equal(appWaitFile({...env,PACKET_LOAD_QA_PROFILE:'matched10'},'linux'),null)
  assert.equal(appWaitFile({...env,DATABASE_URL:'mysql://external.invalid'},'linux'),null)
  assert.equal(appWaitFile({...env,PACKET_LOAD_QA_APP_WAIT_FILE:'/tmp/unsafe'},'linux'),null)
  // Windows unit harness maps resolve() through its native POSIX-incompatible path.
  if(process.platform==='linux')assert.equal(appWaitFile(env,'linux'),env.PACKET_LOAD_QA_APP_WAIT_FILE)
})
