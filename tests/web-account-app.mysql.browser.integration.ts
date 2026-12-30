import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn,execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:net'
import { request as httpRequest,type IncomingMessage } from 'node:http'
import { createServer as createHttpsServer } from 'node:https'
import { readFileSync,writeFileSync,existsSync,readdirSync,mkdtempSync,realpathSync,rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { PrismaClient } from '@prisma/client'
import { SignJWT } from 'jose'
import { authCookieName } from '../lib/auth-cookie'
import { chromium,webkit,type Page,type BrowserContext } from 'playwright'
import { hashPassword } from '../lib/password'
import { isIsolatedWebAccountQa } from '../lib/web-account-qa-env'
import { webAccountCookieName } from '../lib/web-account-web-policy'
import { createStoredPostDraft, postDraftLocalCopyPrefix } from '../lib/post-draft'

const url=process.env.WEB_ACCOUNT_TEST_DATABASE_URL
const parsed=url?new URL(url):null
const isolated=process.env.WEB_ACCOUNT_REAL_APP_QA==='1'&&parsed?.hostname==='127.0.0.1'&&parsed.pathname==='/ecfc_web_account_qa'
const supportOnly=process.env.WEB_ACCOUNT_SUPPORT_ONLY_QA==='1'
const draftLifecycleQa=process.env.WEB_ACCOUNT_DRAFT_LIFECYCLE_QA==='1'
const rejectedRecoveryQa=process.env.REJECTED_RECOVERY_REAL_HTTP_QA==='1'
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))

// Stop the isolated Next compiler children as well as their parent so inherited
// stdio pipes cannot keep the test runner alive after the assertions complete.
async function stopIsolatedServer(server:ReturnType<typeof spawn>){
  const pid=server.pid
  if(!pid)return
  let onClose:(()=>void)|undefined
  const closure=new Promise<void>(resolve=>{
    if(server.stdout?.destroyed&&server.stderr?.destroyed){resolve();return}
    onClose=()=>resolve();server.once('close',onClose)
  })
  const signalGroup=(signal:NodeJS.Signals)=>{
    try{process.kill(-pid,signal)}catch(error){
      if((error as NodeJS.ErrnoException).code!=='ESRCH')throw error
    }
  }
  const waitClosed=(ms:number)=>new Promise<boolean>(resolve=>{
    const timer=setTimeout(()=>resolve(false),ms)
    void closure.then(()=>{clearTimeout(timer);resolve(true)})
  })
  try{
    if(process.platform==='win32'){
      if(server.exitCode===null&&server.signalCode===null){
        execFileSync('taskkill',['/PID',String(pid),'/T','/F'],{stdio:'ignore',timeout:5000,windowsHide:true})
      }
    }else signalGroup('SIGTERM')
    const graceful=await waitClosed(3000)
    if(process.platform!=='win32')signalGroup('SIGKILL')
    else if(!graceful)server.kill('SIGKILL')
    if(!graceful&&!await waitClosed(3000)){
      server.stdout?.destroy();server.stderr?.destroy();server.unref()
      throw Error('isolated app process tree did not close after teardown')
    }
  }finally{
    if(onClose)server.removeListener('close',onClose)
  }
}
async function freePort(){
  const server=createServer();await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const address=server.address();assert.ok(address&&typeof address!=='string')
  const port=address.port;await new Promise<void>(resolve=>server.close(()=>resolve()));return port
}
function isolatedEnv(port:number,publicOrigin='http://127.0.0.1:'+port){
  const env={...process.env}
  // Next loads dotenv files from the real checkout. Override all their named
  // keys without exposing their values, then supply only synthetic settings.
  for(const name of readdirSync(process.cwd()).filter(n=>/^\.env(?:$|\.)/.test(n)&&!n.endsWith('.example'))){
    if(!existsSync(name))continue
    for(const line of readFileSync(name,'utf8').split(/\r?\n/)){
      const key=line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1]
      if(key)env[key]=''
    }
  }
  Object.assign(env,{NODE_ENV:'development',HOST:'127.0.0.1',PORT:String(port),WEB_ACCOUNT_APP_QA:'1',WEB_AUTH_READ_POOL_V1:process.env.WEB_AUTH_READ_POOL_QA==='1'?'1':'0',WEB_MULTI_ACCOUNT_SESSION_SUPPORT_V1:'1',WEB_MULTI_ACCOUNT_V1:supportOnly?'0':'1',
    POST_DRAFT_LIFECYCLE_V2:draftLifecycleQa?'1':'0',POST_REJECTION_RETENTION_ENABLED:rejectedRecoveryQa?'true':'false',WEB_ACCOUNT_TEST_DATABASE_URL:url,DATABASE_URL:url,JWT_SECRET:'isolated-real-next-account-qa-secret-20261222',
    MOBILE_ACCESS_TOKEN_SECRET:'isolated-native-only-secret-20261222-abcdef',REDEMPTION_PACKET_SECRET:'isolated-packet-only-secret-20261222-abcdef',NEXT_TELEMETRY_DISABLED:'1',NEXT_PUBLIC_SITE_URL:publicOrigin,WEB_ACCOUNT_MEMBER_SECONDS:'2592000'})
  assert.ok(isIsolatedWebAccountQa(env));return env
}
/** WebKit does not retain __Host Secure cookies over HTTP loopback. The
 * disposable local TLS proxy emulates the actual HTTPS deployment without
 * weakening production cookie security. Only the isolated listener is reachable. */
