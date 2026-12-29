import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import Module from 'node:module'
import { Readable } from 'node:stream'
import { test } from 'node:test'
import { SignJWT } from 'jose'

test('native upload ingress is method-scoped; real profile multipart and signed native session remain account-bound', {timeout:120_000}, async t => {
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.VOICE_COMMENT_RUNTIME_ENABLED='1'
  process.env.VOICE_COMMENT_RELEASE_READY='1'
  const users = new Map(['native-a','native-b'].map(id=>[id,{id,uid:id==='native-a'?1001:1002,nickname:id,role:'USER' as const,avatarUrl:null,backgroundUrl:null,Profile:{avatarUrl:null,backgroundUrl:null}}]))
  const revoked=new Set<string>()
  const writes: {owner:string;kind:string;url:string}[]=[]
  const uploads: string[]=[]
  let cookieUser:string|null=null
  const update=({where,data}:{where:{id:string};data:Record<string,string>})=>({owner:where.id,data,part:'user'})
  const upsert=({where,update}:{where:{userId:string};update:Record<string,string|null>})=>({owner:where.userId,data:update,part:'profile'})
  const prisma={
    mobileAuthSession:{findFirst:async({where}:{where:{id:string;userId:string;revokedAt:null;expiresAt:{gt:Date}}})=>{assert.equal(where.revokedAt,null);assert.ok(where.expiresAt.gt instanceof Date);return users.has(where.userId)&&where.id===`session-${where.userId}`&&!revoked.has(where.id)?{userId:where.userId}:null}},
    user:{findUnique:async({where}:{where:{id:string}})=>users.get(where.id),findFirst:async({where}:{where:{id:string}})=>{const u=users.get(where.id);return u?{...u,status:"ACTIVE",isDeleted:false,nicknameModerationStatus:"APPROVED",nicknameViolationDisplay:null}:null},update},
    profile:{upsert},
    rateLimitLog:{upsert:async()=>({count:1,expiresAt:new Date(Date.now()+60_000)}),deleteMany:async()=>({count:0})},
    siteSetting:{findUnique:async()=>null},
    $transaction:async(ops: ReturnType<typeof update>[])=>{
      assert.ok(Array.isArray(ops));assert.equal(ops.length,2);assert.equal(ops[0].owner,ops[1].owner)
      const u=users.get(ops[0].owner)!;Object.assign(u,ops[0].data);Object.assign(u.Profile,ops[1].data)
      const [kind,url]=Object.entries(ops[0].data)[0];writes.push({owner:u.id,kind,url})
      return ops
    },
  }
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
  const original=loader._load
  loader._load=function(request,parent,isMain){
    if(request==='@/lib/prisma'||request==='./prisma') return {prisma}
    if(request==='@/lib/auth') return {getCurrentUser:async()=>cookieUser?users.get(cookieUser):null,getCurrentUserById:async(id:string)=>users.get(id)||null,isAuthServiceUnavailableError:()=>false,invalidateCurrentUserCache:()=>undefined}
    if(request==='@/lib/tencent-cos'||request==='./tencent-cos')return {uploadToCos:async({key,body}:{key:string;body:Buffer})=>{assert.ok(Buffer.isBuffer(body)&&body.length>0);uploads.push(key);return 'https://media.fixture.invalid/'+key},deleteFromCos:async()=>undefined,getCosUrl:(key:string)=>'https://media.fixture.invalid/'+key,missingCosConfig:()=>[],describeCosError:()=> 'fixture'}
    return original.call(this,request,parent,isMain)
  }
  const {middleware}=await import('../middleware')
  const {NextRequest}=await import('next/server')
  const {POST:profile}=await import('../app/api/uploads/profile-image/route')
  const {POST:voice}=await import('../app/api/voice-comment/upload/route')
  const {authCookieName}=await import('../lib/auth-cookie')
  t.after(()=>{loader._load=original})
  const token=async(id:string,lifetime=300)=>new SignJWT({sid:'session-'+id,typ:'mobile_access'}).setProtectedHeader({alg:'HS256',typ:'JWT'}).setIssuer('ecfc').setAudience('ecfc-mobile').setSubject(id).setIssuedAt().setExpirationTime(Math.floor(Date.now()/1000)+lifetime).sign(new TextEncoder().encode(process.env.MOBILE_ACCESS_TOKEN_SECRET))
  const webToken=await new SignJWT({id:'native-b',role:'USER'}).setProtectedHeader({alg:'HS256'}).setIssuedAt().setExpirationTime('5m').sign(new TextEncoder().encode(process.env.JWT_SECRET))
  const webCookie=`${authCookieName}=${webToken}`
  const a=await token('native-a'),b=await token('native-b')
  const paths:[string,string][]=[
    ['/api/uploads/profile-image','POST'],['/api/uploads/content-image','POST'],['/api/uploads/feedback-image','POST'],['/api/uploads/topic-activity-image','POST'],
    ['/api/media/live-photo','POST'],['/api/music/live/attendance/fixture-id/photos','POST'],['/api/voice-comment/upload','POST'],
    ['/api/voice-comment/permission','GET'],['/api/voice-comment/audio/fixture-id','GET'],['/api/voice-comment/audio/fixture-id','HEAD'],
    ['/api/voice-comment/audio/fixture-id/event','POST'],['/api/voice-comment/report/fixture-id','POST'],['/api/voice-comment/chameleon/event','POST'],
  ]
  for(const [path,method] of paths){
    const admitted=await middleware(new NextRequest('https://ecfc.fans'+path,{method,headers:{authorization:'Bearer '+a}}))
    assert.equal(admitted.headers.get('x-middleware-next'),'1',method+' '+path)
    assert.match(admitted.headers.get('cache-control')||'',/no-store/)
    const anonymous=await middleware(new NextRequest('https://ecfc.fans'+path,{method}))
    assert.equal(anonymous.status,401,method+' '+path)
  }
  for(const [path,method] of [['/api/uploads/profile-image','GET'],['/api/uploads/profile-image/extra','POST'],['/api/uploads/site-image','POST'],['/api/voice-comment/upload','GET'],['/api/voice-comment/audio/fixture-id','POST'],['/api/voice-comment/audio/fixture-id/extra','GET'],['/api/voice-comment/report/fixture-id','GET'],['/api/voice-comment/permission','POST']]){
    assert.equal((await middleware(new NextRequest('https://ecfc.fans'+path,{method,headers:{authorization:'Bearer '+a}}))).status,401,method+' '+path)
  }
  const server=createServer(async(req,res)=>{try{
    const url='https://ecfc.fans'+req.url
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string'&&k!=='host')headers.set(k,v)
    const ingress=await middleware(new NextRequest(url,{method:req.method,headers}))
    const send=async(response:Response)=>{res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()))}
    if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
    const request=new Request(url,{method:req.method,headers,body:Readable.toWeb(req) as ReadableStream,duplex:'half'} as RequestInit)
    const route=req.url?.startsWith('/api/voice-comment/upload')?voice:profile
    await send(await route(request))
  }catch(error){console.error('isolated upload handler failed',error);res.destroy()}})
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
  const addr=server.address();assert.ok(addr&&typeof addr==='object');const local='http://127.0.0.1:'+addr.port
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZnoAAAAASUVORK5CYII=','base64')
  const send=async(kind:string,headers:Record<string,string>)=>{const form=new FormData();form.set('kind',kind);form.set('userId','native-b');form.set('file',new File([new Uint8Array(png)],'fixture.png',{type:'image/png'}));return fetch(local+'/api/uploads/profile-image',{method:'POST',headers,body:form,signal:AbortSignal.timeout(20_000)})}
  let r=await send('background',{authorization:'Bearer '+a});assert.equal(r.status,200,await r.clone().text());assert.match((await r.json()).url,/profiles\/native-a\/background-/)
  r=await send('avatar',{authorization:'Bearer '+b});assert.equal(r.status,200,await r.clone().text());assert.match((await r.json()).url,/avatars\/native-b\//)
  assert.equal(users.get('native-b')!.backgroundUrl,null);assert.equal(users.get('native-a')!.avatarUrl,null)
  assert.ok(uploads.every(k=>k.startsWith('profiles/native-a/')||k.startsWith('avatars/native-b/')))
  const size=uploads.length
  assert.equal((await send('background',{})).status,401)
  cookieUser='native-b'
  assert.equal((await send('background',{authorization:'Bearer invalid',cookie:webCookie})).status,401)
  assert.equal((await send('background',{authorization:'Bearer '+await token('native-a',-60),cookie:webCookie})).status,401)
  revoked.add('session-native-a');assert.equal((await send('background',{authorization:'Bearer '+a,cookie:webCookie})).status,401)
  assert.equal((await send('background',{authorization:'Bearer '+b,origin:'https://foreign.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal(uploads.length,size);assert.equal(writes.length,2)
  r=await send('background',{cookie:webCookie});assert.equal(r.status,200,await r.clone().text());assert.equal(writes.at(-1)?.owner,'native-b')
  // Real voice route reached through the middleware; no audio/asset writes for malformed input.
  cookieUser=null
  const v=await fetch(local+'/api/voice-comment/upload',{method:'POST',headers:{authorization:'Bearer '+b,'content-type':'audio/mp4'},body:new Uint8Array([1])})
  assert.equal(v.status,400,await v.clone().text());assert.equal((await v.json()).code,'VOICE_UPLOAD_REQUEST_INVALID')
  console.info('native-upload auth audit: seven upload ingress paths; exact voice lifecycle; real socket/multipart/profile/voice handlers; isolated fixture storage and database, no production writes')
})
