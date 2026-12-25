import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer, request as requestHttp } from 'node:http'
import { NextRequest } from 'next/server'
import { issueWebAccountEdgeAdmission, verifyWebAccountEdgeAdmission, webAccountAdmissionHeader } from '../lib/web-account-edge-admission'
import { withWebAccountIngress, getWebAccountRequestActor, getWebAccountRecoveryView } from '../lib/web-account-ingress'
import { createWebAccountHandle } from '../lib/web-account-session-fence'
import { webAccountCookieName } from '../lib/web-account-web-policy'
import { middleware } from '../middleware'
import { loadWebAccountDocumentPaths, createWebAccountPageMatcher } from '../lib/web-account-document-paths'

const secret = 'isolated-test-secret-for-edge-admission-2026'
const cookie = createWebAccountHandle().handle
const payload = { cookie, method: 'GET', pathname: '/settings/accounts' }

test('internal admission proof binds the resolved cookie, path and method without raw credential exposure', async () => {
  const token = await issueWebAccountEdgeAdmission(payload, secret)
  assert.ok(token)
  assert.ok(await verifyWebAccountEdgeAdmission(token, payload, secret))
  assert.equal(await verifyWebAccountEdgeAdmission(token, { ...payload, method: 'POST' }, secret), false)
  const asset = await issueWebAccountEdgeAdmission({ ...payload, pathname: '/images/badge.svg', kind: 'asset' }, secret)
  assert.ok(asset)
  assert.equal(await verifyWebAccountEdgeAdmission(asset, { ...payload, pathname: '/images/badge.svg' }, secret), false)
  assert.ok(await verifyWebAccountEdgeAdmission(asset, { ...payload, pathname: '/images/badge.svg', kind: 'asset' }, secret))
  for (const pathname of ['/api/%2e%2e/private','/posts/a%2Fb','/posts/a%5Cb','/posts/%252e%252e','/%61pi/private','/posts//fixture']) {
    assert.equal(await issueWebAccountEdgeAdmission({ ...payload, pathname }, secret), null)
  }
  assert.ok(await issueWebAccountEdgeAdmission({ ...payload, pathname: '/music/live/tours/fixture/%E6%B7%B1%E5%9C%B3/2026-12-22' }, secret))
  assert.equal(await verifyWebAccountEdgeAdmission(token, { ...payload, pathname: '/api/private' }, secret), false)
  assert.equal(await verifyWebAccountEdgeAdmission(token, { ...payload, cookie: createWebAccountHandle().handle }, secret), false)
  assert.equal(await verifyWebAccountEdgeAdmission(token, payload, 'different-key'), false)
  assert.equal(await issueWebAccountEdgeAdmission(payload, undefined), null)
  assert.equal(await issueWebAccountEdgeAdmission({ ...payload, pathname: '/_next/static/../api/private' }, secret), null)
  const body = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString())
  assert.equal(JSON.stringify(body).includes(cookie), false)
  assert.equal(body.userId, undefined)
})

