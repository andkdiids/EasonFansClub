import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const require=createRequire(import.meta.url)
const read=file=>readFileSync(file,'utf8').replace(/\r\n/g,'\n')
const deploy=read('scripts/deploy-production-git.sh'),rollback=read('scripts/rollback-production-git.sh'),safety=read('scripts/deploy-safety.sh')
const bash=process.env.TEST_DEPLOY_BASH||'bash'
const web='easonfansclub',worker='instagram-sync-worker'
const mysql='mysql://fixture@127.0.0.1/isolated'
const fwd=value=>value.replaceAll('\\','/')
const shell=(command,args=[],env={})=>spawnSync(bash,['-c','source scripts/deploy-safety.sh; '+command,'test',...args],{env:{...process.env,...env},encoding:'utf8'})

for(const [key,feature,prefix,label] of [
  ['MATERIAL_REDEMPTION_POPUP_ENABLED','material_reminder','material','material reminder'],
  ['TOPIC_SUGGESTION_ENABLED','topic_suggestion','topic','topic suggestion'],
]) {
const helperName=suffix=>`deploy_${feature}_${suffix}`
const otherKey=key==='TOPIC_SUGGESTION_ENABLED'?'MATERIAL_REDEMPTION_POPUP_ENABLED':'TOPIC_SUGGESTION_ENABLED'

test(label+': release flag is Web-only, missing historical flag is OFF, and malformed flags fail closed',()=>{
  const {apps}=require('../ecosystem.config.js')
  assert.deepEqual(apps.map(a=>[a.name,a.env[key]]),[[web,'1'],[worker,'0']])
  const root=mkdtempSync(path.join(tmpdir(),'ecfc-material-flag-'))
  const config=path.join(root,'ecosystem.config.js')
  const check=(apps,name)=>{writeFileSync(config,'module.exports = '+JSON.stringify({apps}));return shell(`${helperName("flag")} "$1" "$2"`,[fwd(root),name])}
  try{
    const old=[{name:web,env:{OTHER:'unchanged'}},{name:worker}]
    assert.equal(check(old,web).stdout,'0');assert.equal(check(old,worker).stdout,'0')
    assert.equal(check(apps,web).stdout,'1');assert.equal(check(apps,worker).stdout,'0')
    for(const flag of ['true',1,null,'unexpected'])assert.notEqual(check([{name:web,env:{[key]:flag}}],web).status,0)
    assert.notEqual(check([{name:worker,env:{[key]:'1'}}],worker).status,0)
    assert.notEqual(check([{name:web},{name:web}],web).status,0)
  }finally{if(existsSync(config))unlinkSync(config);rmdirSync(root)}
  assert.notEqual(shell('deploy_web_feature_flag INVALID ./ easonfansclub').status,0)
  assert.ok(deploy.includes(`${prefix}_previous_flag="$(${helperName('flag')}`))
  assert.ok(deploy.indexOf(`First ${label} activation requires the exact protected skip-db release.`)<deploy.indexOf('log_step "4/8"'))
  assert.ok(deploy.includes(`${helperName('dark_live_matches')} || die`))
})

test(label+': actual first-activation preflight rejects full mode, stale CAS and non-dark processes',()=>{
  const start=deploy.indexOf(`${prefix}_previous_flag="$(${helperName('flag')}`)
  const end=deploy.indexOf(prefix==='topic'?'# Material reminder does not need':'log_step "4/8"',start)
  assert(start>=0&&end>start)
  const block=deploy.slice(start,end)
  const helper=`
    set -eu
    die(){ echo "$*"; exit 20; }
    previous_target=previous; release_dir=candidate; PM2_APP_NAME=easonfansclub
    db_mode="$1"; previous_sha="$2"; EXPECTED_PRODUCTION_SHA="$3"; prior="$4"; next="$5"; live="$6"
    ${helperName("flag")}(){ if [ "$2" = instagram-sync-worker ]; then echo 0; elif [ "$1" = previous ]; then echo "$prior"; else echo "$next"; fi; }
    ${helperName("dark_live_matches")}(){ [ "$live" = dark ]; }
  `
  const sha='a'.repeat(40),other='b'.repeat(40)
  for(const [mode,expected,prior,next,live,exit] of [
    ['full',sha,'0','1','dark',20],
    ['skip-db',other,'0','1','dark',20],
    ['skip-db',sha,'0','1','on',20],
    ['skip-db',sha,'0','1','dark',0],
    ['full',sha,'1','1','on',0],
    ['full',sha,'1','0','on',0],
  ]){
    const result=spawnSync(bash,['-s','--',mode,sha,expected,prior,next,live],{input:helper+'\n'+block+'\necho MATERIAL_TEST_PASSED\n',encoding:'utf8'})
    assert.equal(result.status,exit,result.stderr||result.stdout)
    assert.equal(result.stdout.includes('MATERIAL_TEST_PASSED'),exit===0)
  }
})

test(label+': actual official reload and external rollback builders explicitly encode 0 / 1 / 0 with unrelated settings unchanged',()=>{
  const deployCode=deploy.match(/if ! node - "\$\{app_name\}"[^\n]*<<'NODE'\n([\s\S]*?)\nNODE/)?.[1]
  const rollbackCode=rollback.match(/if ! node - "\$config_file"[^\n]*<<'NODE'\n([\s\S]*?)\nNODE/)?.[1]
  assert(deployCode&&rollbackCode)
  const config=(appName,value)=>({apps:[{name:appName,env:{OTHER_FEATURE:'unchanged',FRAME_CREATOR_WEEKLY_SALARY_V2:'1',[otherKey]:appName===web?'1':'0',...(value!==undefined?{[key]:value}:{})}}]})
  function build(code,appName,value,restoring=false,salary=false){
    let output,mode
    const argv=restoring?['node','-','fixture-path','a'.repeat(40),'3000',String(salary)]:['node','-',appName,'a'.repeat(40),'3000','fixture-path','skip-db','/synthetic-hold']
    const proc={argv,exitCode:0,exit(code){this.exitCode=code},stderr:{write:()=>undefined}}
    runInNewContext(code,{URL,process:proc,require(name){
      if(name==='node:path')return path
      if(name==='dotenv')return {parse:()=>({DATABASE_URL:mysql})}
      if(name==='node:fs')return {readFileSync:()=>'',writeFileSync(file,text,opts){assert.equal(file,'fixture-path');mode=opts.mode;output=JSON.parse(text)}}
      if(name==='./ecosystem.config.js'||name===path.resolve('ecosystem.config.js'))return config(appName,value)
      throw Error('unexpected fixture dependency')
    }})
    return {output,mode,exitCode:proc.exitCode}
  }
  for(const [input,expected] of [[undefined,'0'],['1','1'],[undefined,'0'],['0','0']]){
    for(const restoring of [false,true]){
      const result=build(restoring?rollbackCode:deployCode,web,input,restoring)
      assert.equal(result.exitCode,0)
      assert.equal(result.mode,0o600)
      assert.equal(result.output.apps[0].env[key],expected)
      assert.equal(result.output.apps[0].env.OTHER_FEATURE,'unchanged')
      assert.equal(result.output.apps[0].env[otherKey],'1')
      assert.equal(result.output.apps[0].env.FRAME_CREATOR_WEEKLY_SALARY_V2,'1')
      assert.equal(result.output.apps[0].env.DATABASE_URL,mysql)
    }
  }
  assert.equal(build(deployCode,worker,undefined).output.apps[0].env[key],'0')
  assert.equal(build(deployCode,worker,'0').output.apps[0].env[key],'0')
  assert.notEqual(build(deployCode,worker,'1').exitCode,0)
  assert.notEqual(build(deployCode,web,'true').exitCode,0)
  assert.notEqual(build(rollbackCode,web,null,true).exitCode,0)
  const salaryOff=build(rollbackCode,web,undefined,true,true)
  assert.equal(salaryOff.output.apps[0].env[key],'0')
  assert.equal(salaryOff.output.apps[0].env.FRAME_CREATOR_WEEKLY_SALARY_V2,'0')
  assert.ok(deploy.includes(`${helperName('proc_matches')} "$pm2_pid" "$${prefix}_target_flag"`))
  assert.ok(deploy.includes(`${helperName('dump_matches')} "$app_name" "$${prefix}_target_flag"`))
  assert.ok(rollback.includes(`${helperName('proc_matches')} "$pid" "$${prefix}_restore"`))
  assert.ok(rollback.indexOf(`${helperName('dump_matches')} "$PM2_APP_NAME" "$${prefix}_restore"`)>rollback.indexOf('pm2 save >/dev/null'))
})

test(label+': persisted PM2 reboot snapshots reject missing active flags, duplicates, invalid values and stale ON',()=>{
  const root=mkdtempSync(path.join(tmpdir(),'ecfc-material-dump-'))
  const dump=path.join(root,'dump.pm2')
  const probe=(apps,name,flag,absence='')=>{writeFileSync(dump,JSON.stringify(apps));return shell(`${helperName("dump_matches")} "$1" "$2" "$3"`,[name,flag,absence],{PM2_HOME:fwd(root)}).status}
  try{
    const old=[{name:web},{name:worker}]
    assert.equal(probe(old,web,'0','allow-absent'),0)
    assert.equal(probe(old,worker,'0','allow-absent'),0)
    assert.notEqual(probe(old,web,'0'),0)
    assert.notEqual(probe(old,web,'1','allow-absent'),0)
    const active=[{name:web,env:{[key]:'1'},[key]:'1'},{name:worker,env:{[key]:'0'}}]
    assert.equal(probe(active,web,'1'),0);assert.equal(probe(active,worker,'0'),0)
    assert.notEqual(probe(active,web,'0'),0)
    assert.equal(probe([{pm2_env:{name:web,env:{[key]:'0'},[key]:'0'}}],web,'0'),0)
    assert.notEqual(probe([{name:web,env:{[key]:'0'},[key]:'1'}],web,'0'),0)
    assert.notEqual(probe([{name:web,env:{[key]:'0'}},{name:web,env:{[key]:'0'}}],web,'0'),0)
  }finally{if(existsSync(dump))unlinkSync(dump);rmdirSync(root)}
})

test(label+': Linux real child /proc flags and dark live preflight verify explicit ON/OFF and historical absence',{skip:process.platform!=='linux'},async()=>{
  const root=mkdtempSync(path.join(tmpdir(),'ecfc-material-proc-')),dump=path.join(root,'dump.pm2'),children=[]
  const start=async(value)=>{
    const env={...process.env};delete env[key];if(value!==undefined)env[key]=value
    const child=spawn(process.execPath,['-e','console.log("READY");setInterval(()=>{},1000)'],{env,stdio:['ignore','pipe','ignore']})
    children.push(child)
    await new Promise((resolve,reject)=>{child.once('error',reject);child.stdout.once('data',resolve)})
    return child.pid
  }
  try{
    const old=await start(undefined),on=await start('1'),off=await start('0'),bad=await start('true')
    const proc=(pid,value,absence='')=>shell(`${helperName("proc_matches")} "$1" "$2" "$3"`,[String(pid),value,absence]).status
    assert.equal(proc(old,'0','allow-absent'),0)
    assert.notEqual(proc(old,'0'),0);assert.notEqual(proc(old,'1','allow-absent'),0)
    assert.equal(proc(on,'1'),0);assert.notEqual(proc(on,'0','allow-absent'),0)
    assert.equal(proc(off,'0'),0);assert.notEqual(proc(bad,'0','allow-absent'),0)
    const check=(webPid,workerPid,apps)=>{
      writeFileSync(dump,JSON.stringify(apps))
      const json=JSON.stringify([{name:web,pid:webPid,pm2_env:{status:'online'}},{name:worker,pid:workerPid,pm2_env:{status:'online'}}])
      return shell(`pm2(){ printf %s "$MOCK_PM2_JLIST"; }; ${helperName("dark_live_matches")}`,[],{PM2_HOME:fwd(root),MOCK_PM2_JLIST:json}).status
    }
    assert.equal(check(old,off,[{name:web},{name:worker,env:{[key]:'0'}}]),0)
    assert.notEqual(check(on,off,[{name:web},{name:worker}]),0)
    assert.notEqual(check(old,off,[{name:web,env:{[key]:'1'}},{name:worker}]),0)
    assert.notEqual(check(old,on,[{name:web},{name:worker}]),0)
  }finally{
    for(const child of children)child.kill()
    if(existsSync(dump))unlinkSync(dump)
    rmdirSync(root)
  }
})

}
