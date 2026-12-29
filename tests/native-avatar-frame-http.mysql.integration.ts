import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'
import type { Prisma } from '@prisma/client'

test('native avatar frame HTTP uses real isolated accounts and financial transactions',{timeout:180_000},async t=>{
  assert.equal(process.env.NATIVE_AVATAR_FRAME_QA,'1')
  const url=new URL(process.env.DATABASE_URL||'')
  assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname,url.search],['mysql:','127.0.0.1','33437','/ecfc_native_avatar_frame_qa',''])
  assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex');process.env.JWT_SECRET=randomBytes(48).toString('hex')
  const {prisma:db}=await import('@/lib/prisma');t.after(()=>db.$disconnect());assert.equal(await db.user.count(),0)
  const {createMobileAccessToken}=await import('@/lib/mobile-auth');const {setBetaAccessRequired}=await import('@/lib/mobile-beta');await setBetaAccessRequired(false)
  const {configureAvatarFrameSeries}=await import('@/lib/avatar-frame-series');const {middleware}=await import('../middleware');const {NextRequest}=await import('next/server')
  const collection=await import('../app/api/avatar-frames/route'),offers=await import('../app/api/avatar-frames/offers/route'),equip=await import('../app/api/avatar-frames/equip/route'),claim=await import('../app/api/avatar-frames/[frameId]/claim/route')
  const market=await import('../app/api/market/avatar-frames/route'),detail=await import('../app/api/market/avatar-frames/[productId]/route'),purchase=await import('../app/api/market/avatar-frames/[productId]/purchase/route'),receipt=await import('../app/api/market/avatar-frames/purchases/[requestKey]/route')
  const seed=async(label:string)=>{const name='native-frame-'+label+'-'+randomUUID();const u=await db.user.create({data:{username:name,usernameNormalized:name,nickname:label,passwordHash:'fixture-only',status:'ACTIVE',role:'USER',points:1000,Profile:{create:{displayName:label}}}});const session=await db.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {...u,sessionId:session.id,token:await createMobileAccessToken(u.id,session.id)}}
  const [a,b,creator]=await Promise.all([seed('A'),seed('B'),seed('Creator')]);const offer:Prisma.InputJsonValue={mode:'POINTS',rotation:'ALL',visible:true,enabled:true,conditions:[],eligibility:{},claims:{},points:20}
  const frame=async(name:string)=>db.avatarFrame.create({data:{name,imageUrl:'https://example.invalid/frame.png',officialOffer:offer}})
  const [f1,f2]=await Promise.all([frame('group 1'),frame('group 2')]);const series=await configureAvatarFrameSeries({name:'fixture groups',appendFrameIds:[f1.id,f2.id]})
  const rule=await db.frameMarketRule.create({data:{version:1,enabled:true,effectiveAt:new Date(0),capEffectiveMonth:'2000-01',createdById:'isolated-test'}})
  const project=await db.studioProject.create({data:{userId:creator.id,toolSlug:'avatar-frame',title:'fixture product',data:{tool:'avatar-frame',version:1},visibility:'PRIVATE'}})
  const asset=await db.frameMarketAsset.create({data:{ownerId:creator.id,storageKey:'qa/'+randomUUID()+'.png',sha256:'0'.repeat(64),purpose:'FINAL',width:1024,height:1024,bytes:1024}})
  const submission=await db.frameSubmission.create({data:{projectId:project.id,creatorId:creator.id,version:1,finalAssetId:asset.id,name:'fixture product',description:'fixture',copyrightDeclaration:'fixture',document:{tool:'avatar-frame',version:1},sourceAssetIds:[],status:'APPROVED'}})
  const art=await db.avatarFrame.create({data:{name:'fixture product',imageUrl:'https://example.invalid/product.png',avatarScale:.8}});const product=await db.frameMarketProduct.create({data:{projectId:project.id,avatarFrameId:art.id,creatorId:creator.id,activeSubmissionId:submission.id}})
  let local='';const server=createServer(async(req,res)=>{try{const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v);const path=new URL(local+req.url).pathname,method=req.method||'GET';const ingress=await middleware(new NextRequest(local+req.url,{method,headers}));const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))};if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return};const request=new Request(local+req.url,{method,headers,...(method==='POST'?{body:Readable.toWeb(req) as ReadableStream,duplex:'half'}:{})} as RequestInit);let result:Response;const seg=path.split('/');
    if(path==='/api/avatar-frames'&&method==='GET')result=await collection.GET(request)
    else if(path==='/api/avatar-frames/offers'&&method==='GET')result=await offers.GET(request)
    else if(path==='/api/avatar-frames/equip'&&method==='POST')result=await equip.POST(request)
    else if(path==='/api/avatar-frames/equip'&&method==='DELETE')result=await equip.DELETE(request)
    else if(/^\/api\/avatar-frames\/[^/]+\/claim$/.test(path)&&method==='POST')result=await claim.POST(request,{params:Promise.resolve({frameId:seg[3]})})
    else if(path==='/api/market/avatar-frames'&&method==='GET')result=await market.GET(request)
    else if(/^\/api\/market\/avatar-frames\/[^/]+$/.test(path)&&method==='GET')result=await detail.GET(request,{params:Promise.resolve({productId:seg[4]})})
    else if(/^\/api\/market\/avatar-frames\/[^/]+\/purchase$/.test(path)&&method==='POST')result=await purchase.POST(request,{params:Promise.resolve({productId:seg[4]})})
    else if(/^\/api\/market\/avatar-frames\/purchases\/[^/]+$/.test(path)&&method==='GET')result=await receipt.GET(request,{params:Promise.resolve({requestKey:seg[5]})})
    else result=new Response(null,{status:404});await send(result)
  }catch(e){console.error('isolated avatar frame HTTP fixture failed',e);res.destroy()}})
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()});const adr=server.address();assert.ok(adr&&typeof adr==='object');local='http://127.0.0.1:'+adr.port
  const call=(path:string,token?:string,method='GET',body?:unknown,extra:Record<string,string>={})=>fetch(local+path,{method,headers:{'X-ECFC-Client':'android',...(token?{authorization:'Bearer '+token}:{}),...(method==='POST'?{'Content-Type':'application/json'}:{}),...extra},...(method==='POST'?{body:JSON.stringify(body??{})}:{}),signal:AbortSignal.timeout(30_000)})
  const checkPrivate=(r:Response)=>{assert.match(r.headers.get('cache-control')||'',/private.*no-store/);assert.match(r.headers.get('vary')||'',/Authorization/i)}
  assert.equal((await call('/api/avatar-frames')).status,401);assert.equal((await call('/api/avatar-frames','bad')).status,401)
  let r=await call('/api/avatar-frames/offers',a.token);assert.equal(r.status,200,await r.clone().text());checkPrivate(r);const initial=await r.json();assert.equal(initial.offers.length,2);assert.equal(initial.offers[0].series.version,1)
  const claimPath=(f:string)=>'/api/avatar-frames/'+f+'/claim';const body={expectedPoints:20,seriesConfirmation:{seriesId:series.id,version:1}}
  assert.equal((await call(claimPath(f1.id),a.token,'POST',{expectedPoints:20})).status,409)
  const outcomes=await Promise.all([call(claimPath(f1.id),a.token,'POST',body),call(claimPath(f2.id),a.token,'POST',body),call(claimPath(f1.id),a.token,'POST',body),call(claimPath(f2.id),a.token,'POST',body)]);assert.equal(outcomes.filter(x=>x.status===200).length,2);assert.equal(outcomes.filter(x=>x.status===409).length,2)
  const own=await db.userAvatarFrame.findFirstOrThrow({where:{userId:a.id}});assert.equal(await db.userAvatarFrame.count({where:{userId:a.id}}),1)
  assert.equal((await db.user.findUniqueOrThrow({where:{id:a.id}})).points,980)
  r=await call('/api/avatar-frames/offers',a.token);checkPrivate(r);assert.deepEqual((await r.json()).offers.map((x:{frame:{frameId:string}})=>x.frame.frameId),[own.avatarFrameId])
  assert.equal((await (await call('/api/avatar-frames/offers',b.token)).json()).offers.length,2)
  r=await call('/api/avatar-frames',a.token);checkPrivate(r);assert.equal((await r.json()).frames[0].recordId,own.id)
  assert.equal((await (await call('/api/avatar-frames',b.token)).json()).frames.length,0)
  assert.equal((await call('/api/avatar-frames/equip',b.token,'POST',{userAvatarFrameId:own.id})).status,403)
  assert.equal((await call('/api/avatar-frames/equip',a.token,'POST',{userAvatarFrameId:own.id},{origin:'https://foreign.invalid','sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await call('/api/avatar-frames/equip',a.token,'POST',{userAvatarFrameId:own.id})).status,200)
  assert.equal((await call('/api/avatar-frames/equip?expectedId=stale',a.token,'DELETE')).status,409)
  assert.equal((await call('/api/avatar-frames/equip?expectedId='+own.id,a.token,'DELETE')).status,200)
  r=await call('/api/market/avatar-frames',a.token);assert.equal(r.status,200,await r.clone().text());checkPrivate(r);const catalog=await r.json();assert.equal(catalog.items.length,1);assert.equal(catalog.items[0].ruleVersion,rule.version);assert.equal(catalog.balance,980)
  const purchasePath='/api/market/avatar-frames/'+product.id+'/purchase',key=randomUUID(),params={durationDays:30,requestKey:key,ruleVersion:rule.version}
  const results=await Promise.all([call(purchasePath,a.token,'POST',params,{'Idempotency-Key':key}),call(purchasePath,a.token,'POST',params,{'Idempotency-Key':key})]);assert.deepEqual(results.map(x=>x.status).sort(),[200,201]);const receipts=await Promise.all(results.map(x=>x.json()));assert.equal(receipts[0].exchange.id,receipts[1].exchange.id)
  const exchanged=await db.frameMarketExchange.findFirstOrThrow({where:{buyerId:a.id,requestKey:key}});assert.equal(exchanged.amount,74);assert.equal((await db.user.findUniqueOrThrow({where:{id:a.id}})).points,906);assert.equal((await db.user.findUniqueOrThrow({where:{id:b.id}})).points,1000);assert.equal(await db.frameMarketExchange.count({where:{buyerId:a.id}}),1);assert.equal(await db.pointLog.count({where:{userId:a.id,action:'AVATAR_FRAME_PURCHASE'}}),2)
  const receiptPath='/api/market/avatar-frames/purchases/'+key;r=await call(receiptPath,a.token);checkPrivate(r);assert.equal((await r.json()).exchange.id,exchanged.id);assert.equal((await call(receiptPath,b.token)).status,404)
  await db.mobileAuthSession.update({where:{id:a.sessionId},data:{revokedAt:new Date()}});assert.equal((await call('/api/avatar-frames',a.token)).status,401)
  console.info(JSON.stringify({realHttp:true,realMiddleware:true,realMySQL:true,accounts:3,seriesChoice:true,ownerIsolation:true,paidPurchaseOnce:true,receiptIsolation:true,knownBalance:906}))
})
