import assert from 'node:assert/strict'
import {execFile,execFileSync,spawn,type ChildProcess} from 'node:child_process'
import {existsSync,mkdtempSync,readdirSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename,dirname,join} from 'node:path'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import test from 'node:test'
import sharp from 'sharp'
import {PrismaClient} from '@prisma/client'
import {startSuggestionPrivateStore,qaBucket,qaRegion,qaSecretId,qaSecretKey} from './fixtures/topic-suggestion-private-object-store'

const exec=promisify(execFile)
const root=realpathSync(tmpdir())
const dbUrl='mysql://root:topic-suggestion-fixture@127.0.0.1:33392/ecfc_topic_suggestion_qa'
const jwt='synthetic-topic-suggestion-private-qa-only-jwt-secret'
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
const temporary=()=>mkdtempSync(join(root,'ecfc-topic-private-qa-'))
function clean(dir:string){const actual=realpathSync(dir);assert.equal(dirname(actual),root);assert.ok(basename(actual).startsWith('ecfc-topic-private-qa-'));rmSync(actual,{recursive:true,force:true,maxRetries:3,retryDelay:100})}
function sandbox(store:Awaited<ReturnType<typeof startSuggestionPrivateStore>>){
  // Allowlist OS essentials only. Never read dotenv files or inherit any
  // production database, cloud, Redis, proxy, auth or SDK credential.
  const env:NodeJS.ProcessEnv={NODE_ENV:'test'}
  for(const name of ['PATH','Path','PATHEXT','SystemRoot','WINDIR','COMSPEC','HOME','USERPROFILE','TEMP','TMP','TMPDIR','LANG','LC_ALL']){
    if(process.env[name]!==undefined)env[name]=process.env[name]
  }
  return {...env,NODE_OPTIONS:'',NODE_EXTRA_CA_CERTS:store.cert,NODE_TLS_REJECT_UNAUTHORIZED:'1',
    HTTPS_PROXY:store.proxyUrl,https_proxy:store.proxyUrl,HTTP_PROXY:store.proxyUrl,http_proxy:store.proxyUrl,
    ALL_PROXY:store.proxyUrl,all_proxy:store.proxyUrl,NO_PROXY:'127.0.0.1,localhost',no_proxy:'127.0.0.1,localhost',
    TENCENT_COS_BUCKET:qaBucket,TENCENT_COS_REGION:qaRegion,TENCENT_COS_SECRET_ID:qaSecretId,TENCENT_COS_SECRET_KEY:qaSecretKey,
    JWT_SECRET:jwt,TOPIC_SUGGESTION_ENABLED:'1',NEXT_TELEMETRY_DISABLED:'1'}
}
async function png(){return sharp({create:{width:96,height:64,channels:4,background:{r:28,g:63,b:90,alpha:.5}}}).png().toBuffer()}
async function jpeg(){return sharp({create:{width:96,height:64,channels:3,background:{r:18,g:53,b:170}}}).jpeg().toBuffer()}

test('private SDK PUT HEAD GET DELETE use real signed TLS with anonymous/gateway denial',{skip:process.env.TOPIC_SUGGESTION_PRIVATE_STORAGE_QA!=='1',timeout:65000},async()=>{
  const dir=temporary(),store=await startSuggestionPrivateStore(dir)
  const activity='direct-qa-'+randomUUID(),key='topic-suggestions/'+activity+'/'+randomUUID()+'.png',body=await png()
  store.allowActivity(activity)
  const env:NodeJS.ProcessEnv={...sandbox(store),QA_KEY:key,QA_BYTES:body.toString('base64'),NODE_ENV:'test'}
  try{
    const code="const assert=require('node:assert/strict'); const {uploadPrivateSiteImage}=require('./lib/site-media-storage.ts'); const {getCosObject,headCosObject}=require('./lib/tencent-cos.ts'); (async()=>{const body=Buffer.from(process.env.QA_BYTES,'base64');await uploadPrivateSiteImage({key:process.env.QA_KEY,body,contentType:'image/png'});assert.equal(await headCosObject(process.env.QA_KEY),true);assert.deepEqual(await getCosObject(process.env.QA_KEY),body);console.log('PRIVATE_SDK_ROUNDTRIP_PASS')})().catch(()=>{console.error('PRIVATE_SDK_ROUNDTRIP_FAILED');process.exitCode=1})"
    const result=await exec(process.execPath,['--require','tsx/cjs','--eval',code],{env,encoding:'utf8',timeout:35000})
    assert.match(result.stdout,/PRIVATE_SDK_ROUNDTRIP_PASS/)
    assert(store.hasObject(key));assert.equal(await store.unsignedObjectStatus(key),403);assert.equal(await store.gatewayStatus(key),403)
    await exec(process.execPath,['--require','tsx/cjs','--eval',"require('./lib/tencent-cos.ts').deleteFromCos(process.env.QA_KEY).catch(()=>{process.exitCode=1})"],{env,timeout:15000})
    assert.equal(store.hasObject(key),false)
    assert.deepEqual(store.metrics,{puts:1,gets:1,heads:1,deletes:1,unsignedDenied:1,rejected:0,gatewayDenied:1,blockedProxy:0})
    console.log('TOPIC_SUGGESTION_PRIVATE_SIGNED_TLS_STORAGE_PASS')
  }finally{await store.close();clean(dir)}
})

