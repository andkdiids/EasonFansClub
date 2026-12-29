import assert from 'node:assert/strict'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import Module from 'node:module'
import test from 'node:test'
import sharp from 'sharp'

test('native avatar creator authentic transport preserves private assets, draft version and AI declaration', {timeout:180_000}, async t=>{
  assert.equal(process.env.NATIVE_FRAME_CREATOR_HTTP_QA,'1')
  const url=new URL(process.env.DATABASE_URL||'')
  assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname,url.search],['mysql:','127.0.0.1','33437','/ecfc_native_frame_creator_qa',''])
  assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  const stored=new Map<string,Buffer>();let reads=0
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
  const oldLoad=loader._load
  loader._load=function(request,parent,isMain){
    if(request==='@/lib/site-media-storage')return {uploadPrivateSiteImage:async({key,body}:{key:string;body:Buffer})=>{assert.ok(key.startsWith('avatar-frame-studio-private/'));stored.set(key,Buffer.from(body))}}
    if(request==='@/lib/tencent-cos'||request==='./tencent-cos')return {getCosObject:async(key:string)=>{reads++;const bytes=stored.get(key);assert.ok(bytes);return Buffer.from(bytes)},headCosObject:async(key:string)=>stored.has(key),getCosUrl:(key:string)=>'https://fixture.invalid/'+key,missingCosConfig:()=>[],describeCosError:()=> 'fixture'}
    return oldLoad.call(this,request,parent,isMain)
  }
  t.after(()=>{loader._load=oldLoad})
  const {prisma:db}=await import('@/lib/prisma');t.after(()=>db.$disconnect())
  assert.equal(await db.user.count(),0);assert.equal(await db.frameMarketAsset.count(),0)
  const {createMobileAccessToken}=await import('@/lib/mobile-auth')
  const {setBetaAccessRequired}=await import('@/lib/mobile-beta');await setBetaAccessRequired(false)
  const {middleware}=await import('../middleware'),{NextRequest}=await import('next/server')
  const assets=await import('../app/api/studio/frame-assets/route'),asset=await import('../app/api/studio/frame-assets/[assetId]/route')
  const drafts=await import('../app/api/studio/avatar-frame/projects/route'),submit=await import('../app/api/studio/avatar-frame/submit/route'),optimize=await import('../app/api/studio/avatar-frame/optimize/route')
  const revenue=await import('../app/api/studio/frame-revenue/route')
  const seed=async(role:'USER'|'ADMIN'='USER')=>{const name='creator-native-'+randomUUID();const u=await db.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',status:'ACTIVE',role,points:1000,Profile:{create:{displayName:name}}}});const s=await db.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {...u,sessionId:s.id,token:await createMobileAccessToken(u.id,s.id)}}
  const [a,b,reviewer,deniedAdmin]=await Promise.all([seed(),seed(),seed('ADMIN'),seed('ADMIN')])
  const {invalidateAdminPermissionCache}=await import('@/lib/admin-permissions')
  await db.adminPermission.create({data:{userId:reviewer.id,permissionKey:'avatar_frame_manage',enabled:true}})
  let local=''
  const server=createServer(async(req,res)=>{try{
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
    const path=new URL(local+req.url).pathname,method=req.method||'GET'
    const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
    const ingress=await middleware(new NextRequest(local+req.url,{method,headers}))
    if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
    const request=new Request(local+req.url,{method,headers,...(method==='POST'?{body:Readable.toWeb(req) as ReadableStream,duplex:'half'}:{})} as RequestInit)
    if(path==='/api/studio/frame-assets'&&method==='POST')await send(await assets.POST(request))
    else if(/^\/api\/studio\/frame-assets\/[^/]+$/.test(path)&&method==='GET')await send(await asset.GET(request,{params:Promise.resolve({assetId:path.split('/')[4]})}))
    else if(path==='/api/studio/avatar-frame/projects'&&method==='POST')await send(await drafts.POST(request))
    else if(path==='/api/studio/avatar-frame/submit'&&method==='POST')await send(await submit.POST(request))
    else if(path==='/api/studio/avatar-frame/optimize'&&method==='POST')await send(await optimize.POST(request))
    else if(path==='/api/studio/frame-revenue'&&method==='GET')await send(await revenue.GET(request))
    else await send(new Response(null,{status:404}))
  }catch(e){console.error('isolated native creator HTTP fixture',e);res.destroy()}})
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()})
  const address=server.address();assert.ok(address&&typeof address==='object');local='http://127.0.0.1:'+address.port
  const call=(path:string,token?:string,method='GET',body?:unknown,extra:Record<string,string>={})=>fetch(local+path,{method,headers:{'X-ECFC-Client':'android',...(token?{authorization:'Bearer '+token}:{}),...(method==='POST'&&!(body instanceof FormData)&&!(body instanceof Uint8Array)?{'Content-Type':'application/json'}:{}),...extra},...(method==='POST'?{body:body instanceof FormData?body:body instanceof Uint8Array?new Uint8Array(body):JSON.stringify(body??{})}:{}),signal:AbortSignal.timeout(30_000)})
  const checkPrivate=(r:Response)=>{assert.match(r.headers.get('cache-control')||'',/private.*no-store/);assert.match(r.headers.get('vary')||'',/Authorization/i)}
  const rgba=Buffer.alloc(128*128*4);for(let y=0;y<128;y++)for(let x=0;x<128;x++){const k=(y*128+x)*4;rgba[k]=200;rgba[k+1]=80;rgba[k+2]=20;rgba[k+3]=(x<12||y<12||x>=116||y>=116)?255:0}
  const png=await sharp(rgba,{raw:{width:128,height:128,channels:4}}).png().toBuffer()
  const assetPath='/api/studio/frame-assets',draftPath='/api/studio/avatar-frame/projects',submitPath='/api/studio/avatar-frame/submit'
  const upload=(purpose:string,token:string,bytes=png,extra:Record<string,string>={})=>{const form=new FormData();form.set('purpose',purpose);form.set('file',new File([new Uint8Array(bytes)],'frame.png',{type:'image/png'}));return call(assetPath,token,'POST',form,extra)}
  assert.equal((await call(assetPath,undefined,'POST',{})).status,401)
  assert.equal((await upload('FINAL',b.token,Buffer.from('bad'))).status,415)
  assert.equal((await upload('ORIGINAL',a.token,png,{origin:'https://foreign.invalid','sec-fetch-site':'cross-site'})).status,403)
  let r=await upload('ORIGINAL',a.token);assert.equal(r.status,201,await r.clone().text());checkPrivate(r);const source=(await r.json()).asset
  r=await upload('FINAL',a.token);assert.equal(r.status,201,await r.clone().text());const final=(await r.json()).asset
  assert.equal(stored.size,2);assert.equal((await call(source.url,b.token)).status,404);assert.equal(reads,0)
  r=await call(source.url,a.token);assert.equal(r.status,200);checkPrivate(r);assert.deepEqual(Buffer.from(await r.arrayBuffer()),png)
  const row=await db.frameMarketAsset.findUniqueOrThrow({where:{id:source.id}});assert.equal(row.ownerId,a.id);assert.equal(row.sha256,createHash('sha256').update(png).digest('hex'))
  const document={tool:'avatar-frame',version:1,mode:'FREE_PNG',ringThickness:80,cropEnabled:false,layers:[{id:'body',assetId:source.id,kind:'BODY',name:'fixture',x:512,y:512,scale:1,rotation:0,opacity:1,visible:true,locked:false}]}
  const draftBody={requestKey:randomUUID(),title:'fixture work',description:'fixture',document}
  assert.equal((await call(draftPath,b.token,'POST',draftBody)).status,403)
  const result=await Promise.all([call(draftPath,a.token,'POST',draftBody),call(draftPath,a.token,'POST',draftBody)])
  assert.deepEqual(result.map(x=>x.status),[200,200]);const data=await Promise.all(result.map(x=>x.json()));const project=data[0].project
  assert.equal(project.id,data[1].project.id);assert.equal(await db.studioProject.count(),1)
  assert.equal((await call(draftPath,b.token,'POST',{...draftBody,projectId:project.id,expectedVersion:project.version})).status,403)
  const submitBody={projectId:project.id,expectedVersion:project.version,finalAssetId:final.id,copyrightDeclaration:'fixture declaration'}
  assert.equal((await call(submitPath,a.token,'POST',submitBody)).status,400)
  assert.equal((await call(submitPath,a.token,'POST',{...submitBody,aiDeclaration:'invalid'})).status,400)
  assert.equal((await call(submitPath,b.token,'POST',{...submitBody,aiDeclaration:'是'})).status,404)
  const s=await Promise.all([call(submitPath,a.token,'POST',{...submitBody,aiDeclaration:' 是 '}),call(submitPath,a.token,'POST',{...submitBody,aiDeclaration:'是'})])
  assert.deepEqual(s.map(x=>x.status),[200,200]);const submissions=await Promise.all(s.map(x=>x.json()));assert.equal(submissions[0].submission.id,submissions[1].submission.id)
  const approved=await db.frameSubmission.findFirstOrThrow({where:{creatorId:a.id}});assert.equal(approved.aiDeclaration,'是');assert.equal(approved.status,'PENDING');assert.ok(approved.aiDeclaredAt);assert.equal(await db.frameSubmission.count(),1)
  const {loadFrameQueue}=await import('@/lib/studio/frame-review-queue')
  const queue=await loadFrameQueue('PENDING','',10)
  assert.equal(queue.length,1)
  const reviewed=queue[0];assert.ok(reviewed);assert.equal(reviewed.sourceId,approved.id);const media=reviewed.media;assert.ok(media)
  assert.deepEqual(media.map(m=>m.src).sort(),[source.url,final.url].sort())
  const beforeDeniedReads=reads
  for(const item of media){
    assert.equal((await call(item.src,b.token)).status,404)
    assert.equal((await call(item.src,deniedAdmin.token)).status,404)
    assert.equal((await call(item.src)).status,401)
  }
  assert.equal(reads,beforeDeniedReads)
  for(const item of media){
    const image=await call(item.src,reviewer.token)
    assert.equal(image.status,200);checkPrivate(image)
    assert.equal(image.headers.get('content-type'),'image/png')
    assert.deepEqual(Buffer.from(await image.arrayBuffer()),png)
  }
  await db.adminPermission.updateMany({where:{userId:reviewer.id,permissionKey:'avatar_frame_manage'},data:{enabled:false}})
  invalidateAdminPermissionCache(reviewer.id)
  assert.equal((await call(final.url,reviewer.token)).status,404)

  assert.equal((await call(submitPath,a.token,'POST',{...submitBody,aiDeclaration:'否'})).status,409)
  r=await call('/api/studio/avatar-frame/optimize',a.token,'POST',new Uint8Array(png),{'Content-Type':'image/png'});assert.equal(r.status,200,await r.clone().text());checkPrivate(r);const metadata=await sharp(Buffer.from(await r.arrayBuffer())).metadata();assert.equal(metadata.hasAlpha,true)
  r=await call('/api/studio/frame-revenue',a.token);assert.equal(r.status,200,await r.clone().text());checkPrivate(r);assert.equal((await r.json()).actual.monthPaid,'0')
  assert.equal((await call('/api/studio/frame-revenue?creatorId='+a.id,b.token)).status,403)
  await db.mobileAuthSession.update({where:{id:a.sessionId},data:{revokedAt:new Date()}});assert.equal((await call(final.url,a.token)).status,401)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:a.id}})).points,1000);assert.equal((await db.user.findUniqueOrThrow({where:{id:b.id}})).points,1000)
  console.info(JSON.stringify({realHttp:true,realMiddleware:true,realMySQL:true,privateSyntheticStorage:true,accountIsolation:true,reviewerPermissionIsolation:true,reviewerRevocation:true,byteIntegrity:true,concurrentDraftOnce:true,concurrentSubmissionOnce:true,AIDeclaration:true,pendingNotRejected:true,pointsUnchanged:true}))
})