async function isolatedTlsProxy(backendPort:number,profileDir:string){
  const keyPath=path.join(profileDir,'qa-tls-key.pem'),certPath=path.join(profileDir,'qa-tls-cert.pem')
  const gitOpenSsl='C:\\Program Files\\Git\\usr\\bin\\openssl.exe'
  const openssl=process.env.WEB_ACCOUNT_QA_OPENSSL||(process.platform==='win32'&&existsSync(gitOpenSsl)?gitOpenSsl:'openssl')
  execFileSync(openssl,['req','-x509','-nodes','-newkey','rsa:2048','-keyout',keyPath,'-out',certPath,'-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1','-days','1'],{stdio:'ignore',windowsHide:true})
  const header=(request:IncomingMessage)=>({...request.headers,'x-forwarded-proto':'https','x-forwarded-host':request.headers.host,'x-forwarded-for':'127.0.0.1'})
  const proxy=createHttpsServer({key:readFileSync(keyPath),cert:readFileSync(certPath)},(incoming,outgoing)=>{
    const upstream=httpRequest({hostname:'127.0.0.1',port:backendPort,path:incoming.url,method:incoming.method,headers:header(incoming)},response=>{
      outgoing.writeHead(response.statusCode??502,response.headers);response.pipe(outgoing)
    })
    upstream.on('error',()=>{if(!outgoing.headersSent)outgoing.writeHead(502);outgoing.end()})
    incoming.on('aborted',()=>upstream.destroy());incoming.pipe(upstream)
  })
  const connections=new Set<import('node:stream').Duplex>()
  proxy.on('connection',socket=>{connections.add(socket);socket.on('close',()=>connections.delete(socket))})
  proxy.on('upgrade',(incoming,downstream,head)=>{
    const request=httpRequest({hostname:'127.0.0.1',port:backendPort,path:incoming.url,method:incoming.method,headers:header(incoming)})
    request.on('upgrade',(response,upstream,rest)=>{
      const lines=[`HTTP/1.1 ${response.statusCode} ${response.statusMessage}`]
      for(let i=0;i<response.rawHeaders.length;i+=2)lines.push(response.rawHeaders[i]+': '+response.rawHeaders[i+1])
      downstream.write(lines.join('\r\n')+'\r\n\r\n')
      if(head.length)upstream.write(head);if(rest.length)downstream.write(rest)
      downstream.pipe(upstream);upstream.pipe(downstream)
      downstream.on('close',()=>upstream.destroy());upstream.on('close',()=>downstream.destroy())
      downstream.on('error',()=>upstream.destroy());upstream.on('error',()=>downstream.destroy())
    })
    request.on('response',response=>{response.resume();downstream.destroy()})
    request.on('error',()=>downstream.destroy());request.end()
  })
  await new Promise<void>(resolve=>proxy.listen(0,'127.0.0.1',resolve))
  const address=proxy.address();assert.ok(address&&typeof address!=='string')
  return {origin:'https://127.0.0.1:'+address.port,close:async()=>{for(const socket of connections)socket.destroy();await new Promise<void>(resolve=>proxy.close(()=>resolve()))}}
}
const a={id:'synthetic-next-admin-a',uid:992011,email:'qa-a@example.invalid',name:'Synthetic Admin A',points:111,role:'SUPER_ADMIN' as const}
const b={id:'synthetic-next-user-b',uid:992012,email:'qa-b@example.invalid',name:'Synthetic Member B',points:999,role:'USER' as const}
const password='qa-synthetic-only-2026!'
const endpoint='/api/auth/web-accounts'
function proxyAdmission(port:number,host:string,origin:string,forwardedHost?:string){
  const payload=JSON.stringify({action:'establish',expectedUserId:'synthetic-unverified'})
  return new Promise<{status:number;code:string}>((resolve,reject)=>{
    const request=httpRequest({hostname:'127.0.0.1',port,path:endpoint,method:'POST',headers:{host,origin,'x-forwarded-proto':'https','sec-fetch-site':'same-origin','content-type':'application/json','content-length':Buffer.byteLength(payload),...(forwardedHost?{'x-forwarded-host':forwardedHost}:{})}},response=>{
      let body='';response.setEncoding('utf8');response.on('data',chunk=>{body+=chunk});response.on('end',()=>{try{resolve({status:response.statusCode??0,code:JSON.parse(body).code})}catch(error){reject(error)}})
    });request.on('error',reject);request.end(payload)
  })
}
async function call(page:Page,path:string,init?:{method:string;body?:unknown;headers?:Record<string,string>}){
  return page.evaluate(async({path,init})=>{
    const response=await fetch(path,{cache:'no-store',credentials:'same-origin',...(init?{method:init.method,headers:{'content-type':'application/json',...init.headers},body:JSON.stringify(init.body)}:{})})
    return {status:response.status,body:await response.json().catch(()=>null)}
  },{path,init})
}
async function waitIdentity(page:Page,id:string){
  const deadline=Date.now()+120000
  while(Date.now()<deadline){
    try{const result=await call(page,'/api/auth/me');if(result.status===200&&result.body?.user?.id===id)return}catch{/* document navigating */}
    await pause(500)
  }
  throw Error('Actual account did not become '+id)
}
async function measureIdentity(page:Page,ownerId:string){
  const times=await page.evaluate(async(ownerId)=>{
    const times:number[]=[]
    for(let i=0;i<25;i++){
      const begin=performance.now()
      const r=await fetch('/api/auth/me',{cache:'no-store',credentials:'same-origin'})
      const payload=await r.json()
      if(r.status!==200||payload.user?.id!==ownerId)throw Error('Identity benchmark response mismatch')
      const elapsed=performance.now()-begin
      if(i>=5)times.push(elapsed)
    }
    return times
  },ownerId)
  times.sort((a,b)=>a-b)
  const percentile=(q:number)=>Math.round(times[Math.max(0,Math.ceil(times.length*q)-1)]*10)/10
  return {samples:times.length,p50:percentile(.5),p95:percentile(.95),p99:percentile(.99)}
}
async function assertPrivate(page:Page,own:typeof a|typeof b,other:typeof a|typeof b,enrolled=false){
  const me=await call(page,'/api/auth/me'),draft=await call(page,'/api/posts/draft',enrolled?{method:'GET',headers:{'x-post-draft-lifecycle':'2'}}:undefined),notices=await call(page,'/api/notifications?pageSize=20'),admin=await call(page,'/api/admin/security-settings/web-accounts'),checkin=await call(page,'/api/checkin')
  assert.equal(me.status,200);assert.equal(me.body?.user?.id,own.id)
  assert.equal(draft.status,200);assert.equal((enrolled?draft.body?.legacyDraft:draft.body?.draft)?.title,own.id+'-draft')
  assert.equal(notices.status,200);assert.ok(JSON.stringify(notices.body).includes(own.id+'-notice'));assert.ok(!JSON.stringify(notices.body).includes(other.id+'-notice'))
  assert.equal(admin.status,own.role==='SUPER_ADMIN'?200:403)
  assert.equal(checkin.status,200);assert.equal(checkin.body?.points,own.points)
}

