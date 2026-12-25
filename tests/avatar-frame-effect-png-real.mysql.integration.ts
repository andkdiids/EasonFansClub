import assert from 'node:assert/strict'
import test from 'node:test'
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { createServer } from 'node:net'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { PrismaClient } from '@prisma/client'
import { SignJWT } from 'jose'
import sharp from 'sharp'
import { authCookieName } from '../lib/auth-cookie'
import { startAvatarPngObjectStore, qaBucket, qaRegion, qaSecretId, qaSecretKey } from './fixtures/avatar-png-object-store'

const realQa=process.env.AVATAR_FRAME_EFFECT_PNG_REAL_QA==='1'
const storageQa=realQa||process.env.AVATAR_FRAME_EFFECT_PNG_STORAGE_QA==='1'
const jwtSecret='synthetic-avatar-png-local-only-secret-0123456789'
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
const tempRoot=realpathSync(tmpdir())
function temp(){return mkdtempSync(join(tempRoot,'ecfc-avatar-png-real-'))}
function clean(directory:string){
  const resolved=realpathSync(directory)
  assert.equal(dirname(resolved),tempRoot);assert.ok(basename(resolved).startsWith('ecfc-avatar-png-real-'))
  rmSync(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:200})
}
function sandboxEnv(store:Awaited<ReturnType<typeof startAvatarPngObjectStore>>){
  const env={...process.env}
  for(const name of readdirSync(process.cwd()).filter(n=>/^\.env(?:$|\.)/.test(n)&&!n.endsWith('.example'))){
    for(const line of readFileSync(name,'utf8').split(/\r?\n/)){
      const key=line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1]
      if(key)env[key]=''
    }
  }
  // Override all potentially inherited storage credentials; any unknown egress
  // is rejected by the loopback-only proxy. No real COS endpoint is reachable.
  for(const name of Object.keys(env))if(/^(TENCENT_|COS_|AWS_|REDIS_|DATABASE_URL|DIRECT_URL)/i.test(name))env[name]=''
  return {...env, NODE_OPTIONS:'',NODE_EXTRA_CA_CERTS:store.cert,NODE_TLS_REJECT_UNAUTHORIZED:'1',
    HTTPS_PROXY:store.proxyUrl,https_proxy:store.proxyUrl,HTTP_PROXY:store.proxyUrl,http_proxy:store.proxyUrl,
    ALL_PROXY:store.proxyUrl,all_proxy:store.proxyUrl,NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost',
    TENCENT_COS_BUCKET:qaBucket,TENCENT_COS_REGION:qaRegion,TENCENT_COS_SECRET_ID:qaSecretId,TENCENT_COS_SECRET_KEY:qaSecretKey}
}
async function image(width:number,height:number){
  return sharp({create:{width,height,channels:4,background:{r:0,g:0,b:0,alpha:0}}})
    .composite([{input:await sharp({create:{width:32,height:40,channels:4,background:{r:255,g:30,b:10,alpha:.7}}}).png().toBuffer(),top:30,left:70}])
    .png().toBuffer()
}

test('real COS SDK signs and streams original PNG bytes into isolated TLS disk object endpoint',{skip:!storageQa,timeout:60_000},async()=>{
  const directory=temp(),store=await startAvatarPngObjectStore(directory)
  try{
    const png=await image(768,256),file=join(directory,'original.png'),key='avatar-frame-effect-png/2026-12/'+randomUUID()+'.png'
    writeFileSync(file,png)
    const {stdout:out}=await promisify(execFile)(process.execPath,['--import','tsx','--eval',
      "import('./lib/tencent-cos.ts').then(m=>(m.default??m).uploadFrameEffectPngFileToCos(process.env.QA_KEY,process.env.QA_FILE,Number(process.env.QA_BYTES))).then(url=>console.log(url)).catch(()=>{console.error('isolated SDK upload failed');process.exitCode=1})"],
      {env:{...sandboxEnv(store),QA_KEY:key,QA_FILE:file,QA_BYTES:String(png.length)},encoding:'utf8',timeout:30_000})
    assert.deepEqual(await store.read(out.trim()),png)
    assert.deepEqual(store.metrics,{attempts:2,aclDenied:1,stored:1,rejected:0,reads:1,blockedProxy:0})
  }finally{await store.close();clean(directory)}
})

