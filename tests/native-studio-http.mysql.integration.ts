import assert from 'node:assert/strict'
import { randomBytes, randomUUID, createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import Module from 'node:module'
import test from 'node:test'

test('native studio real isolated HTTP preserves project and thumbnail ownership', { timeout: 180_000 }, async t => {
  assert.equal(process.env.NATIVE_STUDIO_HTTP_QA, '1')
  const url = new URL(process.env.DATABASE_URL || '')
  assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname,url.search], ['mysql:','127.0.0.1','33437','/ecfc_native_studio_qa',''])
  assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  process.env.STUDIO_PRIVATE_THUMBNAIL_WRITES='false'
  const stored=new Map<string,Buffer>()
  let publicUploads=0,privateReads=0
  const loader=Module as unknown as {_load:(request:string,parent?:unknown,isMain?:boolean)=>unknown}
  const original=loader._load
  // Only the storage boundary is simulated. No cloud credentials or buckets.
  loader._load=function(request,parent,isMain){
    if(request==='@/lib/site-media-storage')return {
      uploadSiteImage:async()=>{publicUploads++;throw new Error('Public upload forbidden in this fixture')},
      uploadPrivateSiteImage:async({key,body}:{key:string;body:Buffer})=>{assert.ok(Buffer.isBuffer(body)&&body.length>0);stored.set(key,Buffer.from(body))},
    }
    if(request==='@/lib/tencent-cos'||request==='./tencent-cos')return {
      getCosObject:async(key:string)=>{privateReads++;const bytes=stored.get(key);assert.ok(bytes);return Buffer.from(bytes)},
      headCosObject:async(key:string)=>stored.has(key),
      getCosUrl:(key:string)=>'https://fixture.invalid/'+key,missingCosConfig:()=>[],describeCosError:()=> 'fixture',
    }
    return original.call(this,request,parent,isMain)
  }
  t.after(()=>{loader._load=original})
  const {prisma:db}=await import('@/lib/prisma');t.after(()=>db.$disconnect())
  assert.equal(await db.user.count(),0);assert.equal(await db.studioProject.count(),0)
  const {createMobileAccessToken}=await import('@/lib/mobile-auth')
  const {setBetaAccessRequired}=await import('@/lib/mobile-beta');await setBetaAccessRequired(false)
  const {middleware}=await import('../middleware');const {NextRequest}=await import('next/server')
  const projects=await import('../app/api/studio/projects/route')
  const detail=await import('../app/api/studio/projects/[projectId]/route')
  const thumbnail=await import('../app/api/studio/projects/[projectId]/thumbnail/route')
  const revenue=await import('../app/api/studio/frame-revenue/route')
  await db.artist.create({data:{id:'beethoven',slug:'beethoven',name:'fixture'}})
  const seed=async()=>{const n='native-studio-'+randomUUID();const u=await db.user.create({data:{username:n,usernameNormalized:n,nickname:n,passwordHash:'fixture-only',status:'ACTIVE',role:'USER',points:1000,Profile:{create:{displayName:n}}}});const s=await db.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {...u,sessionId:s.id,token:await createMobileAccessToken(u.id,s.id)}}
  const [a,b]=await Promise.all([seed(),seed()])
  let local=''
  const server=createServer(async(req,res)=>{try{
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
    const path=new URL(local+req.url).pathname,method=req.method||'GET'
    const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
    const ingress=await middleware(new NextRequest(local+req.url,{method,headers}))
    if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
    const request=new Request(local+req.url,{method,headers,...(method==='POST'?{body:Readable.toWeb(req) as ReadableStream,duplex:'half'}:{})} as RequestInit)
    const context={params:Promise.resolve({projectId:path.split('/')[4]})}
    if(path==='/api/studio/projects'&&method==='GET')await send(await projects.GET(request))
    else if(path==='/api/studio/projects'&&method==='POST')await send(await projects.POST(request))
    else if(path==='/api/studio/frame-revenue'&&method==='GET')await send(await revenue.GET(request))
    else if(/^\/api\/studio\/projects\/[^/]+\/thumbnail$/.test(path)&&method==='GET')await send(await thumbnail.GET(request,context))
    else if(/^\/api\/studio\/projects\/[^/]+$/.test(path)&&method==='GET')await send(await detail.GET(request,context))
    else await send(new Response(null,{status:404}))
  }catch(e){console.error('isolated native studio HTTP fixture failed',e);res.destroy()}})
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()})
  const address=server.address();assert.ok(address&&typeof address==='object');local='http://127.0.0.1:'+address.port
  const call=(path:string,token?:string,method='GET',body?:unknown,extra:Record<string,string>={})=>fetch(local+path,{method,headers:{'X-ECFC-Client':'android',...(token?{authorization:'Bearer '+token}:{}),...(method==='POST'?{'Content-Type':'application/json'}:{}),...extra},...(method==='POST'?{body:JSON.stringify(body??{})}:{}),signal:AbortSignal.timeout(30_000)})
  const checkPrivate=(r:Response)=>{assert.match(r.headers.get('cache-control')||'',/private.*no-store/);assert.match(r.headers.get('vary')||'',/Authorization/i)}
  const id='native-beethoven-'+randomUUID(),root='/api/studio/projects',path=root+'/'+id
  const body={projectId:id,toolSlug:'beads',title:'fixture A',data:{version:1,tool:'beads',pattern:{width:2,height:2,palette:[{code:'A1',hex:'#ff0000'}],cells:[0,-1,0,0]},completed:[]},thumbnailUrl:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQYlWPYV2HzHx9mGBkKAIXYnEGt5X8bAAAAAElFTkSuQmCC'}
  assert.equal((await call(root)).status,401)
  assert.equal((await call(root,'bad')).status,401)
  assert.equal((await call(root,a.token,'POST',body,{origin:'https://foreign.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await call(root,a.token,'POST',{...body,toolSlug:'avatar-frame'})).status,409)
  assert.equal((await call(root,a.token,'POST',{...body,toolSlug:'stickers'})).status,400)
  let r=await call(root,a.token,'POST',body);assert.equal(r.status,200,await r.clone().text());checkPrivate(r)
  let result=await r.json();assert.equal(result.project.id,id);assert.equal(result.project.thumbnailUrl,null);assert.equal(result.previewSaved,false);assert.equal(publicUploads,0)
  assert.equal((await call(root,a.token,'POST',body)).status,200)
  assert.equal(await db.studioProject.count({where:{userId:a.id}}),1)
  assert.equal(await db.growthTaskCompletion.count({where:{userId:a.id,taskCode:'FIRST_BEAD_PROJECT'}}),1)
  r=await call(root,a.token);checkPrivate(r);assert.deepEqual((await r.json()).projects.map((x:{id:string})=>x.id),[id])
  r=await call(root,b.token);checkPrivate(r);assert.equal((await r.json()).projects.length,0)
  r=await call(path,a.token);assert.equal(r.status,200);checkPrivate(r);assert.equal((await r.json()).project.title,'fixture A')
  assert.equal((await call(path,b.token)).status,404)
  assert.notEqual((await call(root,b.token,'POST',{...body,title:'wrong owner'})).status,200)
  assert.equal((await db.studioProject.findUniqueOrThrow({where:{id}})).title,'fixture A')
  assert.equal(await db.studioProject.count({where:{userId:b.id}}),0)
  process.env.STUDIO_PRIVATE_THUMBNAIL_WRITES='true'
  r=await call(root,a.token,'POST',body);assert.equal(r.status,200,await r.clone().text());result=await r.json()
  assert.equal(result.previewSaved,true);const thumb=result.project.thumbnailUrl as string
  assert.match(thumb,new RegExp('^'+path+'/thumbnail\\?v=[a-f0-9]{64}$'))
  assert.equal(stored.size,1);assert.equal(publicUploads,0)
  assert.equal((await call(thumb,b.token)).status,404);assert.equal(privateReads,0)
  assert.equal((await call(thumb,a.token,'GET',undefined)).status,200)
  r=await call(thumb,a.token);checkPrivate(r);assert.equal(r.headers.get('content-type'),'image/webp')
  const bytes=Buffer.from(await r.arrayBuffer());assert.deepEqual(bytes,[...stored.values()][0])
  assert.equal(createHash('sha256').update(bytes).digest('hex'),new URL(local+thumb).searchParams.get('v'))
  assert.equal((await call(path+'/thumbnail?v='+'0'.repeat(64),a.token)).status,404)
  assert.equal((await call(thumb,'bad')).status,401)
  assert.equal((await call(path,a.token,'DELETE')).status,401)
  // Real existing creator read service, distinct owner and other user. No sale or ledger writes.
  const creatorWork=await db.studioProject.create({data:{userId:a.id,toolSlug:'avatar-frame',title:'owner-only frame',data:{tool:'avatar-frame',version:1},visibility:'PRIVATE'}})
  const frameAsset=await db.frameMarketAsset.create({data:{ownerId:a.id,storageKey:'isolated/'+randomUUID()+'.png',sha256:'0'.repeat(64),purpose:'FINAL',width:1024,height:1024,bytes:1024}})
  const submission=await db.frameSubmission.create({data:{projectId:creatorWork.id,creatorId:a.id,version:1,finalAssetId:frameAsset.id,name:'owner-only frame',description:'fixture',copyrightDeclaration:'fixture',document:{tool:'avatar-frame',version:1},sourceAssetIds:[],status:'APPROVED'}})
  const frame=await db.avatarFrame.create({data:{name:'owner-only frame',imageUrl:'https://fixture.invalid/frame.png',avatarScale:.8}})
  const product=await db.frameMarketProduct.create({data:{projectId:creatorWork.id,avatarFrameId:frame.id,creatorId:a.id,activeSubmissionId:submission.id}})
  r=await call('/api/studio/frame-revenue',a.token);assert.equal(r.status,200,await r.clone().text());checkPrivate(r);const ownRevenue=await r.json();assert.equal(ownRevenue.productCount,1);assert.deepEqual(ownRevenue.products.map((v:{id:string})=>v.id),[product.id]);assert.equal(ownRevenue.actual.monthPaid,'0')
  r=await call('/api/studio/frame-revenue',b.token);assert.equal(r.status,200);checkPrivate(r);const foreignRevenue=await r.json();assert.equal(foreignRevenue.productCount,0);assert.equal(foreignRevenue.products.length,0)
  assert.equal((await call('/api/studio/frame-revenue?creatorId='+a.id,b.token)).status,403)
  await db.mobileAuthSession.update({where:{id:a.sessionId},data:{revokedAt:new Date()}})
  assert.equal((await call(path,a.token)).status,401);assert.equal((await call(thumb,a.token)).status,401)
  assert.equal(await db.studioProject.count({where:{toolSlug:'beads'}}),1);assert.equal(await db.growthTaskCompletion.count({where:{taskCode:'FIRST_BEAD_PROJECT'}}),1)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:a.id}})).points,1000);assert.equal((await db.user.findUniqueOrThrow({where:{id:b.id}})).points,1000)
  console.info(JSON.stringify({realHttp:true,realMiddleware:true,realMySQL:true,syntheticStorage:true,accounts:2,stableProjectId:true,ownership:true,thumbnailDigest:true,privateThumbnail:true,revenueOwnerIsolation:true,publicUploads,pointsUnchanged:true}))
})