import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawnSync } from 'node:child_process'
import { certifyShunFloorPlan, certifyShunSuccessorPlan, verifyShunLiveProcessPair } from '../scripts/shun-floor-install-offline.mjs'

test('live pair proof checks distinct online processes and their actual cwd', () => {
  const active = path.resolve('served-release')
  const sha = 'a'.repeat(40)
  const rows = ['easonfansclub', 'instagram-sync-worker'].map((name, i) => ({
    name, pid: 1000 + i, pm2_env: { status: 'online', DEPLOY_SHA: sha },
  }))
  assert.deepEqual(verifyShunLiveProcessPair(active, sha, rows, () => active), { runningWeb: true, runningWorker: true })
  assert.throws(() => verifyShunLiveProcessPair(active, sha, [rows[0]], () => active), /FLOOR_PROCESS_UNVERIFIED/)
  assert.throws(() => verifyShunLiveProcessPair(active, sha, [...rows, rows[1]], () => active), /FLOOR_PROCESS_UNVERIFIED/)
  assert.throws(() => verifyShunLiveProcessPair(active, sha, rows, pid => pid === 1000 ? active : path.resolve('old-release')), /FLOOR_PROCESS_UNVERIFIED/)
  assert.throws(() => verifyShunLiveProcessPair(active, sha, [rows[0], { ...rows[1], pm2_env: { ...rows[1].pm2_env, DEPLOY_SHA: 'b'.repeat(40) } }], () => active), /FLOOR_PROCESS_UNVERIFIED/)
})

const protocol = 'ECFC_SHUN_ESCROW_HOLD_V1'
const review = { protected: 'a'.repeat(40), b1: 'b'.repeat(40), b2: 'c'.repeat(40),
  matrixRun: '123456789', matrixDigest: 'd'.repeat(64), schemaDigest: 'e'.repeat(64) }
const proof = () => ({ protected: review.protected, schemaDigest: review.schemaDigest, protocol, dark:true,
  b1:{ sha:review.b1, protocol }, b2:{sha:review.b2, protocol, runningWeb:true, runningWorker:true },
  matrix:{run:review.matrixRun,digest:review.matrixDigest,b1:review.b1,b2:review.b2,
    checks:{recovery_b2_to_b1:'PASS',below_floor_denial:'PASS',pending_hold_restart:'PASS',dormant_wallet:'PASS'}} })


test('successor plan only appends an independently reviewed exact candidate and preserves recovery entries', () => {
  const installed = certifyShunFloorPlan(review, proof())
  const candidate = 'a'.repeat(40)
  const next = { protected: candidate, running: review.b2, candidate, schemaDigest: review.schemaDigest,
    matrixRun: review.matrixRun, matrixDigest: review.matrixDigest }
  const evidence = { protocol, protected: candidate, running: next.running, candidate,
    schemaDigest: review.schemaDigest, matrix: { ...proof().matrix, running: next.running, candidate } }
  const result = certifyShunSuccessorPlan(installed, next, evidence)
  assert.deepEqual(result.toString().split('\n'), ['ECFC_SHUN_ESCROW_FLOOR_V1', review.b1, review.b2, candidate, ''])
  assert.deepEqual(certifyShunSuccessorPlan(result, next, evidence), result)
  assert.throws(() => certifyShunSuccessorPlan(Buffer.from(''), next, evidence), /FLOOR_RECORD_UNVERIFIED/)
  assert.throws(() => certifyShunSuccessorPlan(Buffer.concat([installed, Buffer.from(review.b1 + '\n')]), next, evidence), /FLOOR_RECORD_UNVERIFIED/)
  assert.throws(() => certifyShunSuccessorPlan(installed, { ...next, running: '9'.repeat(40) }, evidence), /FLOOR_REVIEW_UNVERIFIED/)
  assert.throws(() => certifyShunSuccessorPlan(installed, { ...next, protected: review.b2 }, evidence), /FLOOR_REVIEW_UNVERIFIED/)
  assert.throws(() => certifyShunSuccessorPlan(installed, next, { ...evidence, schemaDigest: 'f'.repeat(64) }), /FLOOR_EVIDENCE_UNVERIFIED/)
  assert.throws(() => certifyShunSuccessorPlan(installed, next, { ...evidence,
    matrix: { ...evidence.matrix, checks: { ...evidence.matrix.checks, pending_hold_restart: 'SKIP' } } }), /FLOOR_EVIDENCE_UNVERIFIED/)
})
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


    fs.writeFileSync(floor,exact)
    fs.writeFileSync(path.join(b2,'.shun-pack-servicing'),'shun-pack-servicing-v1 '+review.b2+'\n')
    const candidate = 'a'.repeat(40)
    const next = { protected: candidate, running: review.b2, candidate, schemaDigest: review.schemaDigest,
      matrixRun: review.matrixRun, matrixDigest: review.matrixDigest }
    const evidence = { protocol, protected: candidate, running: next.running, candidate, schemaDigest: review.schemaDigest,
      matrix: { ...proof().matrix, running: next.running, candidate }, runningRelease:b2 }
    const runSuccessor = proofData => {
      const code='import {extendShunFloorLocked} from '+JSON.stringify(ms)+';'
        +'console.log(extendShunFloorLocked({appDir:process.argv[1],fd:9,review:'+JSON.stringify(next)
        +',attest:()=>('+JSON.stringify(proofData)+')}))'
      return spawnSync('bash',['-c','set -euo pipefail; exec 9<>"$1/.deploy.lock"; flock -n 9; exec "$2" --input-type=module -e "$3" "$1"',
        'fixture',root,process.execPath,code],{encoding:'utf8'})
    }
    assert.equal(runSuccessor({...evidence,runningRelease:b1}).status,1)
    assert.equal(fs.readFileSync(floor,'utf8'),exact)
    assert.equal(runSuccessor(evidence).stdout.trim(),'EXTENDED')
    assert.equal(fs.readFileSync(floor,'utf8'),exact+candidate+'\n')
    assert.equal(runSuccessor(evidence).stdout.trim(),'UNCHANGED')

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


