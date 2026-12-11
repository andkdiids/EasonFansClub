import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { certifyShunFloorPlan } from '../scripts/shun-floor-install-offline.mjs'

const protocol = 'ECFC_SHUN_ESCROW_HOLD_V1'
const review = { protected: 'a'.repeat(40), b1: 'b'.repeat(40), b2: 'c'.repeat(40),
  matrixRun: '123456789', matrixDigest: 'd'.repeat(64), schemaDigest: 'e'.repeat(64) }
const proof = () => ({ protected: review.protected, schemaDigest: review.schemaDigest, protocol, dark:true,
  b1:{ sha:review.b1, protocol }, b2:{sha:review.b2, protocol, runningWeb:true, runningWorker:true },
  matrix:{run:review.matrixRun,digest:review.matrixDigest,b1:review.b1,b2:review.b2,
    checks:{recovery_b2_to_b1:'PASS',below_floor_denial:'PASS',pending_hold_restart:'PASS',dormant_wallet:'PASS'}} })

test('floor pair requires the exact reviewed protocol, schema, old/new artifact and dark restart/rollback matrix', () => {
  const expected = ['ECFC_SHUN_ESCROW_FLOOR_V1',review.b1,review.b2,''].join('\n')
  assert.equal(String(certifyShunFloorPlan(review, proof())), expected)
  for (const evidence of [
    {...proof(),protected:'f'.repeat(40)}, {...proof(),dark:false}, {...proof(),schemaDigest:'f'.repeat(64)},
    {...proof(),b1:{...proof().b1,protocol:'old'}}, {...proof(),b2:{...proof().b2,runningWorker:false}},
    {...proof(),matrix:{...proof().matrix,checks:{...proof().matrix.checks,pending_hold_restart:'SKIP'}}},
    {...proof(),matrix:{...proof().matrix,digest:'f'.repeat(64)}},
  ]) assert.throws(() => certifyShunFloorPlan(review, evidence), /FLOOR_EVIDENCE_UNVERIFIED/)
  assert.throws(() => certifyShunFloorPlan({},proof()), /FLOOR_REVIEW_UNVERIFIED/)
  assert.throws(() => certifyShunFloorPlan({...review,b1:review.b2},proof()), /FLOOR_REVIEW_UNVERIFIED/)
})
test('under Linux flock only the approved pair installs once; live/candidate/floor symlinks fail before writing', {skip:process.platform!=='linux'}, () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ecfc-shun-offline-floor-'))
  try {
    const shared=path.join(root,'shared'), releases=path.join(root,'releases')
    const b1=path.join(releases,'one'), b2=path.join(releases,'two'), floor=path.join(shared,'.shun-rollback-floor-v1')
    for(const p of [b1,b2,shared]) fs.mkdirSync(p,{recursive:true})
    fs.writeFileSync(path.join(root,'.deploy.lock'),'')
    fs.writeFileSync(path.join(b1,'.deployed-sha'),review.b1+'\n')
    fs.writeFileSync(path.join(b2,'.deployed-sha'),review.b2+'\n')
    fs.symlinkSync(b2,path.join(root,'current'))
    fs.writeFileSync(path.join(b2,'.rollback-target'),b1+'\n'+review.b1+'\n')
    const ms = new URL('../scripts/shun-floor-install-offline.mjs', import.meta.url).href
    const program='import {installShunFloorLocked} from '+JSON.stringify(ms)+';'
      +'const appDir=process.argv[1], review='+JSON.stringify(review)+', proof='+JSON.stringify(proof())+';'
      +'try{console.log(installShunFloorLocked({appDir,fd:9,review,attest:({b1,b2})=>({...proof,b1:{...proof.b1,releasePath:b1},b2:{...proof.b2,releasePath:b2}})}))}catch(e){console.error(e.message);process.exitCode=1}'
    const launch=()=>spawnSync('bash',['-c','set -euo pipefail; exec 9<>"$1/.deploy.lock"; flock -n 9; exec "$2" --input-type=module -e "$3" "$1"','fixture',root,process.execPath,program],{encoding:'utf8'})
    const exact = String(certifyShunFloorPlan(review,proof()))
    const absent=()=>assert.equal(fs.lstatSync(floor,{throwIfNoEntry:false}),undefined)
    const alias=path.join(releases,'alias')
    fs.symlinkSync(b1,alias)
    fs.writeFileSync(path.join(b2,'.rollback-target'),alias+'\n'+review.b1+'\n')
    assert.equal(launch().status,1);absent()
    fs.writeFileSync(path.join(b2,'.rollback-target'),b1+'\n'+review.b1+'\n')
    fs.symlinkSync('absent',floor)
    assert.equal(launch().status,1)
    assert.equal(fs.readlinkSync(floor),'absent')
    fs.unlinkSync(floor)
    const written=launch()
    assert.equal(written.status,0,written.stderr)
    assert.equal(written.stdout.trim(),'INSTALLED')
    assert.equal(fs.readFileSync(floor,'utf8'),exact)
    assert.equal(launch().stdout.trim(),'UNCHANGED')
    fs.appendFileSync(floor,'f'.repeat(40)+'\n')
    assert.equal(launch().status,1)
    assert.equal(fs.readFileSync(floor,'utf8'),exact+'f'.repeat(40)+'\n')

    // Exercise the existing terminal switch in the isolated host shape, not PM2.
    fs.writeFileSync(floor,exact)
    const switchTo=target=>spawnSync('bash',['-c',[
      'set -euo pipefail',
      'source scripts/deploy-safety.sh',
      'exec 9<>"$1/.deploy.lock"; flock -n 9',
      'deploy_shun_release_floor_allows "$1" compatible "$4"',
      'verify(){ [[ "$(readlink -f "$1")" == "$2" ]]; }',
      'verifier(){ verify "$CURRENT" "$DEST"; }',
      'CURRENT="$1/current"; DEST="$3"',
      'deploy_rollback_if_owned "$2" "$3" "$CURRENT" "$1/releases" "$4" verifier',
    ].join('\n'),'fixture',root,b2,b1,target],{encoding:'utf8'})
    assert.notEqual(switchTo('f'.repeat(40)).status,0)
    assert.equal(fs.realpathSync(path.join(root,'current')),b2)
    const rollback=switchTo(review.b1)
    assert.equal(rollback.status,0,rollback.stderr)
    assert.equal(fs.realpathSync(path.join(root,'current')),b1)
  } finally {fs.rmSync(root,{recursive:true,force:true})}
})
