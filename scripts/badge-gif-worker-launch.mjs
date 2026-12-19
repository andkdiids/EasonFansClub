import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, join } from 'node:path'
import { spawn } from 'node:child_process'
import { pathToFileURL } from 'node:url'

const digest=/^[a-f0-9]{40}$/
const bucketPattern=/^[a-z0-9-]+-\d+$/
const regionPattern=/^[a-z]+-[a-z0-9-]+$/
const required=(env,key)=>{const v=env[key]?.trim();if(!v)throw Error('missing '+key);return v}
const absolute=(env,key)=>{const x=required(env,key);if(!isAbsolute(x))throw Error('invalid '+key);return x}

export function resolveBadgeGifEnvironment(source) {
  if (source.ECFC_BADGE_GIF_SERVICE_OPT_IN !== '1') return null
  const role=required(source,'ECFC_BADGE_GIF_DATABASE_ROLE')
  const db = new URL(required(source,'ECFC_BADGE_GIF_DATABASE_URL'))
  if(!/^ecfc_badge_gif_worker_[a-z0-9_]+$/.test(role) || db.protocol!=='mysql:' || !db.hostname ||
    decodeURIComponent(db.username)!==role || !db.password || !db.pathname.slice(1) ||
    db.searchParams.getAll('connection_limit').length!==1 || !['1','2'].includes(db.searchParams.get('connection_limit')) ||
    db.hash || [...db.searchParams.keys()].some(k=>!['connection_limit','pool_timeout','sslaccept','sslcert','sslidentity','sslpassword'].includes(k)))
      throw Error('Dedicated GIF database role or pool unavailable')
  const privateBucket=required(source,'ECFC_BADGE_GIF_PRIVATE_BUCKET')
  const posterBucket=required(source,'ECFC_BADGE_GIF_POSTER_BUCKET')
  if(!bucketPattern.test(privateBucket) || !bucketPattern.test(posterBucket) || privateBucket===posterBucket ||
    [source.COS_BUCKET,source.TENCENT_COS_BUCKET,'ecfc-1306412725'].includes(privateBucket)) throw Error('Dedicated GIF object scope unavailable')
  const privateRegion=required(source,'ECFC_BADGE_GIF_PRIVATE_REGION')
  const posterRegion=required(source,'ECFC_BADGE_GIF_POSTER_REGION')
  if(!regionPattern.test(privateRegion)||!regionPattern.test(posterRegion))throw Error('Invalid object region')
  const expectedSha=required(source,'ECFC_BADGE_GIF_EXPECTED_SHA')
  if(!digest.test(expectedSha)) throw Error('Invalid expected Git SHA')
  const releaseDir=absolute(source,'ECFC_BADGE_GIF_RELEASE_ROOT')
  const hold=absolute(source,'ECFC_BADGE_GIF_MAINTENANCE_HOLD')
  const temp=absolute(source,'ECFC_BADGE_GIF_TMPDIR')
  const gifsicle=absolute(source,'ECFC_BADGE_GIF_GIFSICLE')
  // Child receives an allowlist, never the Web environment or its .env.
  const env={
    PATH:'/usr/bin:/bin',NODE_ENV:'production',DOTENV_CONFIG_PATH:'/dev/null',
    BADGE_GIF_WORKER_ENABLED:'1',DEPLOY_SHA:expectedSha,DATABASE_URL:db.href,
    DEPLOY_DB_MAINTENANCE_HOLD_FILE:hold,TMPDIR:temp,BADGE_GIF_GIFSICLE_PATH:gifsicle,
    BADGE_GIF_PRIVATE_COS_BUCKET:privateBucket,BADGE_GIF_PRIVATE_COS_REGION:privateRegion,
    BADGE_GIF_PRIVATE_COS_SECRET_ID:required(source,'ECFC_BADGE_GIF_PRIVATE_SECRET_ID'),
    BADGE_GIF_PRIVATE_COS_SECRET_KEY:required(source,'ECFC_BADGE_GIF_PRIVATE_SECRET_KEY'),
    TENCENT_COS_BUCKET:posterBucket,TENCENT_COS_REGION:posterRegion,
    TENCENT_COS_SECRET_ID:required(source,'ECFC_BADGE_GIF_POSTER_SECRET_ID'),
    TENCENT_COS_SECRET_KEY:required(source,'ECFC_BADGE_GIF_POSTER_SECRET_KEY'),
    ...(source.ECFC_BADGE_GIF_PRIVATE_TOKEN?{BADGE_GIF_PRIVATE_COS_TOKEN:source.ECFC_BADGE_GIF_PRIVATE_TOKEN}:{}),
    ...(source.ECFC_BADGE_GIF_POSTER_TOKEN?{TENCENT_COS_SESSION_TOKEN:source.ECFC_BADGE_GIF_POSTER_TOKEN}:{}),
  }
  if(env.TENCENT_COS_SECRET_ID===env.BADGE_GIF_PRIVATE_COS_SECRET_ID)
    throw Error('Independent object principals required')
  return {releaseDir,hold,temp,gifsicle,expectedSha,env}
}

function checkRelease(cfg){
  if(realpathSync(cfg.releaseDir)!==cfg.releaseDir)throw Error('Immutable explicit release path required')
  // Provision only from successful trusted release metadata, never as a way to mask a SHA mismatch.
  const stamp=join(cfg.releaseDir,'.ecfc-release-sha')
  const meta=lstatSync(stamp)
  if(!meta.isFile()||meta.size>64||readFileSync(stamp,'utf8').trim()!==cfg.expectedSha)throw Error('Exact release evidence missing')
  if(!lstatSync(cfg.temp).isDirectory())throw Error('Dedicated runtime scratch required')
  if(!lstatSync(dirname(cfg.hold)).isDirectory())throw Error('Deployment hold parent unavailable')
  realpathSync(cfg.gifsicle)
}
function start(){
 let cfg
 try{cfg=resolveBadgeGifEnvironment(process.env);if(!cfg)return;checkRelease(cfg)}
 catch{console.error('BADGE_GIF_SERVICE_PRECHECK_FAILED');process.exitCode=78;return}
 if(process.argv.includes('--check')){console.log('BADGE_GIF_SERVICE_PRECHECK_OK '+cfg.expectedSha);return}
 const child=spawn(process.execPath,[join(cfg.releaseDir,'node_modules/tsx/dist/cli.mjs'),join(cfg.releaseDir,'scripts/badge-gif-worker.ts')],{cwd:cfg.releaseDir,env:cfg.env,stdio:'inherit',shell:false})
 for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>child.kill(signal))
 child.on('error',()=>{console.error('BADGE_GIF_SERVICE_SPAWN_FAILED');process.exitCode=1})
 child.on('exit',(code,signal)=>{process.exitCode=code??(signal==='SIGTERM'||signal==='SIGINT'?0:1)})
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)start()