test('host observation uses exact active and rollback artifacts and never issues permits', { skip: process.platform !== 'linux' }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ecfc-shun-host-proof-'))
  try {
    const shared = path.join(root, 'shared'), previous = path.join(root, 'releases', 'one')
    const active = path.join(root, 'releases', 'two'), activeLink = path.join(root, 'current')
    for (const folder of [shared, path.join(root, 'repo'), path.join(previous, 'prisma'), path.join(active, 'prisma')])
      fs.mkdirSync(folder, { recursive: true })
    const schema = 'fixture schema bytes\n'
    fs.writeFileSync(path.join(root, '.deploy.lock'), '')
    for (const [dir, sha] of [[previous, review.b1], [active, review.b2]]) {
      fs.writeFileSync(path.join(dir, '.deployed-sha'), sha + '\n')
      fs.writeFileSync(path.join(dir, '.shun-pack-servicing'), 'shun-pack-servicing-v1 ' + sha + '\n')
      fs.writeFileSync(path.join(dir, 'prisma', 'schema.prisma'), schema)
    }
    fs.writeFileSync(path.join(shared, '.env'), '')
    fs.symlinkSync(path.join(shared, '.env'), path.join(active, '.env'))
    fs.symlinkSync(active, activeLink)
    fs.writeFileSync(path.join(active, '.rollback-target'), previous + '\n' + review.b1 + '\n')
    const source = new URL('../scripts/shun-floor-install-offline.mjs', import.meta.url).href
    const code = 'import {observeInitialShunFloorHost} from '+JSON.stringify(source)+';'
      +"import {createHash} from 'node:crypto';"
      +'const [appDir,worker1,worker2,variant]=process.argv.slice(1), review='+JSON.stringify(review)+';'
      +'review.schemaDigest=createHash("sha256").update('+JSON.stringify(schema)+').digest("hex");'
      +'const run=(command,args,options)=>{'
      +'if(command==="git")return review.protected+"\\trefs/heads/main\\n";'
      +'if(command==="pnpm") {if(options.env.DATABASE_URL) throw Error("unsafe");'
      +'return variant==="db"?"SHUN_PACK_DARK=SOLE_REVIEWED_B_PENDING\\n":"SHUN_PACK_DARK=ALL_REVIEWED_B_APPLIED\\n";}'
      +'if(command==="pm2") return JSON.stringify(["easonfansclub","instagram-sync-worker"].map((name,i)=>'
      +'({name,pid:i?(variant==="worker"?process.pid:Number(worker2)):Number(worker1),pm2_env:{status:"online",DEPLOY_SHA:review.b2}})));'
      +'throw Error("unexpected");};'
      +'console.log(JSON.stringify(observeInitialShunFloorHost({appDir,fd:9,review,run})));'
    const launch = variant => spawnSync('bash',['-c',[
      'set -euo pipefail',
      'exec 9<>"$1/.deploy.lock"; flock -n 9',
      '(cd "$2"; exec sleep 15) & one=$!',
      '(cd "$2"; exec sleep 15) & two=$!',
      'trap \'kill "$one" "$two" 2>/dev/null || true; wait "$one" "$two" 2>/dev/null || true\' EXIT',
      'DATABASE_URL=sentinel "$3" --input-type=module -e "$4" "$1" "$one" "$two" "$5"',
    ].join('\n'),'fixture',root,active,process.execPath,code,variant],{encoding:'utf8',timeout:12000})
    const matched=launch('good')
    assert.equal(matched.status,0,matched.stderr)
    assert.equal(JSON.parse(matched.stdout).b2.runningWorker,true)
    const db=launch('db')
    assert.equal(db.status,1)
    assert.match(db.stderr,/FLOOR_SCHEMA_UNVERIFIED/)
    const worker=launch('worker')
    assert.equal(worker.status,1)
    assert.match(worker.stderr,/FLOOR_PROCESS_UNVERIFIED/)
    assert.equal(fs.existsSync(path.join(shared,'.shun-rollback-floor-v1')),false)
    assert.equal(fs.existsSync(path.join(shared,'.shun-pack-launch-v1')),false)
  } finally { fs.rmSync(root,{recursive:true,force:true}) }
})