test('real Next document, existing login, add, two tabs, stale writes, admin permission and private business reads', {skip:!isolated,timeout:420000},async()=>{
  const db=new PrismaClient({datasources:{db:{url}}})
  const port=await freePort(),backendOrigin='http://127.0.0.1:'+port
  const engine=process.env.WEB_ACCOUNT_BROWSER_ENGINE==='webkit'?webkit:chromium
  let origin=backendOrigin,secureProxy:Awaited<ReturnType<typeof isolatedTlsProxy>>|undefined
  let server:ReturnType<typeof spawn>|undefined
  let browserContext:BrowserContext|undefined
  const tempRoot=realpathSync(tmpdir())
  const profileDir=mkdtempSync(path.join(tempRoot,'ecfc-web-account-browser-'))
  let logs=''
  const nextEnvBefore=readFileSync('next-env.d.ts','utf8'),tsconfigBefore=readFileSync('tsconfig.json','utf8')
  try{
    const passwordHash=await hashPassword(password)
    for(const u of [a,b]){
      await db.user.create({data:{id:u.id,uid:u.uid,username:u.id,usernameNormalized:u.id,nickname:u.name,email:u.email,emailVerifiedAt:new Date(),points:u.points,role:u.role,passwordHash,Profile:{create:{displayName:u.name}}}})
      await db.notification.create({data:{recipientId:u.id,type:'SYSTEM',title:u.id+'-notice'}})
      await db.postDraft.create({data:{userId:u.id,title:u.id+'-draft',content:u.id+'-private',imageUrls:[]}})
    }
    if(engine===webkit){secureProxy=await isolatedTlsProxy(port,profileDir);origin=secureProxy.origin}
    server=spawn(process.execPath,['--max-old-space-size=3072','--import','tsx','server.ts'],{cwd:process.cwd(),env:isolatedEnv(port,origin),windowsHide:true,detached:process.platform!=='win32',stdio:['ignore','pipe','pipe']})
    const capture=(chunk:Buffer)=>{logs=(logs+chunk.toString()).slice(-12000)}
    server.stdout?.on('data',capture);server.stderr?.on('data',capture)
    for(let i=0;i<120&&!logs.includes('Next + realtime server listening');i++){if(server.exitCode!==null)throw Error('isolated app exited');await pause(500)}
    assert.ok(logs.includes('Next + realtime server listening'),'real app did not listen')
    for(const host of ['ecfc.fans','www.ecfc.fans']){
      const approved=await proxyAdmission(port,host,'https://'+host)
      assert.equal(approved.code,supportOnly?'DISABLED':'REAUTH_REQUIRED',JSON.stringify({host,approved}))
    }
    for(const rejected of [await proxyAdmission(port,'ecfc.fans','https://www.ecfc.fans'),await proxyAdmission(port,'ecfc.fans','https://ecfc.fans','www.ecfc.fans')]){assert.equal(rejected.status,403,JSON.stringify(rejected));assert.ok(['CSRF_BLOCKED','INVALID_ORIGIN'].includes(rejected.code),JSON.stringify(rejected))}
    console.info('[isolated actual Next proxy] both production Host origins admitted only up to explicit login proof; sibling/spoofed forwarding refused')
    const nativeLogin=await fetch(backendOrigin+'/api/mobile/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({identifierType:'email',identifier:a.email,password})})
    assert.equal(nativeLogin.status,200)
    const nativeAuth=await nativeLogin.json()
    assert.equal(nativeAuth.user?.id,a.id);assert.equal(typeof nativeAuth.accessToken,'string')
    const nativeHeaders={authorization:'Bearer '+nativeAuth.accessToken}
    const nativeMe=async()=>{
      const response=await fetch(backendOrigin+'/api/mobile/auth/me',{headers:nativeHeaders})
      assert.equal(response.status,200)
      assert.equal((await response.json()).user?.id,a.id)
    }
    await nativeMe()
    const browserOptions={headless:true,viewport:{width:390,height:844},serviceWorkers:'block' as const,ignoreHTTPSErrors:engine===webkit}
    const context=await engine.launchPersistentContext(profileDir,browserOptions);browserContext=context
    await context.route('**/*',route=>{const target=new URL(route.request().url());return target.origin===origin?route.continue():route.abort()})
    let page=await context.newPage()
    if(supportOnly){
      // Pre-deployment cookie format: legacy signed claims with no sessionNonce.
      const issued=Date.now()-60_000
      const jwt=await new SignJWT({id:a.id,uid:a.uid,username:a.id,nickname:a.name,role:a.role,sessionIssuedAtMs:issued})
        .setProtectedHeader({alg:'HS256'}).setIssuedAt(Math.floor(issued/1000)).setExpirationTime(Math.floor(issued/1000)+3600)
        .sign(new TextEncoder().encode('isolated-real-next-account-qa-secret-20261222'))
      await context.addCookies([{name:authCookieName,value:jwt,url:origin,httpOnly:true,secure:origin.startsWith('https:'),sameSite:'Lax',expires:Math.floor(issued/1000)+3600}])
      await page.goto(origin+'/settings',{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,a.id)
      await assertPrivate(page,a,b)
      const disabled=await call(page,endpoint,{method:'POST',body:{action:'establish',expectedUserId:a.id}})
      assert.equal(disabled.body?.code,'DISABLED')
      await page.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
      assert.equal(await page.locator('section[aria-labelledby="web-account-heading"]').count(),0)
      await page.goto(origin+'/settings',{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,a.id)
      assert.equal((await context.cookies()).some(c=>c.name===webAccountCookieName),false)
      assert.equal(await db.webAccountContainer.count(),0)
      await nativeMe()
      await context.close();browserContext=undefined
      const reopened=await engine.launchPersistentContext(profileDir,browserOptions);browserContext=reopened
      await reopened.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
      const restored=await reopened.newPage();await restored.goto(origin+'/settings',{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(restored,a.id)
      await assertPrivate(restored,a,b)
      assert.equal((await reopened.cookies()).some(c=>c.name===webAccountCookieName),false)
      console.info('[isolated support-only] predeployment legacy JWT, private pages, native and persistent restart passed; no enrollment or new cookie')
      return
    }
    // Legacy JWTs remain valid for the ordinary site for 30 days. Privileged
    // multi-account enrollment is separately limited to 24h. Reproduce the
    // original 401 without ever changing a real account or credential.
    const agedIssue=Date.now()-25*3600_000
    const agedCookie=async (u:typeof a|typeof b)=>new SignJWT({id:u.id,uid:u.uid,username:u.id,nickname:u.name,role:u.role,sessionIssuedAtMs:agedIssue})
      .setProtectedHeader({alg:'HS256'}).setIssuedAt(Math.floor(agedIssue/1000)).setExpirationTime(Math.floor(agedIssue/1000)+30*86400)
      .sign(new TextEncoder().encode('isolated-real-next-account-qa-secret-20261222'))
    const expiredAdmin=await agedCookie(a),stillValidMember=await agedCookie(b)
    await context.addCookies([{name:authCookieName,value:expiredAdmin,url:origin,httpOnly:true,secure:origin.startsWith('https:'),sameSite:'Lax'}])
    // Simulate one network/server failure; Retry must then use the true route,
    // whose policy rejection is not an outage and must not sign out.
    let transient=true
    await page.route(origin+endpoint,async route=>{
      if(transient&&route.request().method()==='GET'){transient=false;await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({ok:false,code:'IDENTITY_UNAVAILABLE'})})}
      else await route.continue()
    })
    await page.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
    await page.getByRole('button',{name:'重試',exact:true}).click({timeout:30000})
    const reauth=page.getByRole('link',{name:'重新驗證目前帳號'})
    await reauth.waitFor({timeout:30000})
    assert.equal(await reauth.getAttribute('href'),'/login?next=%2Fsettings%2Faccounts')
    const denied=await call(page,endpoint);assert.equal(denied.status,401);assert.equal(denied.body?.code,'REAUTH_REQUIRED')
    await waitIdentity(page,a.id)
    assert.equal((await context.cookies()).find(c=>c.name===authCookieName)?.value,expiredAdmin)
    assert.equal(await db.webAccountContainer.count(),0)
    const member=await fetch(backendOrigin+endpoint,{headers:{cookie:authCookieName+'='+stillValidMember}})
    assert.equal(member.status,200);assert.equal((await member.json()).code,'NOT_ENROLLED')
    // Next RequestCookies keeps only the LAST same-name cookie, whereas
    // authenticated ingress deliberately pins the FIRST valid JWT. The raw
    // management route must consume the exact same proof, never a second UID
    // or a newer credential for the same administrator behind the pinned one.
    const freshIssue=Date.now()-60000
    const freshAdmin=await new SignJWT({id:a.id,uid:a.uid,username:a.id,nickname:a.name,role:a.role,sessionIssuedAtMs:freshIssue})
      .setProtectedHeader({alg:'HS256'}).setIssuedAt(Math.floor(freshIssue/1000)).setExpirationTime(Math.floor(freshIssue/1000)+30*86400)
      .sign(new TextEncoder().encode('isolated-real-next-account-qa-secret-20261222'))
    const rolledExpiredAdmin=await new SignJWT({id:a.id,uid:a.uid,username:a.id,nickname:a.name,role:a.role,sessionIssuedAtMs:agedIssue})
      .setProtectedHeader({alg:'HS256'}).setIssuedAt(Math.floor(freshIssue/1000)).setExpirationTime(Math.floor(freshIssue/1000)+30*86400)
      .sign(new TextEncoder().encode('isolated-real-next-account-qa-secret-20261222'))
    const rolledFreshAdmin=await new SignJWT({id:a.id,uid:a.uid,username:a.id,nickname:a.name,role:a.role,sessionIssuedAtMs:freshIssue})
      .setProtectedHeader({alg:'HS256'}).setIssuedAt(Math.floor(freshIssue/1000)+1).setExpirationTime(Math.floor(freshIssue/1000)+600)
      .sign(new TextEncoder().encode('isolated-real-next-account-qa-secret-20261222'))
    const duplicate=(...tokens:string[])=>tokens.map(token=>authCookieName+'='+token).join('; ')
    const listWith=async (tokens:string[],site='same-origin')=>{
      const res=await fetch(backendOrigin+endpoint,{headers:{cookie:duplicate(...tokens),'sec-fetch-site':site}})
      return {status:res.status,body:await res.json(),setCookie:res.headers.has('set-cookie')}
    }
    for(const [tokens,owner] of [
      [[stillValidMember,'invalid-synthetic-legacy-cookie'],b.id],
      [['invalid-synthetic-legacy-cookie',stillValidMember],b.id],
      [[freshAdmin,stillValidMember],a.id],
      [[stillValidMember,freshAdmin],b.id],
      [[freshAdmin,expiredAdmin],a.id],
      [[freshAdmin,rolledFreshAdmin],a.id],
      [[rolledFreshAdmin,freshAdmin],a.id],
    ] as const){
      const result=await listWith([...tokens])
      assert.equal(result.status,200);assert.equal(result.body.code,'NOT_ENROLLED');assert.equal(result.body.data.ownerId,owner)
      assert.equal(result.setCookie,false)
    }
    for(const tokens of [[expiredAdmin,stillValidMember],[expiredAdmin,freshAdmin],[expiredAdmin,rolledExpiredAdmin],[rolledExpiredAdmin,expiredAdmin]]){
      const result=await listWith(tokens)
      assert.equal(result.status,401);assert.equal(result.body.code,'REAUTH_REQUIRED');assert.equal(result.setCookie,false)
    }
    assert.equal((await listWith([stillValidMember,'invalid-synthetic-legacy-cookie'],'same-site')).status,403)
    assert.equal(await db.webAccountContainer.count(),0)
    console.info('[isolated duplicate legacy cookies] original ingress owner & credential version preserved in both orders; invalid last recovered; expired privilege cannot borrow second proof; cross-site rejected')
    await page.unroute(origin+endpoint)
    console.info('[isolated legacy enrollment] 25h privileged proof requires explicit verification while original site login remains; ordinary same-age proof valid; transient retry recovers')
    await reauth.click()
    await page.waitForURL(url=>url.pathname==='/login',{timeout:120000})
    assert.equal((await context.cookies()).find(c=>c.name===authCookieName)?.value,expiredAdmin)
    const login=await call(page,'/api/auth/login',{method:'POST',body:{identifierType:'email',identifier:a.email,password}})
    assert.equal(login.status,200)
    assert.equal(login.body?.user?.id,a.id)
    const replacementCookie=(await context.cookies()).find(c=>c.name===authCookieName)
    assert.ok(replacementCookie?.httpOnly&&replacementCookie.value&&replacementCookie.value!==expiredAdmin)
    // Direct fixture POST bypasses LoginForm's window.location.replace.
    // The old document must reject the replacement JWT, even for the same UID,
    // until a genuine new document pins the verified login version.
    const replaced=await call(page,'/api/auth/me')
    assert.equal(replaced.status,409)
    // The old account boundary may concurrently replace its location with
    // /settings/accounts. Do not race that retirement with a second goto.
    // Close only the retired fixture document; preserve the same browser
    // context and its real replacement HttpOnly cookie for the fresh document.
    await page.close()
    page=await context.newPage()
    assert.equal((await context.cookies()).find(c=>c.name===authCookieName)?.value,replacementCookie.value)
    assert.equal(await db.webAccountContainer.count(),0)
    await page.goto(origin+'/settings',{waitUntil:'domcontentloaded',timeout:120000})
    await waitIdentity(page,a.id)
    const legacyPerformance=await measureIdentity(page,a.id)
    const enrollment=page.waitForResponse(response=>response.url()===origin+endpoint&&response.request().method()==='POST',{timeout:120000})
    await page.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
    const enrolled=await enrollment
    assert.equal(enrolled.status(),200,'establish: '+JSON.stringify(await enrolled.json().catch(()=>null)))
    await page.waitForSelector('html[data-ecfc-account-scope]',{state:'attached',timeout:120000})
    await page.locator('section[aria-labelledby="web-account-heading"]').getByText(a.name,{exact:true}).waitFor({timeout:30000})
    const groupCookie=(await context.cookies()).find(c=>c.name===webAccountCookieName)
    assert.ok(groupCookie&&groupCookie.httpOnly&&groupCookie.secure)
    const oldScope=await page.locator('html').getAttribute('data-ecfc-account-scope')
    assert.ok(oldScope)
    const [containerId,generation]=oldScope.split(':')
    const groupPerformance=await measureIdentity(page,a.id)
    console.info('[isolated dev warmed auth latency ms] '+JSON.stringify({legacy:legacyPerformance,group:groupPerformance}))
    await assertPrivate(page,a,b)
    const draftQaId=randomUUID()
    const draftQaBody={title:'synthetic native draft',content:'Cross-device isolated native text',imageUrls:[],draftId:draftQaId,expectedVersion:null}
    const draftQaPath='/api/posts/draft'
    const lifecycleHeaders={'x-post-draft-lifecycle':'2','content-type':'application/json'}
    const exactDraftPath=draftQaPath+'?id='+draftQaId
    const nativeDraftRequest=(method:string,path=exactDraftPath,data?:unknown)=>fetch(backendOrigin+path,{method,headers:{...nativeHeaders,...lifecycleHeaders},...(data!==undefined?{body:JSON.stringify(data)}:{})})
    if(draftLifecycleQa){
      assert.equal((await nativeDraftRequest('GET',draftQaPath)).status,404)
      await page.goto(origin+'/drafts',{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,a.id)
      // The real legacy /drafts SSR path must expose browser-only deletion
      // without forcing V2 enrollment or altering either account's cloud row.
      const legacyA=await db.postDraft.findUniqueOrThrow({where:{userId:a.id}})
      const legacyB=await db.postDraft.findUniqueOrThrow({where:{userId:b.id}})
      const localKey=postDraftLocalCopyPrefix(a.id)+randomUUID()
      const foreignKey=postDraftLocalCopyPrefix(b.id)+randomUUID()
      const snapshot=JSON.stringify(createStoredPostDraft({boardId:'',title:'Synthetic legacy local copy',content:'isolated local data',richContent:null,imageUrls:[],pendingSticker:null,topicNames:[],expiryType:null},null))
      await page.evaluate(([own,foreign,raw])=>{localStorage.setItem(own,raw);localStorage.setItem(foreign,raw)},[localKey,foreignKey,snapshot])
      await page.reload({waitUntil:'domcontentloaded',timeout:120000})
      const localRegion=page.getByRole('region',{name:'本机独立草稿'})
      await localRegion.getByText('Synthetic legacy local copy',{exact:true}).waitFor({timeout:30000})
      assert.equal(await localRegion.getByText('Synthetic legacy local copy',{exact:true}).count(),1)
      await localRegion.getByRole('button',{name:'删除',exact:true}).click()
      await page.getByRole('dialog',{name:'确认删除这份本机草稿？'}).getByRole('button',{name:'确认删除'}).click()
      await localRegion.getByText('已删除 1 份本机草稿。').waitFor()
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),localKey),null)
      assert.equal(await page.evaluate(key=>localStorage.getItem(key),foreignKey),snapshot)
      assert.deepEqual(await db.postDraft.findUniqueOrThrow({where:{userId:a.id}}),legacyA)
      assert.deepEqual(await db.postDraft.findUniqueOrThrow({where:{userId:b.id}}),legacyB)
      assert.equal(await db.postDraftLifecycleEnrollment.count({where:{userId:a.id}}),0)
      console.info('REAL_LEGACY_DRAFT_LOCAL_DELETE_NO_CLOUD_OR_FOREIGN_MUTATION=PASS')
      const confirmed=page.waitForEvent('dialog',{timeout:30000}).then(async dialog=>{assert.equal(dialog.type(),'confirm');assert.match(dialog.message(),/iOS App/);assert.match(dialog.message(),/發布任何新帖/);assert.match(dialog.message(),/不能切回舊版草稿箱/);await dialog.accept()})
      const enroll=page.waitForResponse(res=>res.url()===origin+draftQaPath&&res.request().method()==='POST',{timeout:30000})
      await page.getByRole('button',{name:'啟用新版草稿箱'}).click()
      await confirmed
      assert.equal((await enroll).status(),200)
      await page.getByRole('region',{name:'草稿箱管理'}).waitFor({timeout:30000})
      await page.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,a.id)
      const created=await nativeDraftRequest('PUT',draftQaPath,draftQaBody)
      assert.equal(created.status,200,'native draft: '+await created.clone().text())
      const visible=await context.request.get(origin+exactDraftPath,{headers:{...lifecycleHeaders,cookie:webAccountCookieName+'='+groupCookie.value,'x-ecfc-account-container':containerId,'x-ecfc-account-generation':generation}})
      assert.equal(visible.status(),200);assert.equal((await visible.json()).drafts[0]?.draft?.title,draftQaBody.title)
    }
    // Exercise the actual recovery editor and account-bound PUT, not a mock.
    const recoveryId='synthetic-rejected-recovery',recoveryEndpoint='/api/posts/'+recoveryId+'/recovery-draft'
    const rejectedAt=new Date(Date.now()-60_000),noticeAt=new Date(rejectedAt.getTime()+1000)
    const recoveryPath='/posts/'+recoveryId+'/edit?rejectionCycle='+rejectedAt.getTime()
    const originalTitle='Synthetic rejected original',savedTitle='Synthetic private recovery draft'
    let recoveryPayload:Record<string,unknown>|undefined
    let reviewedRecoveryPath:string|undefined
    if(rejectedRecoveryQa){
      const board=await db.board.create({data:{name:'Synthetic recovery board',slug:'synthetic-recovery-board'}})
      const due=new Date(rejectedAt.getTime()+24*3600_000)
      await db.post.create({data:{id:recoveryId,authorId:a.id,boardId:board.id,title:originalTitle,content:'Original synthetic recovery content',
        visibility:'PRIVATE',moderationStatus:'REJECTED',reviewedAt:rejectedAt,rejectionReason:'Synthetic review',
        RejectionRetention:{create:{rejectedAt,recoverableUntil:due,nextEligibleAt:due,noticeCommittedAt:noticeAt}}}})
      await page.setViewportSize({width:1280,height:900})
      await page.goto(origin+recoveryPath,{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,a.id)
      const title=page.getByPlaceholder(/\u6807\u9898/).first()
      await title.waitFor({timeout:30000})
      assert.equal(await title.inputValue(),originalTitle)
      await title.fill(savedTitle)
      const saved=page.waitForResponse(res=>res.url()===origin+recoveryEndpoint&&res.request().method()==='PUT',{timeout:30000})
      await page.getByRole('button',{name:/\u6062\u590d\u8349\u7a3f/}).click()
      const response=await saved
      const result=await response.json()
      assert.equal(response.status(),200,JSON.stringify(result))
      assert.equal(result.status,'saved')
      assert.equal(result.version,1)
      recoveryPayload=response.request().postDataJSON()
      const original=await db.post.findUniqueOrThrow({where:{id:recoveryId}})
      assert.equal(original.title,originalTitle);assert.equal(original.moderationStatus,'REJECTED')
      assert.equal((await db.postRejectedRecoveryDraft.findUniqueOrThrow({where:{postId:recoveryId}})).version,1)
      const retry=await call(page,recoveryEndpoint,{method:'PUT',body:recoveryPayload})
      assert.equal(retry.status,200);assert.equal(retry.body.version,1)
      const payload=recoveryPayload as {scope:unknown;snapshot:Record<string,unknown>}
      const stale=await call(page,recoveryEndpoint,{method:'PUT',body:{scope:payload.scope,snapshot:{...payload.snapshot,title:'Stale synthetic save'}}})
      assert.equal(stale.status,409)
      // Verify a fresh rejection through the real authenticated review route.
      const reviewedId='synthetic-reviewed-recovery-b'
      await db.post.create({data:{id:reviewedId,authorId:b.id,boardId:board.id,title:'Synthetic fresh review',
        content:'Synthetic post awaiting review',visibility:'PRIVATE',moderationStatus:'PENDING',publishedAt:null}})
      const review=await call(page,'/api/admin/posts/review',{method:'PATCH',body:{postId:reviewedId,status:'REJECTED',rejectionReason:'Synthetic rejection'}})
      assert.equal(review.status,200,JSON.stringify(review.body))
      const reviewed=await db.post.findUniqueOrThrow({where:{id:reviewedId}})
      assert.equal(reviewed.moderationStatus,'REJECTED')
      assert.ok(reviewed.reviewedAt)
      const cycle=await db.postRejectionRetention.findUniqueOrThrow({where:{postId:reviewedId}})
      assert.equal(cycle.rejectedAt.getTime(),reviewed.reviewedAt.getTime())
      assert.equal(cycle.recoverableUntil.getTime()-cycle.rejectedAt.getTime(),24*3600_000)
      assert.ok(cycle.noticeCommittedAt)
      const key='post-review-result:'+reviewedId+':REJECTED:'+reviewed.reviewedAt.getTime()
      const notices=await db.notification.findMany({where:{recipientId:b.id,key}})
      assert.equal(notices.length,1)
      assert.match(notices[0].content??'',/\u9996\u6b21\u4fdd\u5b58\u6062\u590d\u8349\u7a3f\u622a\u6b62/)
      assert.match(notices[0].content??'',/\u903e\u671f\u4ecd\u53ef\u6309\u539f\u6d41\u7a0b\u7f16\u8f91\u539f\u5e16/)
      reviewedRecoveryPath='/posts/'+reviewedId+'/edit?rejectionCycle='+reviewed.reviewedAt.getTime()
      assert.equal(notices[0].link,reviewedRecoveryPath)
      await page.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,a.id)
      await page.setViewportSize({width:390,height:844})
    }
    const other=await context.newPage();await other.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
    await waitIdentity(other,a.id)
    await page.getByRole('button',{name:/添加帳號|添加账号/}).click()
    await page.locator('input[type=email]').fill(b.email)
    await page.locator('input[name=password]').fill(password)
    const addResponse=page.waitForResponse(response=>response.url()===origin+endpoint&&response.request().method()==='POST'&&response.request().postDataJSON()?.action==='add',{timeout:30000})
    await page.locator('form').filter({has:page.locator('input[name=password]')}).locator('button:not([type]),button[type=submit]').first().click()
    const added=await addResponse
    assert.equal(added.status(),200,'add: '+JSON.stringify(await added.json().catch(()=>null)))
    await waitIdentity(page,b.id)
    await waitIdentity(other,b.id)
    await assertPrivate(page,b,a)
    await nativeMe()
    const refreshed=await fetch(backendOrigin+'/api/mobile/auth/refresh',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({refreshToken:nativeAuth.refreshToken})})
    assert.equal(refreshed.status,200)
    const rotated=await refreshed.json();assert.equal(typeof rotated.accessToken,'string');assert.notEqual(rotated.refreshToken,nativeAuth.refreshToken)
    assert.equal(rotated.user.id,a.id)
    nativeHeaders.authorization='Bearer '+rotated.accessToken
    const meAfterRefresh=await fetch(backendOrigin+'/api/mobile/auth/me',{headers:nativeHeaders})
    assert.equal(meAfterRefresh.status,200)
    assert.deepEqual(rotated.user,(await meAfterRefresh.json()).user)
    await nativeMe()
    const nativeCheckin=await fetch(backendOrigin+'/api/checkin',{headers:nativeHeaders})
    assert.equal(nativeCheckin.status,200);assert.equal((await nativeCheckin.json()).points,a.points)
    const syntheticCookie=webAccountCookieName+'='+groupCookie.value
    // APIRequestContext is a separate HTTP client; unlike Chromium it need not
    // send Secure cookies over loopback HTTP. Use the synthetic cookie directly
    // to prove both valid and stale calls reach the real container gate.
    const currentScope=String(await page.locator('html').getAttribute('data-ecfc-account-scope')).split(':')
    const validApi=await context.request.get(origin+'/api/auth/me',{headers:{cookie:syntheticCookie,'x-ecfc-account-container':currentScope[0],'x-ecfc-account-generation':currentScope[1]}})
    assert.equal(validApi.status(),200);assert.equal((await validApi.json()).user?.id,b.id)
    const mixed=await fetch(backendOrigin+'/api/mobile/auth/me',{headers:{...nativeHeaders,cookie:syntheticCookie,'x-ecfc-account-container':currentScope[0],'x-ecfc-account-generation':currentScope[1]}})
    assert.equal(mixed.status,401)
    if(rejectedRecoveryQa){
      assert.ok(recoveryPayload)
      const deniedRecovery=await context.request.put(origin+recoveryEndpoint,{headers:{cookie:syntheticCookie,'x-ecfc-account-container':currentScope[0],'x-ecfc-account-generation':currentScope[1],origin,'content-type':'application/json'},data:recoveryPayload})
      assert.equal(deniedRecovery.status(),404)
      await page.goto(origin+recoveryPath,{waitUntil:'domcontentloaded',timeout:120000})
      await page.waitForURL(u=>u.pathname==='/notifications',{timeout:120000})
      assert.equal(await page.getByPlaceholder(/\u6807\u9898/).count(),0)
      assert.ok(reviewedRecoveryPath)
      await page.setViewportSize({width:1280,height:900})
      await page.goto(origin+reviewedRecoveryPath,{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,b.id)
      const reviewedTitle=page.getByPlaceholder(/\u6807\u9898/).first()
      await reviewedTitle.waitFor({timeout:30000})
      assert.equal(await reviewedTitle.inputValue(),'Synthetic fresh review')
      await page.getByRole('button',{name:/\u6062\u590d\u8349\u7a3f/}).waitFor({timeout:30000})
      console.info('REAL_REJECTED_RECOVERY_NEW_REVIEW_NOTICE=PASS')
      await page.setViewportSize({width:390,height:844})
      await page.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,b.id)
    }
    const staleHeaders={cookie:syntheticCookie,'x-ecfc-account-container':containerId,'x-ecfc-account-generation':generation,origin,'content-type':'application/json'}
    const staleRead=await context.request.get(origin+'/api/posts/draft',{headers:staleHeaders})
    assert.equal(staleRead.status(),409)
    const staleWrite=await context.request.put(origin+'/api/posts/draft',{headers:staleHeaders,data:{title:'must-not-save'}})
    assert.equal(staleWrite.status(),409)
    assert.equal((await db.postDraft.findUnique({where:{userId:a.id}}))?.title,a.id+'-draft')
    assert.equal((await db.postDraft.findUnique({where:{userId:b.id}}))?.title,b.id+'-draft')
    if(draftLifecycleQa){
      const currentHeaders={...lifecycleHeaders,cookie:syntheticCookie,'x-ecfc-account-container':currentScope[0],'x-ecfc-account-generation':currentScope[1],origin}
      assert.equal((await context.request.get(origin+draftQaPath,{headers:currentHeaders})).status(),404)
      assert.equal((await context.request.post(origin+draftQaPath,{headers:currentHeaders,data:{confirm:'ENABLE_V2'}})).status(),200)
      const invisible=await context.request.get(origin+exactDraftPath,{headers:currentHeaders})
      assert.equal(invisible.status(),200);assert.deepEqual((await invisible.json()).drafts,[])
      const staleDelete=await context.request.delete(origin+draftQaPath,{headers:{...staleHeaders,...lifecycleHeaders},data:{drafts:[{id:draftQaId,version:1}]}})
      assert.equal(staleDelete.status(),409)
      const foreignDelete=await context.request.delete(origin+draftQaPath,{headers:currentHeaders,data:{drafts:[{id:draftQaId,version:1}]}})
      assert.equal(foreignDelete.status(),409)
      assert.equal((await (await nativeDraftRequest('GET')).json()).drafts[0]?.state,'ACTIVE')
    }
    await page.locator('section[aria-labelledby="web-account-heading"]').getByRole('button').filter({hasText:a.name}).first().click()
    await waitIdentity(page,a.id);await waitIdentity(other,a.id)
    if(rejectedRecoveryQa){
      await page.setViewportSize({width:1280,height:900})
      await page.goto(origin+recoveryPath,{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,a.id)
      const recoveredTitle=page.getByPlaceholder(/\u6807\u9898/).first()
      await recoveredTitle.waitFor({timeout:30000})
      assert.equal(await recoveredTitle.inputValue(),savedTitle)
      assert.equal((await db.post.findUniqueOrThrow({where:{id:recoveryId}})).title,originalTitle)
      assert.equal((await db.postRejectedRecoveryDraft.findUniqueOrThrow({where:{postId:recoveryId}})).version,1)
      await page.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
      await waitIdentity(page,a.id)
      await page.setViewportSize({width:390,height:844})
      console.info('REAL_REJECTED_RECOVERY_EDITOR_NETWORK_REPLAY_ACCOUNT_ISOLATION=PASS')
    }
    await assertPrivate(page,a,b,draftLifecycleQa)
    assert.equal(await db.webAccountSlot.count({where:{containerId,revokedAt:null}}),2)
    await page.reload({waitUntil:'domcontentloaded'});await waitIdentity(page,a.id)
    const versionAfter=await page.locator('html').getAttribute('data-ecfc-account-scope');assert.ok(versionAfter?.startsWith(containerId+':'))
    const state=await call(page,endpoint);assert.equal(state.status,200);assert.equal(state.body?.data?.accounts?.length,2)
    assert.ok(!JSON.stringify(state.body).includes(groupCookie.value))
    // Expiry of just the active privileged slot must not remove another
    // already verified account. The container version and other slot remain.
    const activeSlot=await db.webAccountSlot.findUniqueOrThrow({where:{containerId_userId:{containerId,userId:a.id}}})
    await db.webAccountSlot.update({where:{id:activeSlot.id},data:{expiresAt:new Date(Date.now()-1000)}})
    try{
      const recoveryHeaders={cookie:syntheticCookie,'x-ecfc-account-container':state.body.data.view.containerId,'x-ecfc-account-generation':state.body.data.view.generation}
      const recovery=await context.request.get(origin+endpoint,{headers:recoveryHeaders})
      assert.equal(recovery.status(),200)
      const rows=(await recovery.json()).data.accounts
      assert.equal(rows.find((row:{uid:number})=>row.uid===a.uid)?.status,'EXPIRED')
      assert.equal(rows.find((row:{uid:number})=>row.uid===b.uid)?.status,'VALID')
      assert.equal((await context.request.get(origin+'/api/auth/me',{headers:recoveryHeaders})).status(),401)
    }finally{await db.webAccountSlot.update({where:{id:activeSlot.id},data:{expiresAt:activeSlot.expiresAt}})}
    console.info('[isolated account recovery] expired administrator slot retained beside valid member; no business actor admitted')

    if(process.env.DAILY_MUTATION_ADMISSION_QA==='1'){
      const {exerciseDailyMutationAdmission}=await import('./daily-mutation-admission.http.qa')
      await exerciseDailyMutationAdmission(db,backendOrigin)
    }

    if(draftLifecycleQa){
      const view=state.body.data.view
      const ownHeaders={...lifecycleHeaders,cookie:syntheticCookie,'x-ecfc-account-container':view.containerId,'x-ecfc-account-generation':view.generation,origin}
      const removed=await context.request.delete(origin+draftQaPath,{headers:ownHeaders,data:{drafts:[{id:draftQaId,version:1}]}})
      assert.equal(removed.status(),200);assert.deepEqual((await removed.json()).deleted,[draftQaId])
      const gone=await nativeDraftRequest('GET');assert.equal(gone.status,200);assert.equal((await gone.json()).drafts[0]?.state,'DELETED')
      assert.equal((await nativeDraftRequest('PUT',draftQaPath,draftQaBody)).status,409)
      assert.equal((await nativeDraftRequest('PUT',draftQaPath,{...draftQaBody,title:'offline stale autosave',expectedVersion:1})).status,409)
      assert.equal((await (await nativeDraftRequest('GET')).json()).drafts[0]?.state,'DELETED')
      console.info('[isolated actual Next drafts] native create → Web same-owner read; B cannot read/delete; old generation rejected; Web exact delete → native tombstone/no resurrection')
      if(process.env.USER_REWARD_BATCH_REAL_HTTP_QA==='1'){
        const rewardAHeaders={cookie:syntheticCookie,'x-ecfc-account-container':view.containerId,'x-ecfc-account-generation':view.generation,origin,'content-type':'application/json'}
        const aSlot=state.body.data.accounts.find((row:{uid:number})=>row.uid===a.uid).slotId
        const bSlot=state.body.data.accounts.find((row:{uid:number})=>row.uid===b.uid).slotId
        const rewardPath='/api/admin/user-rewards/batch'
        const recipients=['synthetic-batch-recipient-a','synthetic-batch-recipient-b']
        for(const [i,id] of recipients.entries()){
          await db.user.create({data:{id,uid:993601+i,username:id,usernameNormalized:id,nickname:id,passwordHash:'disposable-qa-only',points:100,experience:10,exp:10}})
        }
        const rewardBody={batchId:randomUUID(),expectedOperatorId:a.id,userIds:recipients,experienceAmount:27,registrationFeeAmount:74,reason:'isolated actual batch QA'}
        const anonymous=await fetch(backendOrigin+rewardPath,{method:'POST',headers:{'content-type':'application/json',origin:backendOrigin},body:JSON.stringify(rewardBody),redirect:'manual'})
        assert.ok([401,403].includes(anonymous.status),'anonymous denied: '+anonymous.status)
        const csrf=await context.request.post(origin+rewardPath,{headers:{...rewardAHeaders,origin:'https://foreign.invalid'},data:rewardBody})
        assert.equal(csrf.status(),403)
        const stale=await context.request.post(origin+rewardPath,{headers:staleHeaders,data:rewardBody})
        assert.equal(stale.status(),409)
        const wrong=await context.request.post(origin+rewardPath,{headers:rewardAHeaders,data:{...rewardBody,expectedOperatorId:b.id}})
        assert.equal(wrong.status(),409);assert.equal((await wrong.json()).code,'OPERATOR_CHANGED')
        assert.equal(await db.userReward.count({where:{userId:{in:recipients}}}),0)
        const granted=await context.request.post(origin+rewardPath,{headers:rewardAHeaders,data:rewardBody})
        assert.equal(granted.status(),200,JSON.stringify(await granted.json()))
        const receipt=await granted.json()
        assert.equal(receipt.count,2);assert.equal(receipt.batchId,rewardBody.batchId);assert.equal(receipt.duplicate,false)
        const replay=await context.request.post(origin+rewardPath,{headers:rewardAHeaders,data:{...rewardBody,userIds:[...recipients].reverse()}})
        assert.equal(replay.status(),200)
        const replayBody=await replay.json()
        assert.equal(replayBody.duplicate,true)
        assert.deepEqual(replayBody.rewards.map((r:{rewardId:string})=>r.rewardId),receipt.rewards.map((r:{rewardId:string})=>r.rewardId))
        const bad=await context.request.post(origin+rewardPath,{headers:rewardAHeaders,data:{...rewardBody,registrationFeeAmount:75}})
        assert.equal(bad.status(),409);assert.equal((await bad.json()).code,'IDEMPOTENCY_CONFLICT')
        const switchB=await context.request.post(origin+endpoint,{headers:rewardAHeaders,data:{action:'switch',...view,slotId:bSlot}})
        assert.equal(switchB.status(),200)
        const bScope=(await switchB.json()).data.view
        const rewardBHeaders={...rewardAHeaders,'x-ecfc-account-generation':bScope.generation}
        const denied=await context.request.post(origin+rewardPath,{headers:rewardBHeaders,data:{...rewardBody,expectedOperatorId:b.id,batchId:randomUUID()}})
        assert.equal(denied.status(),403)
        const restoreA=await context.request.post(origin+endpoint,{headers:rewardBHeaders,data:{action:'switch',...bScope,slotId:aSlot}})
        assert.equal(restoreA.status(),200)
        const rows=await db.userReward.findMany({where:{userId:{in:recipients}}})
        assert.equal(rows.length,2)
        for(const id of recipients){
          const user=await db.user.findUniqueOrThrow({where:{id}})
          assert.deepEqual([user.points,user.experience,user.exp],[174,37,37])
          assert.equal(rows.filter(row=>row.userId===id&&row.operatorId===a.id).length,1)
          for(const n of [
            await db.pointLog.count({where:{userId:id,action:'USER_REWARD',points:74,before:100,after:174}}),
            await db.experienceLog.count({where:{userId:id,sourceType:'USER_REWARD',amount:27}}),
            await db.adminActionLog.count({where:{targetUserId:id,adminId:a.id,action:'USER_REWARD'}}),
            await db.notification.count({where:{recipientId:id,key:{startsWith:'user-reward:'}}})
          ])assert.equal(n,1)
        }
        console.info('REAL_USER_REWARD_BATCH_HTTP_SECURITY=PASS')
      }
      return
    }

    // Real material exchange route: wait for its admitted A transaction to block on A's row.
    const materialId='synthetic-next-account-material',requestKey='material-synthetic-next-account-material-qa-exclusive'
    await db.materialRedemption.create({data:{id:materialId,title:'Synthetic isolated account receipt',description:'QA only',cost:7,stockTotal:3,stockRemaining:3,perUserLimit:3,exchangeStartAt:new Date(Date.now()-60_000),exchangeEndAt:new Date(Date.now()+600_000),redeemEndAt:new Date(Date.now()+1_200_000),status:'PUBLISHED',createdByAdminId:a.id,publishedAt:new Date()}})
    const exchangePath='/api/material-redemptions/'+materialId+'/exchange'
    const aView=state.body.data.view,bSlot=state.body.data.accounts.find((row:{uid:number})=>row.uid===b.uid).slotId
    const aHeaders={cookie:syntheticCookie,'x-ecfc-account-container':aView.containerId,'x-ecfc-account-generation':aView.generation,origin,'content-type':'application/json','idempotency-key':requestKey}
    const prewarm=await context.request.get(origin+exchangePath,{headers:aHeaders})
    assert.equal(prewarm.status(),200,'prewarm: '+JSON.stringify(await prewarm.json().catch(()=>null)));assert.equal((await prewarm.json()).order,null)
    let release!:()=>void,locked!:()=>void
    const lockReady=new Promise<void>(resolve=>{locked=resolve}),releaseLock=new Promise<void>(resolve=>{release=resolve})
    const lock=db.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT `id` FROM `User` WHERE `id` = ? FOR UPDATE',a.id)
      locked();await releaseLock
    },{timeout:15000})
    await Promise.race([lockReady,lock.then(()=>{throw Error('lock transaction closed early')})])
    const debit=context.request.post(origin+exchangePath,{headers:aHeaders,data:{idempotencyKey:requestKey,quantity:1},timeout:20000})
    let bView:{containerId:string;generation:string}|undefined
    try{
      const deadline=Date.now()+3500
      let waiting=false
      while(Date.now()<deadline){
        const waits=await db.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM performance_schema.data_lock_waits w JOIN performance_schema.data_locks l ON w.REQUESTING_ENGINE_LOCK_ID=l.ENGINE_LOCK_ID WHERE l.OBJECT_SCHEMA='ecfc_web_account_qa' AND l.OBJECT_NAME='User' AND l.LOCK_DATA LIKE ?",'%'+a.id+'%')
        if(Number(waits[0]?.n)>0){waiting=true;break}await pause(50)
      }
      assert.ok(waiting,'actual A debit transaction must be blocked on its own User row before switching')
      const switched=await context.request.post(origin+endpoint,{headers:aHeaders,data:{action:'switch',...aView,slotId:bSlot},timeout:4000})
      assert.equal(switched.status(),200,'concurrent switch: '+JSON.stringify(await switched.json().catch(()=>null)))
      bView=(await switched.json()).data.view
    }finally{release();await lock}
    const completed=await debit;assert.equal(completed.status(),201,'debit: '+JSON.stringify(await completed.json().catch(()=>null)))
    const order=(await completed.json()).order
    assert.ok(bView)
    const bHeaders={...aHeaders,'x-ecfc-account-generation':bView.generation}
    const deniedOld=await context.request.post(origin+exchangePath,{headers:aHeaders,data:{idempotencyKey:requestKey,quantity:1}})
    assert.equal(deniedOld.status(),409)
    const hiddenReceipt=await context.request.get(origin+exchangePath,{headers:bHeaders})
    assert.equal(hiddenReceipt.status(),200);assert.equal((await hiddenReceipt.json()).order,null)
    const crossRetry=await context.request.post(origin+exchangePath,{headers:bHeaders,data:{idempotencyKey:requestKey,quantity:1}})
    assert.equal(crossRetry.status(),409)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:a.id}})).points,a.points-7)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:b.id}})).points,b.points)
    assert.equal(await db.materialRedemptionOrder.count({where:{materialId}}),1)
    assert.equal((await db.materialRedemptionOrder.findUniqueOrThrow({where:{id:order.id}})).userId,a.id)
    const ledger=await db.pointLog.findMany({where:{businessKey:'material-redemption:'+order.id}})
    assert.equal(ledger.length,1);assert.equal(ledger[0].userId,a.id);assert.equal(ledger[0].before,a.points);assert.equal(ledger[0].after,a.points-7)
    const aSlot=state.body.data.accounts.find((row:{uid:number})=>row.uid===a.uid).slotId
    const back=await context.request.post(origin+endpoint,{headers:bHeaders,data:{action:'switch',...bView,slotId:aSlot}})
    assert.equal(back.status(),200)
    const backView=(await back.json()).data.view
    const againHeaders={...aHeaders,'x-ecfc-account-generation':backView.generation}
    const ownReceipt=await context.request.get(origin+exchangePath,{headers:againHeaders})
    assert.equal(ownReceipt.status(),200);assert.equal((await ownReceipt.json()).order?.id,order.id)
    const retried=await context.request.post(origin+exchangePath,{headers:againHeaders,data:{idempotencyKey:requestKey,quantity:1}})
    assert.equal(retried.status(),200);assert.equal((await retried.json()).order.id,order.id);assert.equal((await retried.json()).duplicate,true)
    assert.equal(await db.materialRedemptionOrder.count({where:{materialId}}),1)
    assert.equal(await db.pointLog.count({where:{businessKey:'material-redemption:'+order.id}}),1)
    assert.equal((await db.materialRedemption.findUniqueOrThrow({where:{id:materialId}})).stockRemaining,2)
    await nativeMe()
    const nativeAfter=await fetch(backendOrigin+'/api/checkin',{headers:nativeHeaders})
    assert.equal(nativeAfter.status,200);assert.equal((await nativeAfter.json()).points,a.points-7)
    console.info('[isolated native bearer] actual native login remained independent of browser A/B switch; mixed account proof rejected')
    console.info('[isolated actual material exchange] confirmed A debit blocked then switched to B; one A order and ledger, B receipt hidden, cross-retry denied, A retry idempotent')
    // Real packet API: synthetic public packet, A's transaction waits on its
    // own account, B becomes current, then the admitted A reward finishes.
    const packetPassword='synthetic-packet-'+randomUUID()
    const packetCreated=await context.request.post(origin+'/api/admin/redemption-codes/packets',{headers:againHeaders,data:{
      name:'Synthetic isolated packet',password:packetPassword,startsAt:new Date(Date.now()-60000).toISOString(),endsAt:new Date(Date.now()+600000).toISOString(),totalSlots:3,perUser:1,publish:true,reward:{type:'POINTS',points:7}
    }})
    assert.equal(packetCreated.status(),201)
    const packetId=(await packetCreated.json()).packet.id
    const packetPath='/api/redemption-codes/packets'
    const looked=await context.request.post(origin+packetPath,{headers:againHeaders,data:{action:'LOOKUP',password:packetPassword}})
    assert.equal(looked.status(),200)
    const packetKey=randomUUID(),claimBody={action:'CLAIM',password:packetPassword,packetId,requestKey:packetKey}
    let releasePacket!:()=>void,packetLocked!:()=>void
    const packetLockReady=new Promise<void>(resolve=>{packetLocked=resolve}),packetRelease=new Promise<void>(resolve=>{releasePacket=resolve})
    const packetLock=db.$transaction(async tx=>{
      await tx.$queryRawUnsafe('SELECT id FROM User WHERE id = ? FOR UPDATE',a.id)
      packetLocked();await packetRelease
    },{timeout:15000})
    await Promise.race([packetLockReady,packetLock.then(()=>{throw Error('packet lock closed early')})])
    const claim=context.request.post(origin+packetPath,{headers:againHeaders,data:claimBody,timeout:20000})
    let packetBView:{containerId:string;generation:string}|undefined
    try{
      const deadline=Date.now()+3500
      let waiting=false
      while(Date.now()<deadline){
        const waits=await db.$queryRawUnsafe<Array<{n:bigint}>>("SELECT COUNT(*) AS n FROM performance_schema.data_lock_waits w JOIN performance_schema.data_locks l ON w.REQUESTING_ENGINE_LOCK_ID=l.ENGINE_LOCK_ID WHERE l.OBJECT_SCHEMA='ecfc_web_account_qa' AND l.OBJECT_NAME='User' AND l.LOCK_DATA LIKE ?",'%'+a.id+'%')
        if(Number(waits[0]?.n)>0){waiting=true;break}await pause(50)
      }
      assert.ok(waiting,'actual packet reward must wait for A row before switch')
      const switched=await context.request.post(origin+endpoint,{headers:againHeaders,data:{action:'switch',...backView,slotId:bSlot},timeout:4000})
      assert.equal(switched.status(),200);packetBView=(await switched.json()).data.view
    }finally{releasePacket();await packetLock}
    const claimed=await claim;assert.equal(claimed.status(),200)
    const receipt=await claimed.json();assert.equal(receipt.pointsAmount,7);assert.ok(packetBView)
    const packetBHeaders={...againHeaders,'x-ecfc-account-generation':packetBView.generation}
    const staleClaim=await context.request.post(origin+packetPath,{headers:againHeaders,data:claimBody});assert.equal(staleClaim.status(),409)
    const bRecords=await context.request.get(origin+packetPath,{headers:packetBHeaders});assert.equal(bRecords.status(),200)
    assert.ok(!(await bRecords.json()).records.some((row:{id:string})=>row.id===receipt.id))
    const bReceipt=await context.request.get(origin+packetPath+'?receiptId='+receipt.id,{headers:packetBHeaders})
    assert.equal(bReceipt.status(),404)
    assert.equal((await db.redemptionPacketClaim.findUniqueOrThrow({where:{id:receipt.id}})).userId,a.id)
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId}}),1)
    const packetLedger=await db.pointLog.findMany({where:{businessKey:'redemption:packet-'+receipt.id}})
    assert.equal(packetLedger.length,1);assert.equal(packetLedger[0].userId,a.id);assert.equal(packetLedger[0].before,a.points-7);assert.equal(packetLedger[0].after,a.points)
    assert.equal((await db.user.findUniqueOrThrow({where:{id:b.id}})).points,b.points)
    const packetBack=await context.request.post(origin+endpoint,{headers:packetBHeaders,data:{action:'switch',...packetBView,slotId:aSlot}})
    assert.equal(packetBack.status(),200)
    const packetAView=(await packetBack.json()).data.view
    const packetAHeaders={...againHeaders,'x-ecfc-account-generation':packetAView.generation}
    const packetRetry=await context.request.post(origin+packetPath,{headers:packetAHeaders,data:claimBody})
    assert.equal(packetRetry.status(),200);assert.equal((await packetRetry.json()).id,receipt.id)
    assert.equal(await db.redemptionPacketClaim.count({where:{packetId}}),1)
    assert.equal(await db.pointLog.count({where:{businessKey:'redemption:packet-'+receipt.id}}),1)
    console.info('[isolated actual packet] A accepted reward remains A across B switch, B owner history/receipt inaccessible, stale write denied, A retry idempotent')

    assert.ok(groupCookie.expires>Date.now()/1000,'group pointer must use durable expiry')
    await context.close();browserContext=undefined
    // Relaunch Chromium against the same isolated disk profile, not transferred
    // cookies/storageState. No real profile or account credentials are used.
    const reopened=await engine.launchPersistentContext(profileDir,browserOptions);browserContext=reopened
    await reopened.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
    const restored=await reopened.newPage();await restored.goto(origin+'/settings/accounts',{waitUntil:'domcontentloaded',timeout:120000})
    await waitIdentity(restored,a.id)
    const restoredScope=await restored.locator('html').getAttribute('data-ecfc-account-scope');assert.ok(restoredScope?.startsWith(containerId+':'))
    const saved=await call(restored,endpoint);assert.equal(saved.status,200);assert.equal(saved.body?.data?.accounts?.length,2)
    console.info('[isolated '+engine.name()+' restart] durable disk profile restored current account and both verified slots')
    await reopened.close();browserContext=undefined
  }catch(error){
    // Only synthetic isolated app logs, never cookie/token or database URL.
    console.error('[isolated app] '+logs.replace(/mysql:\/\/[^\s]+/g,'[isolated-db]').replace(/eyJ[A-Za-z0-9_.-]+/g,'[redacted]'))
    throw error
  }finally{
    await browserContext?.close().catch(()=>undefined)
    await secureProxy?.close()
    if(server)await stopIsolatedServer(server)
    await db.$disconnect()
    // Only restore the known generated change; never overwrite user edits.
    const nextEnv=readFileSync('next-env.d.ts','utf8');if(nextEnv.replaceAll('.next-web-account-isolated-qa/','.next/')===nextEnvBefore)writeFileSync('next-env.d.ts',nextEnvBefore)
    const current=JSON.parse(readFileSync('tsconfig.json','utf8')),before=JSON.parse(tsconfigBefore)
    if(Array.isArray(current.include)){current.include=current.include.filter((v:string)=>v!=='.next-web-account-isolated-qa/types/**/*.ts');current.include.sort();before.include.sort()}
    if(JSON.stringify(current)===JSON.stringify(before))writeFileSync('tsconfig.json',tsconfigBefore)
    // Explicitly verify the test-created temporary directory before recursive cleanup.
    if(existsSync(profileDir)){
      const resolved=realpathSync(profileDir)
      assert.equal(path.dirname(resolved),tempRoot)
      assert.ok(path.basename(resolved).startsWith('ecfc-web-account-browser-'))
      rmSync(resolved,{recursive:true,force:true,maxRetries:3,retryDelay:200})
    }
  }
})