test('private API middleware marks its exact path and retains unrelated path and CSRF semantics',async()=>{
  const {middleware}=await import('../middleware')
  const {NextRequest}=await import('next/server')
  for(const base of ['topic-suggestions','admin/topic-suggestions']){
    const url='https://ecfc.fans/api/'+base
    for(const suffix of ['', '/fixture/images/fixture']){
      const response=await middleware(new NextRequest(url+suffix))
      assert.equal(response.status,401)
      assert.match(response.headers.get('cache-control')??'',/^private, no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0$/)
    }
    const denied=await middleware(new NextRequest(url,{method:'POST',headers:{Origin:'https://untrusted.example','Sec-Fetch-Site':'cross-site'}}))
    assert.equal(denied.status,403);assert.match(denied.headers.get('cache-control')??'',/^private, no-store/)
    assert.equal(denied.headers.get('vary'),'Origin, Referer, Sec-Fetch-Site')
    const unrelated=await middleware(new NextRequest(url+'-unrelated'))
    assert.equal(unrelated.status,401);assert.match(unrelated.headers.get('cache-control')??'',/^no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0$/)
  }
})

async function stopApp(child:ChildProcess){
  if(child.exitCode!==null||child.signalCode!==null)return
  const done=new Promise<void>(resolve=>child.once('close',()=>resolve()))
  if(process.platform==='win32'&&child.pid)execFileSync('taskkill',['/PID',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true,timeout:5000})
  else if(child.pid){try{process.kill(-child.pid,'SIGTERM')}catch{}}
  if(!await Promise.race([done.then(()=>true),pause(5000).then(()=>false)])){
    if(process.platform!=='win32'&&child.pid)try{process.kill(-child.pid,'SIGKILL')}catch{}
    await Promise.race([done,pause(2000)])
  }
}

