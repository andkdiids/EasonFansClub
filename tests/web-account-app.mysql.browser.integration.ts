import assert from 'node:assert/strict'
import test from 'node:test'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { readFileSync,writeFileSync,existsSync,readdirSync } from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { chromium,type Page } from 'playwright'
import { hashPassword } from '../lib/password'
import { isIsolatedWebAccountQa } from '../lib/web-account-qa-env'
import { webAccountCookieName } from '../lib/web-account-web-policy'

const url=process.env.WEB_ACCOUNT_TEST_DATABASE_URL
const parsed=url?new URL(url):null
const isolated=process.env.WEB_ACCOUNT_REAL_APP_QA==='1'&&parsed?.hostname==='127.0.0.1'&&parsed.pathname==='/ecfc_web_account_qa'
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms))
async function freePort(){
  const server=createServer();await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const address=server.address();assert.ok(address&&typeof address!=='string')
  const port=address.port;await new Promise<void>(resolve=>server.close(()=>resolve()));return port
}
function isolatedEnv(port:number){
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
  Object.assign(env,{NODE_ENV:'development',HOST:'127.0.0.1',PORT:String(port),WEB_ACCOUNT_APP_QA:'1',WEB_MULTI_ACCOUNT_V1:'1',
    WEB_ACCOUNT_TEST_DATABASE_URL:url,DATABASE_URL:url,JWT_SECRET:'isolated-real-next-account-qa-secret-20261222',
    NEXT_TELEMETRY_DISABLED:'1',NEXT_PUBLIC_SITE_URL:'http://127.0.0.1:'+port,WEB_ACCOUNT_MEMBER_SECONDS:'2592000'})
  assert.ok(isIsolatedWebAccountQa(env));return env
}
const a={id:'synthetic-next-admin-a',uid:992011,email:'qa-a@example.invalid',name:'Synthetic Admin A',points:111,role:'SUPER_ADMIN' as const}
const b={id:'synthetic-next-user-b',uid:992012,email:'qa-b@example.invalid',name:'Synthetic Member B',points:999,role:'USER' as const}
const password='qa-synthetic-only-2026!'
const endpoint='/api/auth/web-accounts'
async function call(page:Page,path:string,init?:{method:string;body?:unknown}){
  return page.evaluate(async({path,init})=>{
    const response=await fetch(path,{cache:'no-store',credentials:'same-origin',...(init?{method:init.method,headers:{'content-type':'application/json'},body:JSON.stringify(init.body)}:{})})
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
async function assertPrivate(page:Page,own:typeof a|typeof b,other:typeof a|typeof b){
  const me=await call(page,'/api/auth/me'),draft=await call(page,'/api/posts/draft'),notices=await call(page,'/api/notifications?pageSize=20'),admin=await call(page,'/api/admin/security-settings/web-accounts'),checkin=await call(page,'/api/checkin')
  assert.equal(me.status,200);assert.equal(me.body?.user?.id,own.id)
  assert.equal(draft.status,200);assert.equal(draft.body?.draft?.title,own.id+'-draft')
  assert.equal(notices.status,200);assert.ok(JSON.stringify(notices.body).includes(own.id+'-notice'));assert.ok(!JSON.stringify(notices.body).includes(other.id+'-notice'))
  assert.equal(admin.status,own.role==='SUPER_ADMIN'?200:403)
  assert.equal(checkin.status,200);assert.equal(checkin.body?.points,own.points)
}

test('real Next document, existing login, add, two tabs, stale writes, admin permission and private business reads', {skip:!isolated,timeout:420000},async()=>{
  const db=new PrismaClient({datasources:{db:{url}}})
  const port=await freePort(),origin='http://127.0.0.1:'+port
  let server:ReturnType<typeof spawn>|undefined
  let browser:Awaited<ReturnType<typeof chromium.launch>>|undefined
  let logs=''
  const nextEnvBefore=readFileSync('next-env.d.ts','utf8'),tsconfigBefore=readFileSync('tsconfig.json','utf8')
  try{
    const passwordHash=await hashPassword(password)
    for(const u of [a,b]){
      await db.user.create({data:{id:u.id,uid:u.uid,username:u.id,usernameNormalized:u.id,nickname:u.name,email:u.email,emailVerifiedAt:new Date(),points:u.points,role:u.role,passwordHash,Profile:{create:{displayName:u.name}}}})
      await db.notification.create({data:{recipientId:u.id,type:'SYSTEM',title:u.id+'-notice'}})
      await db.postDraft.create({data:{userId:u.id,title:u.id+'-draft',content:u.id+'-private',imageUrls:[]}})
    }
    server=spawn(process.execPath,['--max-old-space-size=3072','--import','tsx','server.ts'],{cwd:process.cwd(),env:isolatedEnv(port),windowsHide:true,stdio:['ignore','pipe','pipe']})
    const capture=(chunk:Buffer)=>{logs=(logs+chunk.toString()).slice(-12000)}
    server.stdout?.on('data',capture);server.stderr?.on('data',capture)
    for(let i=0;i<120&&!logs.includes('Next + realtime server listening');i++){if(server.exitCode!==null)throw Error('isolated app exited');await pause(500)}
    assert.ok(logs.includes('Next + realtime server listening'),'real app did not listen')
    browser=await chromium.launch();const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'})
    await context.route('**/*',route=>{const target=new URL(route.request().url());return target.origin===origin?route.continue():route.abort()})
    const page=await context.newPage()
    await page.goto(origin+'/login',{waitUntil:'domcontentloaded',timeout:120000})
    const login=await call(page,'/api/auth/login',{method:'POST',body:{identifierType:'email',identifier:a.email,password}})
    assert.equal(login.status,200)
    assert.equal(login.body?.user?.id,a.id)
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
    await assertPrivate(page,a,b)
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
    const staleHeaders={'x-ecfc-account-container':containerId,'x-ecfc-account-generation':generation,origin,'content-type':'application/json'}
    const staleRead=await context.request.get(origin+'/api/posts/draft',{headers:staleHeaders})
    assert.equal(staleRead.status(),409)
    const staleWrite=await context.request.put(origin+'/api/posts/draft',{headers:staleHeaders,data:{title:'must-not-save'}})
    assert.equal(staleWrite.status(),409)
    assert.equal((await db.postDraft.findUnique({where:{userId:a.id}}))?.title,a.id+'-draft')
    assert.equal((await db.postDraft.findUnique({where:{userId:b.id}}))?.title,b.id+'-draft')
    await page.locator('section[aria-labelledby="web-account-heading"]').getByRole('button').filter({hasText:a.name}).first().click()
    await waitIdentity(page,a.id);await waitIdentity(other,a.id)
    await assertPrivate(page,a,b)
    assert.equal(await db.webAccountSlot.count({where:{containerId,revokedAt:null}}),2)
    await page.reload({waitUntil:'domcontentloaded'});await waitIdentity(page,a.id)
    const versionAfter=await page.locator('html').getAttribute('data-ecfc-account-scope');assert.ok(versionAfter?.startsWith(containerId+':'))
    const state=await call(page,endpoint);assert.equal(state.status,200);assert.equal(state.body?.data?.accounts?.length,2)
    assert.ok(!JSON.stringify(state.body).includes(groupCookie.value))
    await context.close()
  }catch(error){
    // Only synthetic isolated app logs, never cookie/token or database URL.
    console.error('[isolated app] '+logs.replace(/mysql:\/\/[^\s]+/g,'[isolated-db]').replace(/eyJ[A-Za-z0-9_.-]+/g,'[redacted]'))
    throw error
  }finally{
    await browser?.close()
    if(server&&server.exitCode===null){server.kill();await Promise.race([new Promise<void>(resolve=>server!.once('exit',()=>resolve())),pause(3000)])}
    await db.$disconnect()
    // Only restore the known generated change; never overwrite user edits.
    const nextEnv=readFileSync('next-env.d.ts','utf8');if(nextEnv.replaceAll('.next-web-account-isolated-qa/','.next/')===nextEnvBefore)writeFileSync('next-env.d.ts',nextEnvBefore)
    const current=JSON.parse(readFileSync('tsconfig.json','utf8')),before=JSON.parse(tsconfigBefore)
    if(Array.isArray(current.include)){current.include=current.include.filter((v:string)=>v!=='.next-web-account-isolated-qa/types/**/*.ts');current.include.sort();before.include.sort()}
    if(JSON.stringify(current)===JSON.stringify(before))writeFileSync('tsconfig.json',tsconfigBefore)
  }
})