test('real HTTP ingress admits only the exact settings document, protected view requests and canonical public assets', async () => {
  const a = { userId: 'fixture-a', slotId: 'a', containerId: 'group-a', generation: 3 }
  const handler = withWebAccountIngress(async (req, res) => {
    const proof = req.headers[webAccountAdmissionHeader]
    const signed = typeof proof === 'string' &&
      await verifyWebAccountEdgeAdmission(proof, { cookie, method: req.method ?? '', pathname: req.url?.split('?')[0] ?? '' }, secret)
    const assetSigned = typeof proof === 'string' && await verifyWebAccountEdgeAdmission(proof, { cookie, method: req.method ?? '', pathname: req.url?.split('?')[0] ?? '', kind: 'asset' }, secret)
    res.end(JSON.stringify({ signed, userId: getWebAccountRequestActor()?.userId ?? null, rawHeader: proof === 'forged', ...(assetSigned ? { assetSigned } : {}) }))
  }, async (value) => value === cookie ? a : null, () => true, () => secret, undefined, loadWebAccountDocumentPaths(process.cwd(), true))
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const nav = { accept: 'text/html,application/xhtml+xml', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  const call = (path: string, headers: Record<string, string> = {}, method = 'GET', c: string | null = cookie) =>
    new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
      const req = requestHttp({ host: '127.0.0.1', port: addr.port, path, method, headers: {
        ...(c ? { cookie: webAccountCookieName + '=' + c } : {}), ...headers,
      } }, res => {
        let data = ''; res.setEncoding('utf8')
        res.on('data', (chunk) => { data += String(chunk) })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) }))
      })
      req.on('error', reject); req.end()
    })
  try {
    const doc = await call('/settings/accounts', { ...nav, [webAccountAdmissionHeader]: 'forged' })
    assert.deepEqual(doc, { status: 200, body: { signed: true, userId: a.userId, rawHeader: false } })
    assert.equal((await call('/settings/accounts', { ...nav, rsc: '1' })).status, 409)
    assert.equal((await call('/settings/accounts?_rsc=123', nav)).status, 409)
    assert.equal((await call('/settings/accounts', nav, 'POST')).status, 409)
    assert.equal((await call('/api/private', nav)).status, 409)
    for (const path of ['/profile?edit=1','/angel-gift','/posts/fixture','/music/live/tours/fixture/%E6%B7%B1%E5%9C%B3/2026-12-22']) {
      assert.deepEqual((await call(path, nav)).body,{ signed:true,userId:a.userId,rawHeader:false })
      assert.equal((await call(path,{...nav,rsc:'1'})).status,409)
    }
    assert.equal((await call('/profile',{accept:'text/html'})).status,409)
    assert.equal((await call('/profile?_rsc=fixture',nav)).status,409)
    assert.equal((await call('/profile?x=?&_rsc=fixture',nav)).status,409)
    assert.equal((await call('/login',nav)).status,303)
    assert.equal((await call('/uploads/site/test.png',nav)).status,409)
    assert.deepEqual((await call('/badge-foil/card-engraving.svg')).body,{signed:false,userId:null,rawHeader:false,assetSigned:true})
    assert.equal((await call('/badge-foil/not-shipped.svg')).status,409)
    // A native audio element cannot send custom headers. The exact read route
    // may carry only a non-secret view assertion, verified against the cookie.
    const audio='/api/angel-gift/cd-preview/fixture/audio?revision=fixture&ecfcAccountView=group-a&ecfcAccountGeneration=3'
    assert.deepEqual((await call(audio)).body,{signed:true,userId:a.userId,rawHeader:false})
    assert.equal((await call(audio.replace('Generation=3','Generation=2'))).status,409)
    assert.equal((await call(audio+'&ecfcAccountGeneration=3')).status,409)
    assert.equal((await call(audio,{},'POST')).status,409)
    assert.equal((await call(audio,{},'GET',null)).status,409)
    assert.equal((await call('/api/private?ecfcAccountView=group-a&ecfcAccountGeneration=3')).status,409)
    assert.equal((await call(audio,{'x-ecfc-account-container':'group-a','x-ecfc-account-generation':'2'})).status,409)
    const full='/api/music/songs/fixture/playback/audio?ecfcAccountView=group-a&ecfcAccountGeneration=3'
    assert.equal((await call(full)).body.userId,a.userId)
    assert.equal((await call('/settings/accounts', nav, 'GET', createWebAccountHandle().handle)).status, 401)
    assert.equal((await call('/api/private', { 'x-ecfc-account-container': a.containerId, 'x-ecfc-account-generation': '2' })).status, 409)
    assert.equal((await call('/api/private', { 'x-ecfc-account-container': a.containerId, 'x-ecfc-account-generation': '3' })).body.signed, true)
    assert.deepEqual((await call('/_next/static/chunks/a.js')).body, { signed: false, userId: null, rawHeader: false })
    const dynamicChunk = '/_next/static/chunks/app/games/%5Bslug%5D/page-d1a75e82277c894f.js'
    for (const chunk of [dynamicChunk,dynamicChunk.replace('%5Bslug%5D','%5bslug%5d'),dynamicChunk.replace('%5Bslug%5D','[slug]')]) {
      assert.deepEqual(await call(chunk), { status: 200, body: { signed: false, userId: null, rawHeader: false } })
    }
    for (const unsafe of [
      dynamicChunk+'?_rsc=1', dynamicChunk.replace('%5Bslug%5D','%255Bslug%255D'),
      dynamicChunk.replace('%5Bslug%5D','%5B%2e%2e%5D'), dynamicChunk.replace('%5Bslug%5D','%5Bslug%2Fapi%5D'),
      dynamicChunk.replace('%5Bslug%5D','%5Bslug%5Capi%5D'), dynamicChunk.replace('%5Bslug%5D','%5Bslug%3Fapi%5D'),
      dynamicChunk.replace('%5Bslug%5D','%5Bslug%23api%5D'), dynamicChunk.replace('/games/','/../api/'),
      dynamicChunk.replace('/chunks/app/','/'), dynamicChunk.replace('.js','.rsc'), '/api/private/%5Bslug%5D/page.js',
    ]) assert.equal((await call(unsafe)).status,409,unsafe)
    assert.equal((await call(dynamicChunk,{rsc:'1'})).status,409)
    assert.equal((await call(dynamicChunk,{},'POST')).status,409)
    assert.equal((await call(dynamicChunk,{authorization:'Bearer synthetic'})).status,401)
    assert.notEqual((await call(dynamicChunk,{cookie:webAccountCookieName+'='+cookie+'; '+webAccountCookieName+'='+cookie})).status,200)
    assert.equal((await call('/_next/static/../api/private')).status, 409)
    assert.equal((await call('/_next/image')).status, 409)
    assert.equal((await call('/api/private', { [webAccountAdmissionHeader]: 'forged' }, 'GET', null)).body.rawHeader, false)
    for (const path of ['/api/auth/login', '/api/auth/register', '/api/auth/logout']) {
      const managed = await call(path, { 'x-ecfc-account-container': a.containerId, 'x-ecfc-account-generation': '3' }, 'POST')
      assert.equal(managed.status, 409)
      assert.equal(managed.body.code, 'WEB_ACCOUNT_MANAGEMENT_REQUIRED')
      assert.equal((await call(path, {}, 'POST', null)).status, 200)
    }
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('Edge middleware only accepts the short-lived Node proof, and strips it from downstream headers', async () => {
  const previousSecret = process.env.JWT_SECRET
  const previousFlag = process.env.WEB_MULTI_ACCOUNT_V1
  process.env.JWT_SECRET = secret
  process.env.WEB_MULTI_ACCOUNT_V1 = '1'
  try {
    const token = await issueWebAccountEdgeAdmission(payload, secret)
    assert.ok(token)
    const url = 'https://ecfc.fans/settings/accounts'
    const make = (value?: string) => new NextRequest(url, { headers: {
      cookie: webAccountCookieName + '=' + cookie, ...(value ? { [webAccountAdmissionHeader]: value } : {}),
    } })
    assert.equal((await middleware(make())).status, 401)
    assert.equal((await middleware(make('forged'))).status, 401)
    const response = await middleware(make(token))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('x-middleware-next'), '1')
    assert.equal(response.headers.get('x-middleware-request-' + webAccountAdmissionHeader), null)
    assert.match(response.headers.get('cache-control') ?? '', /no-store/)
    const assetPath='/easmusic/album-cover-placeholder.svg'
    const assetProof=await issueWebAccountEdgeAdmission({ ...payload, pathname:assetPath, kind:'asset' },secret)
    assert.ok(assetProof)
    const assetResponse=await middleware(new NextRequest('https://ecfc.fans'+assetPath,{headers:{cookie:webAccountCookieName+'='+cookie,[webAccountAdmissionHeader]:assetProof}}))
    assert.equal(assetResponse.status,200)
    assert.match(assetResponse.headers.get('cache-control')??'',/immutable/)
    assert.equal((await middleware(make(assetProof))).status,401)
    process.env.WEB_MULTI_ACCOUNT_V1 = '0'
    assert.equal((await middleware(make(token))).status, 401)
    const existing=await issueWebAccountEdgeAdmission({...payload,kind:'existing'},secret)
    assert.ok(existing);assert.equal((await middleware(make(existing))).status,200)
    const existingAsset=await issueWebAccountEdgeAdmission({...payload,pathname:assetPath,kind:'existing-asset'},secret)
    assert.ok(existingAsset);assert.equal((await middleware(make(existingAsset))).status,401)
    assert.equal((await middleware(new NextRequest('https://ecfc.fans'+assetPath,{headers:{cookie:webAccountCookieName+'='+cookie,[webAccountAdmissionHeader]:existingAsset}}))).status,200)
    const write=await issueWebAccountEdgeAdmission({...payload,method:'POST',pathname:'/api/private',kind:'existing'},secret)
    assert.ok(write)
    assert.equal(await verifyWebAccountEdgeAdmission(write,{...payload,method:'POST',pathname:'/api/private',kind:'existing'},secret),true)
    assert.equal(await verifyWebAccountEdgeAdmission(write,{...payload,method:'POST',pathname:'/api/private'},secret),false)
  } finally {
    if (previousSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = previousSecret
    if (previousFlag === undefined) delete process.env.WEB_MULTI_ACCOUNT_V1
    else process.env.WEB_MULTI_ACCOUNT_V1 = previousFlag
  }
})
test('expired or absent active slot receives only a browser-scoped recovery document, never a business actor', async () => {
  const recovery = { containerId: 'recovery-group', generation: 7 }
  const handle = createWebAccountHandle().handle
  const handler = withWebAccountIngress(async (req, res) => {
    const proof = req.headers[webAccountAdmissionHeader]
    const signed = typeof proof === 'string' &&
      await verifyWebAccountEdgeAdmission(proof, { cookie: handle, method: req.method ?? '', pathname: req.url?.split('?')[0] ?? '' }, secret)
    res.end(JSON.stringify({ signed, actor: getWebAccountRequestActor() ?? null, recovery: getWebAccountRecoveryView() ?? null }))
  }, async () => null, () => true, () => secret, async (value) => value === handle ? recovery : null, loadWebAccountDocumentPaths(process.cwd(), true))
  const server = createServer((req, res) => { void handler(req, res) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const nav = { accept: 'text/html', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }
  const view = { 'x-ecfc-account-container': recovery.containerId, 'x-ecfc-account-generation': String(recovery.generation) }
  const call = (path: string, headers: Record<string,string> = {}, method = 'GET', value = handle) =>
    new Promise<{ status: number; body: Record<string, unknown> }>((resolve, reject) => {
      const req = requestHttp({ host:'127.0.0.1',port:addr.port,path,method,headers:{cookie:webAccountCookieName+'='+value,...headers} },res=>{
        let body='';res.setEncoding('utf8');res.on('data',chunk=>{body+=String(chunk)});res.on('end',()=>resolve({status:res.statusCode??0,body:JSON.parse(body)}))
      });req.on('error',reject);req.end()
    })
  try {
    assert.deepEqual(await call('/settings/accounts',nav), { status:200,body:{ signed:true,actor:null,recovery } })
    assert.equal((await call('/settings/accounts',{...nav,rsc:'1'})).status,401)
    assert.equal((await call('/settings/accounts',view)).status,401)
    assert.equal((await call('/settings/accounts',nav,'POST')).status,401)
    assert.equal((await call('/api/balance',view)).status,401)
    assert.equal((await call('/profile',nav)).status,303)
    assert.equal((await call('/api/balance',nav)).status,401)
    assert.equal((await call('/settings/accounts',nav,'GET',createWebAccountHandle().handle)).status,401)
    assert.deepEqual((await call('/api/auth/web-accounts',view)).body,{signed:false,actor:null,recovery:null})
  } finally { server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve())) }
})

test('actual app page and asset catalog denies handlers, uploads, unlisted files and path disguises', () => {
  const paths=loadWebAccountDocumentPaths(process.cwd(),true)
  assert.ok(paths.isPage('/'))
  assert.ok(paths.isPage('/profile'))
  assert.ok(paths.isPage('/angel-gift'))
  assert.ok(paths.isPage('/music/live/tours/tour/%E6%B7%B1%E5%9C%B3/2026-12-22'))
  for (const path of ['/api/auth/me','/uploads/site/logo.png','/_next/image','/profile%2fedit','/%70rofile','/posts/%2e%2e','/posts/fixture/unknown']) assert.equal(paths.isPage(path),false)
  assert.ok(paths.isStaticAsset('/fonts/museum-signature-brand.woff2'))
  assert.ok(paths.isStaticAsset('/badge-foil/card-engraving.svg'))
  for (const path of ['/uploads/site/logo.png','/api/private','/beethoven-market-qa-landscape.png','/_next/image']) assert.equal(paths.isStaticAsset(path),false)
  const matcher=createWebAccountPageMatcher(['/page','/admin/users/[id]/page','/api/auth/me/route','/uploads/site/[fileName]/route'])
  assert.ok(matcher('/admin/users/synthetic'))
  assert.equal(matcher('/api/auth/me'),false)
  assert.equal(matcher('/uploads/site/synthetic'),false)
})


test('new document distinguishes revoked group, recoverable slot and database outage without clearing on stale requests', async () => {
  const active = {userId:'fixture-owner',slotId:'fixture-slot',containerId:'fixture-group',generation:2}
  const recovery = {containerId:active.containerId,generation:3}
  let status: 'active'|'recovery'|'invalid'|'outage' = 'active'
  let calls=0
  const handler=withWebAccountIngress(async (_req,res)=>{
    res.end(JSON.stringify({actor:getWebAccountRequestActor()??null,recovery:getWebAccountRecoveryView()??null}))
  },async()=>null,()=>true,undefined,undefined,loadWebAccountDocumentPaths(process.cwd(),true),undefined,async()=> {
    calls++
    if(status==='outage')throw new Error('synthetic DB unavailable')
    return status==='active'?{kind:'active',actor:active}:status==='recovery'?{kind:'recovery',view:recovery}:{kind:'invalid'}
  })
  const server=createServer((req,res)=>{void handler(req,res)})
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const addr=server.address();assert.ok(addr&&typeof addr!=='string')
  const nav={accept:'text/html','sec-fetch-mode':'navigate','sec-fetch-dest':'document'}
  const call=(path:string,headers:Record<string,string>={},method='GET',form?:string) => new Promise<{status:number;headers:import('node:http').IncomingHttpHeaders;body:Record<string,unknown>;html?:string}>((resolve,reject)=>{
    const req=requestHttp({host:'127.0.0.1',port:addr.port,path,method,headers:{cookie:webAccountCookieName+'='+cookie,...headers}},res=>{
      let data='';res.setEncoding('utf8');res.on('data',chunk=>data+=String(chunk));res.on('end',()=>resolve({status:res.statusCode??0,headers:res.headers,body:res.headers['content-type']?.includes('json')||!res.headers['content-type']?JSON.parse(data):{},...(res.headers['content-type']?.includes('html')?{html:data}:{})}))
    });req.on('error',reject);req.end(form)
  })
  try{
    assert.deepEqual((await call('/profile',nav)).body,{actor:active,recovery:null})
    status='recovery'
    const recover=await call('/settings/accounts',nav)
    assert.equal(recover.status,200);assert.deepEqual(recover.body,{actor:null,recovery});assert.equal(recover.headers['set-cookie'],undefined)
    assert.equal((await call('/profile',nav)).headers.location,'/settings/accounts')
    status='outage'
    const outage=await call('/profile',nav)
    assert.equal(outage.status,503);assert.equal(outage.headers['set-cookie'],undefined)
    status='invalid'
    const invalid=await call('/profile',nav)
    assert.equal(invalid.status,401);assert.equal(invalid.headers['set-cookie'],undefined)
    const form=invalid.html?.match(/name="view" value="([a-f0-9]{64})"/)?.[1]
    assert.ok(form);assert.ok(!invalid.html?.includes(cookie))
    const origin='http://127.0.0.1:'+addr.port
    const formHeaders={origin,'sec-fetch-site':'same-origin','content-type':'application/x-www-form-urlencoded'}
    const action='/api/auth/web-accounts/recover-invalid'
    assert.equal((await call(action,{...formHeaders,origin:'https://other.example'},'POST','view='+form)).status,409)
    assert.equal((await call(action,formHeaders,'POST','view='+'a'.repeat(64))).status,409)
    status='active'
    const replacement=await call(action,formHeaders,'POST','view='+form)
    assert.equal(replacement.status,303);assert.equal(replacement.headers.location,'/settings/accounts');assert.equal(replacement.headers['set-cookie'],undefined)
    status='outage'
    assert.equal((await call(action,formHeaders,'POST','view='+form)).status,503)
    status='invalid'
    const cleared=await call(action,formHeaders,'POST','view='+form)
    assert.equal(cleared.status,303);assert.equal(cleared.headers.location,'/login')
    assert.deepEqual(cleared.headers['set-cookie'],[webAccountCookieName+'=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0'])
    const before=calls
    for(const [path,headers,method] of [['/api/private',nav,'GET'],['/profile',{...nav,rsc:'1'},'GET'],['/profile',nav,'POST']] as const){
      const stale=await call(path,headers,method);assert.equal(stale.status,401);assert.equal(stale.headers['set-cookie'],undefined)
    }
    assert.equal(calls,before)
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
})

test('Node continues existing group admission during enrollment pause with a distinct proof',async()=>{
  const actor={userId:'fixture-existing',slotId:'fixture-slot',containerId:'fixture-group',generation:5}
  const handler=withWebAccountIngress(async(req,res)=>{
    const proof=req.headers[webAccountAdmissionHeader]
    const valid=typeof proof==='string'&&await verifyWebAccountEdgeAdmission(proof,{cookie,method:req.method??'',pathname:req.url??'',kind:'existing'},secret)
    res.end(JSON.stringify({valid,actor:getWebAccountRequestActor()}))
  },async()=>actor,()=>true,()=>secret,undefined,undefined,undefined,undefined,()=>false)
  const server=createServer((req,res)=>{void handler(req,res)})
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  const addr=server.address();assert.ok(addr&&typeof addr!=='string')
  try{
    const result=await fetch('http://127.0.0.1:'+addr.port+'/api/private',{method:'POST',headers:{cookie:webAccountCookieName+'='+cookie,'x-ecfc-account-container':actor.containerId,'x-ecfc-account-generation':'5'}})
    assert.equal(result.status,200);assert.deepEqual(await result.json(),{valid:true,actor})
    const rejected=await fetch('http://127.0.0.1:'+addr.port+'/api/private',{method:'POST',headers:{cookie:webAccountCookieName+'='+cookie,'x-ecfc-account-container':actor.containerId,'x-ecfc-account-generation':'4'}})
    assert.equal(rejected.status,409)
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
})