test('actual Next multipart private image HTTP, real MySQL owner/admin/other activity isolation and signed TLS bytes',{skip:process.env.TOPIC_SUGGESTION_PRIVATE_HTTP_QA!=='1',timeout:2100000},async()=>{
  assert.equal(process.env.DATABASE_URL,dbUrl,'isolated fixture database required')
  // A checkout containing real .env files must never start the QA Next server.
  assert.deepEqual(readdirSync(process.cwd()).filter(n=>/^\.env(?:$|\.)/.test(n)&&!n.endsWith('.example')),[],'QA checkout must not contain dotenv configuration')
  assert(['true','1'].includes(process.env.CI??''),'production build requires a fresh isolated CI checkout')
  assert(!existsSync('.next'),'production output must be created by this isolated run, never reuse .next')
  process.env.JWT_SECRET=jwt
  const origin='http://127.0.0.1:32222',dir=temporary(),store=await startSuggestionPrivateStore(dir)
  const db=new PrismaClient({datasourceUrl:dbUrl})
  const environment:NodeJS.ProcessEnv={...sandbox(store),DATABASE_URL:dbUrl,NODE_ENV:'production',CI:'1',NEXT_TELEMETRY_DISABLED:'1'}
  const launch=(args:string[])=>{
    const child=spawn(process.execPath,['--max-old-space-size=4096','node_modules/next/dist/bin/next',...args],{env:environment,detached:process.platform!=='win32',windowsHide:true,stdio:['ignore','pipe','pipe']})
    // Retain no raw SDK/build logs or credentials. Only stage and exit status.
    child.stdout?.resume();child.stderr?.resume()
    return child
  }
  let app:ChildProcess|undefined
  try{
    store.setPhase('build')
    const build=launch(['build'])
    let timer:ReturnType<typeof setTimeout>|undefined
    try{
      const status=await Promise.race([new Promise<number|null>((resolve,reject)=>{build.once('error',()=>reject(Error('isolated Next build spawn failed')));build.once('close',code=>resolve(code))}),new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(Error('isolated Next production build timed out')),1800000)})])
      assert.equal(status,0,'isolated Next production build failed')
      assert(existsSync('.next/BUILD_ID'),'this run must produce the real Next production build')
      assert.equal(store.metrics.blockedProxy,0,JSON.stringify(store.blockedTargets))
      console.log('TOPIC_SUGGESTION_PRIVATE_PRODUCTION_BUILD_PASS')
    }finally{if(timer)clearTimeout(timer);await stopApp(build)}
    store.setPhase('startup')
    const server=launch(['start','--hostname','127.0.0.1','--port','32222'])
    app=server
    server.once('error',()=>undefined)

    const [{db:database}]=await db.$queryRaw<Array<{db:string}>>`SELECT DATABASE() AS db`;assert.equal(database,'ecfc_topic_suggestion_qa')
    function privateResponse(response:Response, status:number, message?:string){
      assert.equal(response.status,status,message)
      const cache=response.headers.get('cache-control')??''
      for(const directive of ['private','no-store','no-cache','max-age=0'])assert(cache.split(',').map(v=>v.trim()).includes(directive),'private API response missing '+directive+': '+cache)
      assert.equal(response.headers.get('cdn-cache-control'),'no-store')
      assert.equal(response.headers.get('cloudflare-cdn-cache-control'),'no-store')
    }
    const until=Date.now()+90000;let ready=false
    while(Date.now()<until){try{const r=await fetch(origin+'/api/admin/topic-suggestions',{signal:AbortSignal.timeout(5000)});if(r.status===401){ready=true;break}}catch{}await pause(750)}
    assert(ready,'isolated authenticated route did not start')
    const {createSessionToken,authCookieName}=await import('../lib/auth')
    const tag='pri-'+randomUUID().slice(0,14)
    const user=(label:string,role:'USER'|'ADMIN'|'SUPER_ADMIN'='USER')=>db.user.create({data:{username:tag+label,usernameNormalized:tag+label,nickname:label,passwordHash:'fixture-only',role,points:100,Profile:{create:{displayName:label}}}})
    const [creator,manager,owner,other]=await Promise.all([user('creator','SUPER_ADMIN'),user('manager','ADMIN'),user('owner'),user('other')])
    await db.adminPermission.createMany({data:[{userId:manager.id,permissionKey:'activity_manage'},{userId:manager.id,permissionKey:'user_reward_manage'}]})
    const auth=async(u:typeof owner)=>({Cookie:authCookieName+'='+await createSessionToken(u),Origin:origin})
    const [ca,ma,oa,ba]=await Promise.all([creator,manager,owner,other].map(auth))
    const jsonRequest=(p:string,method:string,h:Record<string,string>,b:unknown)=>fetch(origin+p,{method,headers:{...h,'Content-Type':'application/json'},body:JSON.stringify(b)})
    async function program(label:string){
      const made=await jsonRequest('/api/admin/topic-suggestions','POST',ca,{title:tag+label,description:'isolated private transport fixture'})
      assert.equal(made.status,201,'isolated suggestion program creation')
      const {id}=await made.json() as {id:string}
      store.allowActivity(id)
      const path='/api/admin/topic-suggestions/'+id
      assert.equal((await jsonRequest(path,'PATCH',ca,{action:'toggle',enabled:true})).status,200)
      const response=await jsonRequest(path,'PATCH',ca,{action:'section',name:'private QA',description:'isolated',enabled:true,rewardPoints:1,badgeId:null,sortOrder:0})
      assert.equal(response.status,200)
      return {id,section:await response.json() as {id:string;version:number}}
    }
    store.setPhase('fixture-program')
    const a=await program('source'),b=await program('other')
    const pngBytes=await png(),jpegBytes=await jpeg()
    const imageURL='/api/topic-suggestions/'+a.id+'/images'
    const upload=async(bytes:Buffer,mime:string,name:string,h:Record<string,string>)=>{
      const form=new FormData();form.append('file',new Blob([new Uint8Array(bytes)],{type:mime}),name)
      return fetch(origin+imageURL,{method:'POST',headers:h,body:form})
    }
    store.setPhase('upload')
    privateResponse(await upload(pngBytes,'image/png','fixture.png',{}),401)
    const images:Array<{id:string;bytes:Buffer;mime:string}>=[]
    for(const [bytes,mime,name] of [[pngBytes,'image/png','fixture.png'],[jpegBytes,'image/jpeg','fixture.jpeg']] as const){
      const r=await upload(bytes,mime,name,oa);privateResponse(r,201,'real private image upload must succeed')
      const data=await r.json() as {image:{id:string;size:number;mimeType:string}}
      assert(!JSON.stringify(data).includes('storageKey'));assert.equal(data.image.size,bytes.length);assert.equal(data.image.mimeType,mime)
      const row=await db.topicSuggestionImage.findUniqueOrThrow({where:{id:data.image.id},select:{storageKey:true,uploadedByUserId:true,activityId:true,submissionId:true,size:true,mimeType:true}})
      assert.equal(row.uploadedByUserId,owner.id);assert.equal(row.activityId,a.id);assert.equal(row.submissionId,null);assert.equal(row.size,bytes.length);assert.equal(row.mimeType,mime)
      assert(store.hasObject(row.storageKey));assert.equal(await store.unsignedObjectStatus(row.storageKey),403);assert.equal(await store.gatewayStatus(row.storageKey),403)
      images.push({id:data.image.id,bytes,mime})
    }
    assert.equal(store.metrics.puts,2);assert.equal(store.metrics.unsignedDenied,2);assert.equal(store.metrics.gatewayDenied,2)
    async function verify(path:string,h:Record<string,string>,asset:typeof images[number]){
      const r=await fetch(origin+path,{headers:h});privateResponse(r,200)
      assert.equal(r.headers.get('content-type'),asset.mime);assert.equal(r.headers.get('x-content-type-options'),'nosniff');assert.equal(Number(r.headers.get('content-length')),asset.bytes.length)
      assert.deepEqual(Buffer.from(await r.arrayBuffer()),asset.bytes)
    }
    store.setPhase('read-before-submit')
    for(const asset of images){
      const path=imageURL+'/'+asset.id
      await verify(path,oa,asset)
      const gets=store.metrics.gets
      privateResponse(await fetch(origin+path),401)
      privateResponse(await fetch(origin+path,{headers:ba}),404)
      privateResponse(await fetch(origin+path+'?admin=1',{headers:ba}),403)
      privateResponse(await fetch(origin+path+'?admin=1',{headers:ma}),404,'admin cannot read a private unsubmitted upload')
      privateResponse(await fetch(origin+'/api/topic-suggestions/'+b.id+'/images/'+asset.id,{headers:oa}),404)
      assert.equal(store.metrics.gets,gets,'unauthorized reads cannot touch object storage')
    }
    store.setPhase('submission')
    const submit=await jsonRequest('/api/topic-suggestions/'+a.id,'POST',oa,{sectionId:a.section.id,version:a.section.version,requestKey:randomUUID(),body:'隔离私有图片传输验收，不涉及真正的运营内容。',assetIds:images.map(x=>x.id),confirmed:true})
    privateResponse(submit,201)
    const submitted=await submit.json() as {id:string};assert(submitted.id)
    store.setPhase('read-after-submit')
    for(const asset of images){
      await verify(imageURL+'/'+asset.id,oa,asset)
      await verify(imageURL+'/'+asset.id+'?admin=1',ma,asset)
      const gets=store.metrics.gets
      privateResponse(await fetch(origin+imageURL+'/'+asset.id,{headers:ba}),404)
      privateResponse(await fetch(origin+'/api/topic-suggestions/'+b.id+'/images/'+asset.id+'?admin=1',{headers:ma}),404)
      assert.equal(store.metrics.gets,gets)
    }
    store.setPhase('final')
    const ownResponse=await fetch(origin+'/api/topic-suggestions/'+a.id,{headers:oa});privateResponse(ownResponse,200);const own=await ownResponse.json()
    const foreignResponse=await fetch(origin+'/api/topic-suggestions/'+a.id,{headers:ba});privateResponse(foreignResponse,200);const foreign=await foreignResponse.json()
    const adminResponse=await fetch(origin+'/api/admin/topic-suggestions',{headers:ca});privateResponse(adminResponse,200)
    privateResponse(await fetch(origin+'/api/admin/topic-suggestions'),401)
    assert.equal(own.submissions.length,1);assert.equal(foreign.submissions.length,0);assert(!JSON.stringify(own).includes('storageKey'))
    assert.equal(await db.pointLog.count({where:{activityId:a.id,userId:owner.id}}),0)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:owner.id}})).points,100)
    assert.equal(store.metrics.gets,6);assert.equal(store.metrics.rejected,0);assert.equal(store.metrics.blockedProxy,0,JSON.stringify(store.blockedTargets))
    console.log('TOPIC_SUGGESTION_PRIVATE_REAL_HTTP_SDK_PASS',{uploaded:2,authorizedReads:6,rawDenied:2,gatewayDenied:2,productionTouched:false})
  }finally{if(app)await stopApp(app);await db.$disconnect();await store.close();clean(dir)}
})