async function freePort(){
  const socket=createServer();await new Promise<void>(resolve=>socket.listen(0,'127.0.0.1',resolve))
  const address=socket.address();assert.ok(address&&typeof address!=='string')
  await new Promise<void>(resolve=>socket.close(()=>resolve()));return address.port
}
async function stopApp(child:ChildProcess) {
  const pid=child.pid;if(!pid)return
  const closed=child.stdout?.destroyed&&child.stderr?.destroyed
  const done=closed?Promise.resolve():new Promise<void>(resolve=>child.once('close',()=>resolve()))
  const signal=(sig:NodeJS.Signals)=>{try{process.kill(-pid,sig)}catch(error){if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error}}
  if(process.platform!=='win32')signal('SIGTERM')
  else if(child.exitCode===null&&child.signalCode===null)execFileSync('taskkill',['/PID',String(pid),'/T','/F'],{stdio:'ignore',timeout:5000,windowsHide:true})
  const grace=await Promise.race([done.then(()=>true),pause(3000).then(()=>false)])
  if(process.platform!=='win32')signal('SIGKILL')
  else if(!grace)child.kill('SIGKILL')
  if(!grace&&!await Promise.race([done.then(()=>true),pause(3000).then(()=>false)])){
    child.stdout?.destroy();child.stderr?.destroy();child.unref();throw Error('isolated app process tree did not close')
  }
}

