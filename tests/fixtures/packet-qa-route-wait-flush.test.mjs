import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, writeFileSync, rmSync, rmdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { routeWaitStages } from '../../lib/qa-route-wait.mjs'

const verifier=fileURLToPath(new URL('./packet-qa-verify-route-wait.mjs',import.meta.url))
test('wrapper validates live before teardown and propagates failure before final exit',()=>{
  const launcher=readFileSync(new URL('./packet-hosted-linux-qa.sh',import.meta.url),'utf8')
  const cleanup=launcher.slice(launcher.indexOf('cleanup() {'),launcher.indexOf('trap cleanup EXIT'))
  assert.doesNotMatch(cleanup,/USR2|verify-route-wait|result=/)
  const arm=launcher.slice(launcher.indexOf('for mode in'))
  const flush=arm.indexOf('kill -USR2 "$main_pid"')
  const check=arm.indexOf('node tests/fixtures/packet-qa-verify-route-wait.mjs "$app_wait_file" || result=1')
  const shut=arm.indexOf('kill "$main_pid"')
  assert.ok(flush>=0 && check>flush && shut>check && arm.indexOf('exit "$result"')>shut)
  assert.match(arm,/if ! kill -USR2[^\n]+\n[^\n]+flush-signal-failed[^\n]+\n\s+result=1/)
})
test('artifact absence has an explicit nonzero verdict, never a zero or valid sample',()=>{
  const dir=mkdtempSync(join(tmpdir(),'ecfc-route-wait-'))
  try {
    const f=join(dir,'fixture.json')
    const run=()=>spawnSync(process.execPath,[verifier,f],{encoding:'utf8'})
    const missing=run()
    assert.equal(missing.status,1)
    assert.deepEqual(JSON.parse(missing.stdout),{phase:'qa-route-wait-preflight',status:'unsupported',reason:'artifact-not-written',routes:null})
    writeFileSync(f,JSON.stringify({schema:1,overflow:false,records:Object.entries(routeWaitStages).map(([route, stages])=>
      ({route,startEpochMs:1700000000000,totalMs:stages.length,stageMs:stages.map(()=>1)}))}))
    const present=run()
    assert.equal(present.status,0)
    assert.equal(JSON.parse(present.stdout).status,'observed')
  } finally { rmSync(join(dir,'fixture.json'),{force:true}); rmdirSync(dir) }
})
