import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import Module from 'node:module'
import { Readable } from 'node:stream'
import test from 'node:test'

test('isolated MySQL native profile upload and voice ingress use real authenticated account', {timeout:120_000}, async t => {
  assert.equal(process.env.NATIVE_UPLOAD_HTTP_MYSQL_QA,'1','explicit isolated opt-in')
  const db=new URL(process.env.DATABASE_URL||'')
  assert.deepEqual([db.protocol,db.hostname,db.port,db.pathname,db.search],['mysql:','127.0.0.1','33437','/ecfc_native_upload_qa',''])
  assert.equal((globalThis as {prisma?:unknown}).prisma,undefined,'refuse inherited database client')
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  process.env.VOICE_COMMENT_RUNTIME_ENABLED='1'
  process.env.VOICE_COMMENT_RELEASE_READY='1'
  // Replace only the storage boundary; the actual route, real JWT/session,
  // image decoder, middleware, rate limits, and MySQL writes remain real.
  const stored=new Map<string,Buffer>()
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
  const original=loader._load
  loader._load=function(request,parent,isMain){
    if(request==='@/lib/tencent-cos'||request==='./tencent-cos')return {
      uploadToCos:async({key,body}:{key:string;body:Buffer})=>{assert.ok(Buffer.isBuffer(body)&&body.length>0);stored.set(key,Buffer.from(body));return 'https://media.fixture.invalid/'+key},
      deleteFromCos:async(key:string)=>{stored.delete(key)},
      getCosUrl:(key:string)=>'https://media.fixture.invalid/'+key,missingCosConfig:()=>[],describeCosError:()=> 'fixture',
    }
    return original.call(this,request,parent,isMain)
  }
  t.after(()=>{loader._load=original})
  const {prisma}=await import('../lib/prisma');t.after(()=>prisma.$disconnect())
  assert.equal(await prisma.user.count(),0);assert.equal(await prisma.profile.count(),0);assert.equal(await prisma.mobileAuthSession.count(),0)
  const {createMobileAccessToken}=await import('../lib/mobile-auth')
  const {setBetaAccessRequired}=await import('../lib/mobile-beta')
  const {middleware}=await import('../middleware');const {NextRequest}=await import('next/server')
  const {POST:profile}=await import('../app/api/uploads/profile-image/route')
  const {POST:voice}=await import('../app/api/voice-comment/upload/route')
  await setBetaAccessRequired(false)
  const seed=async()=>{const username='native-upload-'+randomUUID();const u=await prisma.user.create({data:{username,usernameNormalized:username,nickname:username,passwordHash:'fixture-only',email:username+'@example.invalid',status:'ACTIVE',role:'USER',points:200,Profile:{create:{displayName:username}}}});const session=await prisma.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {id:u.id,sessionId:session.id,token:await createMobileAccessToken(u.id,session.id)}}
  const [a,b]=await Promise.all([seed(),seed()])
  let local='',profileCalls=0,voiceCalls=0
  const server=createServer(async(req,res)=>{try{
    if(req.method!=='POST'||!['/api/uploads/profile-image','/api/voice-comment/upload'].includes(req.url||'')){res.writeHead(404).end();return}
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
    const ingress=await middleware(new NextRequest(local+req.url,{method:'POST',headers}))
    const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
    if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
    const request=new Request(local+req.url,{method:'POST',headers,body:Readable.toWeb(req) as ReadableStream,duplex:'half'} as RequestInit)
    if(req.url==='/api/voice-comment/upload'){voiceCalls++;await send(await voice(request))}
    else {profileCalls++;await send(await profile(request))}
  }catch(e){console.error('isolated native upload HTTP failure',e);res.destroy()}})
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
  const addr=server.address();assert.ok(addr&&typeof addr==='object');local='http://127.0.0.1:'+addr.port
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZnoAAAAASUVORK5CYII=','base64')
  const send=async(kind:string,token?:string,extra:Record<string,string>={})=>{const form=new FormData();form.set('kind',kind);form.set('userId',b.id);form.set('file',new File([new Uint8Array(png)],'fixture.png',{type:'image/png'}));return fetch(local+'/api/uploads/profile-image',{method:'POST',headers:{'X-ECFC-Client':'android','X-ECFC-App-Version':'1.0.0-beta.52',...(token?{authorization:'Bearer '+token}:{}),...extra},body:form,signal:AbortSignal.timeout(30_000)})}
  let r=await send('background',a.token);assert.equal(r.status,200,await r.clone().text());const bg=(await r.json()).url
  r=await send('avatar',b.token);assert.equal(r.status,200,await r.clone().text());const avatar=(await r.json()).url
  const snapshot=()=>prisma.user.findMany({orderBy:{id:'asc'},select:{id:true,points:true,avatarUrl:true,backgroundUrl:true,Profile:{select:{avatarUrl:true,backgroundUrl:true}}}})
  const before=await snapshot()
  assert.equal(before.find(x=>x.id===a.id)?.backgroundUrl,bg);assert.equal(before.find(x=>x.id===a.id)?.Profile?.backgroundUrl,bg)
  assert.equal(before.find(x=>x.id===b.id)?.avatarUrl,avatar);assert.equal(before.find(x=>x.id===b.id)?.Profile?.avatarUrl,avatar)
  assert.equal(before.find(x=>x.id===b.id)?.backgroundUrl,null);assert.equal(before.find(x=>x.id===a.id)?.avatarUrl,null)
  assert.ok(before.every(x=>x.points===200));assert.ok([...stored.keys()].every(k=>k.startsWith('profiles/'+a.id+'/')||k.startsWith('avatars/'+b.id+'/')))
  const n=stored.size
  assert.equal((await send('background')).status,401)
  assert.equal((await send('background','invalid')).status,401)
  assert.equal((await send('background',await createMobileAccessToken(a.id,a.sessionId,new Date(Date.now()-960_000)))).status,401)
  await prisma.mobileAuthSession.update({where:{id:a.sessionId},data:{revokedAt:new Date()}})
  assert.equal((await send('background',a.token)).status,401)
  assert.equal((await send('background',b.token,{origin:'https://foreign.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal(stored.size,n);assert.deepEqual(await snapshot(),before)
  const v=await fetch(local+'/api/voice-comment/upload',{method:'POST',headers:{authorization:'Bearer '+b.token,'content-type':'audio/mp4'},body:new Uint8Array([1])})
  assert.equal(v.status,400,await v.clone().text());assert.equal((await v.json()).code,'VOICE_UPLOAD_REQUEST_INVALID')
  const invalidVoice=await fetch(local+'/api/voice-comment/upload',{method:'POST',headers:{authorization:'Bearer '+a.token,'content-type':'audio/mp4'},body:new Uint8Array([1])})
  assert.equal(invalidVoice.status,401)
  assert.equal(await prisma.voiceCommentResource.count(),0)
  console.info(JSON.stringify({realSocket:true,realMiddleware:true,realRoutes:true,realMySQL:true,isolatedStorage:true,accounts:2,profileCalls,voiceCalls,storageObjects:n,pointsUnchanged:true}))
})
