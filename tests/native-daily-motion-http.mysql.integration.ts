import './fixtures/next-request-test-bootstrap'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import test from 'node:test'

test('authenticated native daily reads and public badge GIF enforce exact ingress and visibility', {timeout:180_000}, async t => {
  assert.equal(process.env.NATIVE_DAILY_MOTION_HTTP_QA,'1')
  const url=new URL(process.env.DATABASE_URL||'')
  assert.deepEqual([url.protocol,url.hostname,url.port,url.pathname,url.search],['mysql:','127.0.0.1','33437','/ecfc_native_daily_motion_qa',''])
  assert.equal((globalThis as {prisma?:unknown}).prisma,undefined)
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  process.env.BADGE_GIF_DETAIL_ENABLED='1'
  const {prisma:db}=await import('@/lib/prisma');t.after(()=>db.$disconnect())
  assert.equal(await db.user.count(),0);assert.equal(await db.badge.count(),0)
  const {createMobileAccessToken}=await import('@/lib/mobile-auth')
  const {getCurrentUserById,createSessionToken,authCookieName}=await import('@/lib/auth')
  const {getBadgeExhibitionGallery}=await import('@/lib/badge-service')
  const {setBetaAccessRequired}=await import('@/lib/mobile-beta');await setBetaAccessRequired(false)
  const {middleware}=await import('../middleware');const {NextRequest}=await import('next/server')
  const {workUnitAsyncStorage}=await import('next/dist/server/app-render/work-unit-async-storage.external')
  const {workAsyncStorage}=await import('next/dist/server/app-render/work-async-storage.external')
  const {createRequestStoreForAPI}=await import('next/dist/server/async-storage/request-store')
  const {startOfLocalDay}=await import('@/lib/checkin')
  const {getBeijingDateKey}=await import('@/lib/beijing-time')
  const messages=await import('../app/api/checkin/messages/route')
  const distribution=await import('../app/api/entertainment/daily-draw/distribution/route')
  const motion=await import('../app/api/badges/[badgeId]/motion/route')
  const detail=await import('../app/api/users/me/badges/[badgeId]/route')
  const seed=async()=>{const n='native-daily-'+randomUUID();const u=await db.user.create({data:{username:n,usernameNormalized:n,nickname:n,passwordHash:'fixture-only',status:'ACTIVE',role:'USER',points:1000,Profile:{create:{displayName:n}}}});const s=await db.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {...u,sessionId:s.id,token:await createMobileAccessToken(u.id,s.id)}}
  const [a,b,c]=await Promise.all([seed(),seed(),seed()])
  await db.friendFollow.createMany({data:[{followerId:a.id,followedId:b.id},{followerId:b.id,followedId:a.id}]})
  const now=new Date(),date=startOfLocalDay(now),dateKey=getBeijingDateKey(now)
  const [ma,mb,mc]=await Promise.all([a,b,c].map((u,i)=>db.dailyMessage.create({data:{date,userId:u.id,content:'fixture public '+i,moderationStatus:'APPROVED'}})))
  const hidden=await db.dailyMessage.create({data:{date,userId:b.id,content:'fixture not approved',moderationStatus:'PENDING'}})
  const removed=await db.dailyMessage.create({data:{date,userId:b.id,content:'fixture deleted',isDeleted:true}})
  for(const [i,u] of [a,b,c].entries()){
    const points=[7,14,27][i],draw=await db.entertainmentDailyDraw.create({data:{userId:u.id,dateKey,points,prescriptionCode:randomUUID()}})
    await db.pointLog.create({data:{userId:u.id,action:'ENTERTAINMENT_DAILY_DRAW',points,before:1000,after:1000+points,dailyDrawId:draw.id,businessKey:'fixture-'+draw.id}})
  }
  const seedBadge=async(visibility:'PUBLIC'|'SECRET'|'HIDDEN',enabled=true,state:'READY'|'QUEUED'='READY')=>{
    const id=randomUUID(),rev=randomUUID();const asset=await db.badgeGifAsset.create({data:{id,uploaderId:a.id,sourceKey:'fixture/'+id,sourceBytes:123,state,displayKey:`badge-gif/ready/${id}/${rev}/display.gif`,displayBytes:123,verifiedAt:now}})
    const badgeIdentity=randomUUID();const badge=await db.badge.create({data:{name:'fixture '+badgeIdentity,slug:badgeIdentity,code:badgeIdentity,visibility,isEnabled:enabled,motionAssetId:asset.id}});return {badge,rev,asset}
  }
  const pub=await seedBadge('PUBLIC'),secret=await seedBadge('SECRET'),hiddenBadge=await seedBadge('HIDDEN'),disabled=await seedBadge('PUBLIC',false),queued=await seedBadge('PUBLIC',true,'QUEUED')
  const grayed=await seedBadge('PUBLIC'), inactive=await seedBadge('PUBLIC')
  await db.badge.update({where:{id:inactive.badge.id},data:{isActive:false}})
  await db.userBadge.create({data:{userId:a.id,badgeId:pub.badge.id,status:'ACTIVE'}})
  await db.userBadge.create({data:{userId:a.id,badgeId:grayed.badge.id,status:'GRAYED'}})
  await db.userBadge.create({data:{userId:a.id,badgeId:secret.badge.id,status:'ACTIVE'}})
  const aActor=await getCurrentUserById(a.id), bActor=await getCurrentUserById(b.id);assert.ok(aActor&&bActor)
  const aCookie=await createSessionToken(aActor), bCookie=await createSessionToken(bActor)
  let local=''
  const server=createServer(async(req,res)=>{try{
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
    const path=new URL(local+req.url).pathname,method=req.method||'GET'
    const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
    const ingress=await middleware(new NextRequest(local+req.url,{method,headers}));if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
    const request=new NextRequest(local+req.url,{method,headers})
    if(path==='/api/checkin/messages'&&method==='GET')await send(await messages.GET(request))
    else if(path==='/api/entertainment/daily-draw/distribution'&&method==='GET')await send(await distribution.GET(request))
    else if(/^\/api\/badges\/[^/]+\/motion$/.test(path)&&method==='GET')await send(await motion.GET(request,{params:Promise.resolve({badgeId:path.split('/')[3]})}))
    else if(/^\/api\/users\/me\/badges\/[^/]+$/.test(path)&&method==='GET'){
      const context=createRequestStoreForAPI(request,request.nextUrl,{tags:[],expirationsByCacheKind:new Map()},undefined,undefined)
      const workContext={route:path,isStaticGeneration:false} as Parameters<typeof workAsyncStorage.run>[0]
      await send(await workAsyncStorage.run(workContext,()=>workUnitAsyncStorage.run(context,()=>detail.GET(request,{params:Promise.resolve({badgeId:path.split('/')[5]})}))))
    }
    else await send(new Response(null,{status:404}))
  }catch(e){console.error('isolated native daily/motion HTTP failed',e);res.destroy()}})
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()})
  const addr=server.address();assert.ok(addr&&typeof addr==='object');local='http://127.0.0.1:'+addr.port
  const call=(path:string,token?:string,method='GET')=>fetch(local+path,{method,headers:{'X-ECFC-Client':'android',...(token?{authorization:'Bearer '+token}:{})},signal:AbortSignal.timeout(30000)})
  const web=(id:string,token?:string)=>fetch(local+'/api/users/me/badges/'+id,{headers:token?{cookie:authCookieName+'='+token}:{},signal:AbortSignal.timeout(30000)})
  const privateRead=(r:Response)=>{assert.match(r.headers.get('cache-control')||'',/private.*no-store/);assert.match(r.headers.get('vary')||'',/Authorization/i)}
  const msg='/api/checkin/messages',dist='/api/entertainment/daily-draw/distribution',gif=(id:string)=>`/api/badges/${id}/motion`
  for(const path of [msg,dist,gif(pub.badge.id)]){
    assert.equal((await call(path)).status,401)
    assert.equal((await call(path,'invalid')).status,401)
    assert.equal((await call(path,a.token,'POST')).status,401)
  }
  for(const u of [a,b]){
    const r=await call(msg,u.token);assert.equal(r.status,200,await r.clone().text());privateRead(r)
    const data=await r.json();assert.deepEqual(data.messages.map((x:{id:string})=>x.id).sort(),[ma.id,mb.id,mc.id].sort())
    assert.equal(data.messages.find((x:{userId:string})=>x.userId===u.id).canDelete,true)
    assert.equal(data.messages.find((x:{userId:string})=>x.userId===(u.id===a.id?b.id:a.id)).canDelete,false)
    assert.ok(!JSON.stringify(data).includes(hidden.id)&&!JSON.stringify(data).includes(removed.id))
  }
  let r=await call(msg+'?scope=friends',a.token);assert.equal(r.status,200);privateRead(r);assert.ok((await r.json()).messages.some((x:{id:string})=>x.id===mb.id))
  r=await call(msg+'?scope=friends',c.token);assert.equal(r.status,200);assert.ok(!(await r.json()).messages.some((x:{id:string})=>[ma.id,mb.id].includes(x.id)))
  for(const u of [a,b]){r=await call(dist,u.token);assert.equal(r.status,200,await r.clone().text());privateRead(r);const {data}=await r.json();assert.equal(data.total,3);assert.deepEqual(data.ranges.map((x:{count:number})=>x.count),[1,1,1]);assert.equal(data.unverified,0)}
  for(const u of [a,b]){r=await call(gif(pub.badge.id),u.token);assert.equal(r.status,200,await r.clone().text());privateRead(r);const body=await r.json();assert.ok(body.url.endsWith(`/badges/motion/${pub.asset.id}/${pub.rev}/display.gif`));assert.equal(body.displayBytes,123);for(const x of [secret,hiddenBadge,disabled,queued])assert.equal((await call(gif(x.badge.id),u.token)).status,404)}
  assert.equal((await call(gif(pub.badge.id)+'?unexpected=1',a.token)).status,404)
  // Authenticated gallery opening sends a current-user detail refresh. It must retain
  // the verified motion hint for owned and unowned public badges without leaking keys.
  const gallery=await getBadgeExhibitionGallery(a.id);assert.equal(gallery.items.find(x=>x.id===pub.badge.id)?.hasMotion,true)
  for(const token of [aCookie,bCookie]){const response=await web(pub.badge.id,token);assert.equal(response.status,200);assert.match(response.headers.get('cache-control')||'',/private.*no-store/);const body=await response.json();assert.equal(body.badge.hasMotion,true);assert.ok(!JSON.stringify(body).includes(pub.asset.id))}
  for(const item of [secret,hiddenBadge,disabled,queued,grayed,inactive]){const response=await web(item.badge.id,aCookie);if(response.status===200)assert.notEqual((await response.json()).badge.hasMotion,true,item.badge.id);else assert.equal(response.status,404)}
  assert.equal((await web(secret.badge.id,bCookie)).status,404)
  assert.equal((await web(pub.badge.id)).status,401)
  await db.badgeGifAsset.update({where:{id:pub.asset.id},data:{state:'FAILED'}})
  assert.notEqual((await (await web(pub.badge.id,aCookie)).json()).badge.hasMotion,true)
  assert.equal((await call(gif(pub.badge.id),a.token)).status,404)
  await db.badgeGifAsset.update({where:{id:pub.asset.id},data:{state:'READY'}})
  assert.equal((await (await web(pub.badge.id,aCookie)).json()).badge.hasMotion,true)
  process.env.BADGE_GIF_DETAIL_ENABLED='0';assert.equal((await call(gif(pub.badge.id),a.token)).status,404)
  assert.notEqual((await (await web(pub.badge.id,aCookie)).json()).badge.hasMotion,true)
  await db.mobileAuthSession.update({where:{id:a.sessionId},data:{revokedAt:new Date()}})
  for(const path of [msg,dist,gif(pub.badge.id)])assert.equal((await call(path,a.token)).status,401)
  assert.equal(await db.dailyMessage.count(),5);assert.equal(await db.pointLog.count(),3)
})