test('actual Next admin routes + isolated MySQL + real signed local object PUT, legacy square and receipt isolation',{
  skip:!realQa,timeout:240_000,
},async()=>{
  const url=process.env.AVATAR_FRAME_EFFECT_PNG_QA_DATABASE_URL
  assert.ok(url&&url===process.env.DATABASE_URL)
  const parsed=new URL(url)
  assert.equal(parsed.hostname,'127.0.0.1');assert.equal(parsed.pathname,'/ecfc_web_account_qa');assert.ok(Number(parsed.port)>1024)
  const db=new PrismaClient({datasources:{db:{url}}})
  const directory=temp(), store=await startAvatarPngObjectStore(directory)
  const port=await freePort(),origin='http://127.0.0.1:'+port,base=origin+'/api/admin/avatar-frames'
  let child:ChildProcess|undefined,logs=''
  const generated=['next-env.d.ts','tsconfig.json'].map(file=>({file,content:existsSync(file)?readFileSync(file,'utf8'):null}))
  try{
    assert.equal(await db.user.count(),0);assert.equal(await db.avatarFrame.count(),0)
    async function fixture(role:'SUPER_ADMIN'|'USER',name:string){
      const id='qa-'+name+'-'+randomUUID()
      const user=await db.user.create({data:{id,username:id,usernameNormalized:id,nickname:name,email:id+'@example.invalid',emailVerifiedAt:new Date(),passwordHash:'synthetic-only',role,Profile:{create:{displayName:name}}}})
      return authCookieName+'='+await new SignJWT({id,uid:user.uid,username:id,nickname:name,role,sessionIssuedAtMs:Date.now()}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('15m').sign(new TextEncoder().encode(jwtSecret))
    }
    const admin=await fixture('SUPER_ADMIN','admin-a'),other=await fixture('SUPER_ADMIN','admin-b'),member=await fixture('USER','member')
    const env:NodeJS.ProcessEnv={...sandboxEnv(store),NODE_ENV:'development',HOST:'127.0.0.1',PORT:String(port),WEB_ACCOUNT_APP_QA:'1',
      WEB_ACCOUNT_TEST_DATABASE_URL:url,DATABASE_URL:url,WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1:'0',WEB_MULTI_ACCOUNT_V1:'0',
      JWT_SECRET:jwtSecret,NEXT_PUBLIC_SITE_URL:origin,NEXT_TELEMETRY_DISABLED:'1',AVATAR_FRAME_EFFECT_PNG_UPLOAD:'1',
      AVATAR_FRAME_EFFECT_PNG_SPOOL_BYTES:'4194304'}
    async function startApp(){
      logs=''
      const running:ChildProcess=spawn(process.execPath,['--max-old-space-size=3072','--import','tsx','server.ts'],{env,cwd:process.cwd(),windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']})
      child=running
      const capture=(chunk:Buffer)=>{logs=(logs+chunk.toString()).slice(-8000)}
      running.stdout?.on('data',capture);running.stderr?.on('data',capture)
      for(let i=0;i<160&&!logs.includes('Next + realtime server listening');i++){if(running.exitCode!==null)throw Error('isolated Next exited');await pause(500)}
      assert.ok(logs.includes('Next + realtime server listening'),'isolated Next did not start')
      return running
    }
    child=await startApp()
    const png=await image(768,256), square=await image(256,256)
    const upload=(cookie?:string,file=png,source=origin)=>fetch(base+'/effect-png',{method:'POST',headers:{origin:source,...(cookie?{cookie}:{}),'content-type':'image/png'},body:new Uint8Array(file),signal:AbortSignal.timeout(50_000)})
    assert.equal((await upload()).status,401)
    assert.equal((await upload(member)).status,403)
    assert.equal((await upload(admin,png,'https://outside.invalid')).status,403)
    assert.equal((await upload(admin,Buffer.from('not-png'))).status,422)
    assert.equal(store.metrics.attempts,0)
    const held=store.holdNext()
    const accepted=upload(admin)
    try{
      const reached=await Promise.race([held.reached.then(()=>true),accepted.then(()=>false),pause(40000).then(()=>false)])
      assert.ok(reached,'real upload entered signed storage')
      assert.equal((await upload(admin)).status,503,'concurrent upload rejected while original is in flight')
    }finally{held.release()}
    const response=await accepted
    assert.equal(response.status,201)
    assert.match(response.headers.get('cache-control')||'',/no-store/)
    const uploaded=await response.json()
    assert.deepEqual([uploaded.width,uploaded.height,uploaded.bytes,uploaded.hasTransparentPixels],[768,256,png.length,true])
    assert.deepEqual(uploaded.alphaBounds,{left:70,top:30,width:32,height:40})
    const stored=await store.read(uploaded.imageUrl)
    assert.deepEqual(stored,png)
    assert.equal(store.metrics.aclDenied,1);assert.equal(store.metrics.stored,1);assert.equal(store.metrics.rejected,0)
    const legacyUpload=(file:Buffer,particle=false)=>{
      const form=new FormData();form.set('file',new Blob([new Uint8Array(file)],{type:'image/png'}),'fixture.png')
      if(particle)form.set('purpose','particle')
      return fetch(base+'/upload',{method:'POST',headers:{origin,cookie:admin},body:form,signal:AbortSignal.timeout(30_000)})
    }
    assert.equal((await legacyUpload(png)).status,422,'base frame still requires a square')
    const old=await legacyUpload(square,true);assert.equal(old.status,200)
    const particle=await old.json();assert.deepEqual([particle.width,particle.height],[256,256])
    assert.deepEqual(await store.read(particle.imageUrl),square)
    const baseResult=await legacyUpload(square);assert.equal(baseResult.status,200)
    const baseFrame=await baseResult.json();assert.deepEqual(await store.read(baseFrame.imageUrl),square)
    const layer={id:'wide',assetUrl:uploaded.imageUrl,sourceWidth:768,sourceHeight:256,offsetX:-20,scale:.8,uploadReceipt:uploaded.uploadReceipt}
    const effects={enabled:true,effects:[{type:'COIN_RISE',count:1,assetUrl:particle.imageUrl}],pngOverlays:[layer]}
    const input={name:'Synthetic wide overlay',imageUrl:baseFrame.imageUrl,storageKey:baseFrame.storageKey,frameScale:1,effects}
    const save=(cookie:string,body:unknown,frameId?:string)=>fetch(base+(frameId?'/'+frameId:''),{
      method:frameId?'PATCH':'POST',headers:{origin,cookie,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(40_000)})
    assert.equal((await save(other,input)).status,400)
    assert.equal((await save(admin,{...input,effects:{...effects,pngOverlays:[{...layer,sourceHeight:512}]}})).status,400)
    assert.equal((await save(admin,{...input,effects:{...effects,pngOverlays:[{...layer,uploadReceipt:'invalid.signature'}]}})).status,400)
    assert.equal(await db.avatarFrame.count(),0)
    const created=await save(admin,input);assert.equal(created.status,201)
    const output=await created.json(),frameId=output.frame.id
    const original=await db.avatarFrame.findUniqueOrThrow({where:{id:frameId}})
    assert.equal(JSON.stringify(original.effects).includes('uploadReceipt'),false)
    assert.equal(JSON.stringify(output).includes('uploadReceipt'),false)
    assert.deepEqual([output.frame.effects.pngOverlays[0].sourceWidth,output.frame.effects.pngOverlays[0].sourceHeight],[768,256])
    const updated=await save(admin,{name:'Renamed synthetic',effects:{enabled:true,effects:effects.effects}},frameId)
    assert.equal(updated.status,200)
    const revision=await updated.json()
    assert.deepEqual(revision.frame.effects.pngOverlays,output.frame.effects.pngOverlays)
    assert.equal(revision.frame.effects.effects[0].assetUrl,particle.imageUrl)
    const tall=await image(665,806)
    const tallResponse=await legacyUpload(tall,true);assert.equal(tallResponse.status,200)
    const tallParticle=await tallResponse.json();assert.deepEqual([tallParticle.width,tallParticle.height],[665,806])
    assert.deepEqual(await store.read(tallParticle.imageUrl),tall)
    const replaced=await save(admin,{effects:{...revision.frame.effects,effects:[{...revision.frame.effects.effects[0],assetUrl:tallParticle.imageUrl}]}},frameId)
    assert.equal(replaced.status,200)
    const replacement=await replaced.json()
    assert.deepEqual(replacement.frame.effects.effects[0],{...revision.frame.effects.effects[0],assetUrl:tallParticle.imageUrl})
    assert.deepEqual(replacement.frame.effects.pngOverlays,revision.frame.effects.pngOverlays)
    assert.equal(store.metrics.stored,4);assert.equal(store.metrics.rejected,0)
    assert.ok(child);await stopApp(child);child=undefined
    env.AVATAR_FRAME_EFFECT_PNG_UPLOAD='0'
    child=await startApp()
    assert.equal((await upload(admin)).status,404,'flag off blocks only new PNG uploads')
    const off=await save(admin,{effects:{...replacement.frame.effects,pngOverlays:[{...replacement.frame.effects.pngOverlays[0],offsetX:12}]}},frameId)
    assert.equal(off.status,200)
    assert.equal((await off.json()).frame.effects.pngOverlays[0].offsetX,12)
    assert.deepEqual(await store.read(uploaded.imageUrl),png)
    assert.equal(store.metrics.stored,4)
    console.info('isolated actual Next+MySQL: raw PNG bytes/alpha, signed TLS PUT fallback, concurrent guard, cross-admin and tampered receipt denied, base square and original non-square particle replacement preserved')
  }catch(error){
    // Only isolated child diagnostics, never token, signature, URL query or credential text.
    console.error('isolated Next status:',child?.exitCode===null?'running':child?.exitCode,'stored objects:',store.metrics.stored,'rejected:',store.metrics.rejected)
    throw error
  }finally{
    try{if(child)await stopApp(child)}finally{await db.$disconnect();await store.close();clean(directory)}
    // Restore only known Next-generated changes, preserving any other edit.
    for(const {file,content} of generated)if(content!==null&&existsSync(file)){
      const now=readFileSync(file,'utf8')
      if(file==='next-env.d.ts'&&now.replaceAll('.next-web-account-isolated-qa/','.next/')===content)writeFileSync(file,content)
      if(file==='tsconfig.json'){
        const a=JSON.parse(now),b=JSON.parse(content)
        if(Array.isArray(a.include)&&Array.isArray(b.include)){a.include=a.include.filter((x:string)=>x!=='.next-web-account-isolated-qa/types/**/*.ts');a.include.sort();b.include.sort()}
        if(JSON.stringify(a)===JSON.stringify(b))writeFileSync(file,content)
      }
    }
  }
})
