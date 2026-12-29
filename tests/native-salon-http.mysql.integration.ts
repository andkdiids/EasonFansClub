import assert from 'node:assert/strict'
import { randomBytes,randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import Module from 'node:module'
import test from 'node:test'
import sharp from 'sharp'

test('native Salon crosses actual HTTP middleware and MySQL routes with exact originals and owner fencing',{timeout:180_000},async t=>{
 assert.equal(process.env.NATIVE_SALON_HTTP_QA,'1')
 const url=new URL(process.env.DATABASE_URL||'')
 assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname,url.search],['mysql:','127.0.0.1','33439','/ecfc_native_salon_qa',''])
 assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
 process.env.JWT_SECRET=randomBytes(48).toString('hex')
 process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
 const objects=new Map<string,{body:Buffer;contentType:string}>()
 const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
 const old=loader._load
 const emptyCookies={get:()=>undefined,getAll:()=>[],has:()=>false}
 class FixtureMediaError extends Error{}
 loader._load=function(request,parent,isMain){
  // These are framework request context/cache integrations; only the storage
  // boundary and absent browser cookies are synthetic. Auth and DB are real.
  if(request==='next/headers')return {cookies:async()=>emptyCookies,headers:async()=>new Headers()}
  if(request==='next/cache')return {...old.call(this,request,parent,isMain) as object,revalidatePath:()=>{}}
  if(request==='@/lib/site-media-storage')return {SiteMediaStorageError:FixtureMediaError,uploadSiteImage:async(input:{key:string;body:Buffer;contentType:string})=>{assert.ok(Buffer.isBuffer(input.body));assert.equal(objects.has(input.key),false);objects.set(input.key,{body:Buffer.from(input.body),contentType:input.contentType});return 'https://media.fixture.invalid/'+input.key}}
  if(request==='@/lib/tencent-cos'||request==='./tencent-cos')return {deleteFromCos:async(key:string)=>{objects.delete(key)},getCosObject:async(key:string)=>{const value=objects.get(key);assert.ok(value);return value.body},headCosObject:async(key:string)=>objects.has(key),getCosUrl:(key:string)=>'https://media.fixture.invalid/'+key,missingCosConfig:()=>[],describeCosError:()=> 'fixture'}
  return old.call(this,request,parent,isMain)
 }
 t.after(()=>{loader._load=old})
 const {prisma:db}=await import('@/lib/prisma');t.after(()=>db.$disconnect())
 assert.equal(await db.user.count(),0)
 const {createMobileAccessToken}=await import('@/lib/mobile-auth')
 const {setBetaAccessRequired}=await import('@/lib/mobile-beta');await setBetaAccessRequired(false)
 const {middleware}=await import('../middleware'),{NextRequest}=await import('next/server')
 const feed=await import('../app/api/salon/posts/route'),mine=await import('../app/api/salon/posts/mine/route'),detail=await import('../app/api/salon/posts/[postId]/route'),like=await import('../app/api/salon/posts/[postId]/like/route'),comments=await import('../app/api/salon/posts/[postId]/comments/route'),comment=await import('../app/api/salon/comments/[commentId]/route'),original=await import('../app/api/salon/media/[mediaId]/original/route')
 const seed=async()=>{const name='salon-qa-'+randomUUID();const u=await db.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',status:'ACTIVE',role:'USER',points:1000,Profile:{create:{displayName:name}}}});const session=await db.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {...u,sessionId:session.id,token:await createMobileAccessToken(u.id,session.id)}}
 const a=await seed(),b=await seed()
 let local=''
 const server=createServer(async(req,res)=>{try{
  const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
  const full=local+req.url,path=new URL(full).pathname,method=req.method||'GET'
  const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
  const ingress=await middleware(new NextRequest(full,{method,headers}));if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
  const request=new Request(full,{method,headers,...(['POST','PATCH'].includes(method)?{body:Readable.toWeb(req) as ReadableStream,duplex:'half'}:{})} as RequestInit)
  if(path==='/api/salon/posts'&&method==='GET')await send(await feed.GET(request))
  else if(path==='/api/salon/posts'&&method==='POST')await send(await feed.POST(request))
  else if(path==='/api/salon/posts/mine'&&method==='GET')await send(await mine.GET(request))
  else if(/^\/api\/salon\/posts\/[^/]+(?:\/like|\/comments)?$/.test(path)){
   const parts=path.split('/'),context={params:Promise.resolve({postId:parts[4]!})}
   if(parts[5]==='like'&&method==='POST')await send(await like.POST(request,context))
   else if(parts[5]==='comments'&&method==='GET')await send(await comments.GET(request,context))
   else if(parts[5]==='comments'&&method==='POST')await send(await comments.POST(request,context))
   else if(!parts[5]&&method==='GET')await send(await detail.GET(request,context))
   else if(!parts[5]&&method==='PATCH')await send(await detail.PATCH(request,context))
   else if(!parts[5]&&method==='DELETE')await send(await detail.DELETE(request,context))
   else await send(new Response(null,{status:405}))
  } else if(/^\/api\/salon\/comments\/[^/]+$/.test(path)&&method==='DELETE')await send(await comment.DELETE(request,{params:Promise.resolve({commentId:path.split('/')[4]!})}))
  else if(/^\/api\/salon\/media\/[^/]+\/original$/.test(path)&&method==='GET')await send(await original.GET(request,{params:Promise.resolve({mediaId:path.split('/')[4]!})}))
  else await send(new Response(null,{status:404}))
 }catch(error){console.error('isolated salon route failure',error);res.destroy()}})
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()})
 local='http://127.0.0.1:'+((server.address() as {port:number}).port)
 const headers=(token?:string,extra:Record<string,string>={})=>({'X-ECFC-Client':'android',...(token?{Authorization:'Bearer '+token}:{}),...extra})
 const get=(path:string,token?:string)=>fetch(local+path,{headers:headers(token)})
 const json=(path:string,method:string,token:string,body:unknown)=>fetch(local+path,{method,headers:headers(token,{'Content-Type':'application/json'}),body:JSON.stringify(body)})
 const raw=await sharp({create:{width:64,height:48,channels:4,background:'#6a43bb'}}).png().toBuffer()
 const submissionKey='salon-qa-'+randomUUID()
 const form=()=>{const f=new FormData();f.set('category','MOBILE_WALLPAPER');f.set('title','synthetic fixture');f.set('content','isolated upload');f.set('submissionKey',submissionKey);f.set('file',new Blob([new Uint8Array(raw)],{type:'image/png'}),'original.png');return f}
 const upload=(token?:string)=>fetch(local+'/api/salon/posts',{method:'POST',headers:headers(token),body:form()})
 assert.equal((await upload()).status,401);assert.equal(objects.size,0)
 assert.equal((await upload('invalid-token')).status,401);assert.equal(objects.size,0)
 let r=await upload(a.token);assert.equal(r.status,201,await r.clone().text());const id=(await r.json()).postId as string
 const saved=await db.salonPost.findUniqueOrThrow({where:{id},include:{media:true}});assert.equal(saved.userId,a.id);assert.equal(saved.status,'PENDING');assert.equal(saved.media.length,1)
 const media=saved.media[0]!;assert.ok(media.originalObjectKey);assert.deepEqual(objects.get(media.originalObjectKey!)?.body,raw);assert.equal(media.originalSize,raw.byteLength)
 const objectCount=objects.size;r=await upload(a.token);assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).postId,id);assert.equal(objects.size,objectCount);assert.equal(await db.salonPost.count(),1)
 const route='/api/salon/posts/'+id,originalPath='/api/salon/media/'+media.id+'/original?mode=download'
 assert.equal((await get('/api/salon/posts/mine')).status,401)
 r=await get('/api/salon/posts/mine',a.token);assert.equal(r.status,200);assert.match(r.headers.get('cache-control')||'',/private.*no-store/);assert.match(r.headers.get('vary')||'',/Authorization/i);assert.deepEqual((await r.json()).posts.map((p:{id:string})=>p.id),[id])
 r=await get('/api/salon/posts/mine',b.token);assert.equal(r.status,200);assert.deepEqual((await r.json()).posts,[])
 r=await get(route,a.token);assert.equal(r.status,200);assert.equal((await r.json()).post.id,id)
 assert.equal((await get(route,b.token)).status,404);assert.equal((await get(route,'invalid-token')).status,401)
 assert.equal((await get(originalPath,b.token)).status,404);assert.equal((await get(originalPath,'invalid-token')).status,401)
 r=await get(originalPath,a.token);assert.equal(r.status,200);assert.deepEqual(Buffer.from(await r.arrayBuffer()),raw);assert.match(r.headers.get('cache-control')||'',/private.*no-store/)
 r=await get('/api/salon/posts',a.token);assert.equal(r.status,200);assert.deepEqual((await r.json()).posts,[])
 assert.equal((await json(route,'PATCH',b.token,{title:'not owner'})).status,403)
 assert.equal((await fetch(local+route,{method:'DELETE',headers:headers(b.token)})).status,403)
 await db.salonPost.update({where:{id},data:{status:'APPROVED',approvedAt:new Date()}})
 r=await get('/api/salon/posts',b.token);assert.equal(r.status,200);assert.equal((await r.json()).posts[0].id,id)
 r=await json(route+'/like','POST',b.token,{});assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).liked,true)
 r=await get(route,b.token);assert.equal(r.status,200);assert.equal((await r.json()).post.likedByMe,true)
 r=await get(route,a.token);assert.equal(r.status,200);assert.equal((await r.json()).post.likedByMe,false)
 r=await json(route+'/comments','POST',b.token,{content:'合成沙龙评论测试'});assert.equal(r.status,201,await r.clone().text());const commentId=(await r.json()).comment.id as string
 r=await get(route+'/comments',a.token);assert.equal(r.status,200);assert.equal((await r.json()).comments[0].id,commentId)
 assert.equal((await fetch(local+'/api/salon/comments/'+commentId,{method:'DELETE',headers:headers(a.token)})).status,403)
 assert.equal((await fetch(local+'/api/salon/comments/'+commentId,{method:'DELETE',headers:headers(b.token)})).status,200)
 const version=(await db.salonPost.findUniqueOrThrow({where:{id}})).updatedAt.toISOString()
 r=await json(route,'PATCH',a.token,{title:'owner edit',baseUpdatedAt:version});assert.equal(r.status,200,await r.clone().text());assert.equal((await r.json()).status,'PENDING')
 assert.equal((await json(route,'PATCH',a.token,{title:'stale edit',baseUpdatedAt:version})).status,409)
 assert.equal((await get(route,b.token)).status,404)
 await db.mobileAuthSession.update({where:{id:b.sessionId},data:{revokedAt:new Date()}})
 assert.equal((await get(route,b.token)).status,401);assert.equal((await get('/api/salon/posts/mine',b.token)).status,401);assert.equal((await json(route+'/like','POST',b.token,{})).status,401)
 assert.equal((await fetch(local+route,{method:'DELETE',headers:headers(a.token)})).status,200);assert.equal(await db.salonPost.count(),0)
 console.info(JSON.stringify({realHttp:true,realMiddleware:true,realMySQL:true,syntheticStorage:true,rawOriginalBytes:true,ownerIsolation:true,idempotentUpload:true,minePrivate:true,moderationPreserved:true,likedIdentity:true,commentAuthorization:true,editVersion:true,revokedDenied:true}))
})
