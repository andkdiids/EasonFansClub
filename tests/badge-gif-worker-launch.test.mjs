import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve as localPath } from 'node:path'
import { fileURLToPath } from 'node:url'
import {resolveBadgeGifEnvironment as resolve} from '../scripts/badge-gif-worker-launch.mjs'
assert.equal(resolve({DATABASE_URL:'UNUSED',TENCENT_COS_BUCKET:'UNUSED'}),null)
const c={
 ECFC_BADGE_GIF_SERVICE_OPT_IN:'1',ECFC_BADGE_GIF_DATABASE_ROLE:'ecfc_badge_gif_worker_qa',
 ECFC_BADGE_GIF_DATABASE_URL:'mysql://ecfc_badge_gif_worker_qa:fixture@127.0.0.1/fixture?connection_limit=2',
 ECFC_BADGE_GIF_POSTER_BUCKET:'ecfc-poster-qa-123',
 ECFC_BADGE_GIF_POSTER_REGION:'ap-guangzhou',
 ECFC_BADGE_GIF_POSTER_SECRET_ID:'fixture-poster',
 ECFC_BADGE_GIF_POSTER_SECRET_KEY:'fixture-secret-2',
 ECFC_BADGE_GIF_EXPECTED_SHA:'1'.repeat(40),ECFC_BADGE_GIF_RELEASE_ROOT:localPath('/release'),
 ECFC_BADGE_GIF_MAINTENANCE_HOLD:localPath('/shared/hold'),ECFC_BADGE_GIF_TMPDIR:localPath('/tmp/gif'),
 ECFC_BADGE_GIF_SOURCE_DIR:localPath('/var/lib/ecfc-badge-gif/source'),
 ECFC_BADGE_GIF_GIFSICLE:localPath('/bin/gifsicle'),DATABASE_URL:'contaminating-Web-DB',
 TENCENT_COS_BUCKET:'contaminating-Web-poster',TENCENT_COS_SECRET_ID:'contaminating-Web-token',OTHER_SECRET:'never-passed'
}
const v=resolve(c)
assert.notEqual(v.env.DATABASE_URL,c.DATABASE_URL)
assert.equal(v.env.DOTENV_CONFIG_PATH,'/dev/null')
assert.equal(v.env.BADGE_GIF_ADMIN_UPLOAD_ENABLED,undefined)
assert.equal(v.env.BADGE_GIF_DETAIL_ENABLED,undefined)
assert.equal(v.env.OTHER_SECRET,undefined)
assert.equal(v.env.TENCENT_COS_BUCKET,c.ECFC_BADGE_GIF_POSTER_BUCKET)
assert.equal(v.env.TENCENT_COS_SECRET_ID,c.ECFC_BADGE_GIF_POSTER_SECRET_ID)
for (const edit of [
 {ECFC_BADGE_GIF_DATABASE_URL:undefined},
 {ECFC_BADGE_GIF_DATABASE_URL:c.ECFC_BADGE_GIF_DATABASE_URL.replace('connection_limit=2','connection_limit=5')},
 {ECFC_BADGE_GIF_DATABASE_ROLE:'easonfansclub'},
 {ECFC_BADGE_GIF_SOURCE_DIR:undefined},
 {ECFC_BADGE_GIF_PRIVATE_BUCKET:'legacy-private-123'},
 {BADGE_GIF_PRIVATE_COS_SECRET_ID:'legacy-fixture-only'},
 {ECFC_BADGE_GIF_EXPECTED_SHA:'main'},
 {ECFC_BADGE_GIF_TMPDIR:'relative'},
])assert.throws(()=>resolve({...c,...edit}))
const launch=fileURLToPath(new URL('../scripts/badge-gif-worker-launch.mjs',import.meta.url))
const off=spawnSync(process.execPath,[launch],{env:{...process.env,ECFC_BADGE_GIF_SERVICE_OPT_IN:'0'},encoding:'utf8'})
assert.equal(off.status,0)
assert.equal(off.stdout,'')
assert.equal(off.stderr,'')
const noArtifact=spawnSync(process.execPath,[launch,'--check'],{env:{...process.env,...c},encoding:'utf8'})
assert.equal(noArtifact.status,78)
assert.match(noArtifact.stderr,/^BADGE_GIF_SERVICE_PRECHECK_FAILED\s*$/)
const fixture=realpathSync(mkdtempSync(join(tmpdir(),'ecfc-gif-launch-test-')))
try{
  const scratch=join(fixture,'scratch');mkdirSync(scratch)
  const sources=join(fixture,'sources');mkdirSync(sources)
  const stage={...process.env,...c,ECFC_BADGE_GIF_RELEASE_ROOT:fixture,
    ECFC_BADGE_GIF_MAINTENANCE_HOLD:join(fixture,'hold'),ECFC_BADGE_GIF_TMPDIR:scratch,ECFC_BADGE_GIF_SOURCE_DIR:sources,
    ECFC_BADGE_GIF_GIFSICLE:process.execPath}
  const check=()=>spawnSync(process.execPath,[launch,'--check'],{env:stage,encoding:'utf8'})
  writeFileSync(join(fixture,'.ecfc-release-sha'),c.ECFC_BADGE_GIF_EXPECTED_SHA+'\n')
  assert.equal(check().status,78)
  writeFileSync(join(fixture,'.deployed-sha'),'2'.repeat(40)+'\n')
  assert.equal(check().status,78)
  writeFileSync(join(fixture,'.deployed-sha'),c.ECFC_BADGE_GIF_EXPECTED_SHA+'\n')
  const accepted=check()
  assert.equal(accepted.status,0)
  assert.match(accepted.stdout,/^BADGE_GIF_SERVICE_PRECHECK_OK /)
}finally{
  for(const name of ['.ecfc-release-sha','.deployed-sha']){
    const p=join(fixture,name);if(existsSync(p))unlinkSync(p)
  }
  const scratch=join(fixture,'scratch');if(existsSync(scratch))rmdirSync(scratch)
  const sources=join(fixture,'sources');if(existsSync(sources))rmdirSync(sources)
  rmdirSync(fixture)
}
console.log('PASS: default safe, contamination scrubbed, 8 invalid configurations fail closed')
