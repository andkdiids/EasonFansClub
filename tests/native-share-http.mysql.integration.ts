import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { Readable } from 'node:stream'
import test from 'node:test'

test('native share real HTTP: lost receipt, concurrent duplicate, auth and isolation', {timeout:120_000}, async t=>{
  assert.equal(process.env.SHARE_HTTP_MYSQL_QA,'1','manual isolated opt-in')
  const db=new URL(process.env.DATABASE_URL||'')
  assert.equal(db.protocol,'mysql:');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'33437');assert.equal(db.pathname,'/ecfc_share_http_qa');assert.equal(db.search,'')
  assert.equal((globalThis as any).prisma,undefined,'refuse inherited client')
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  const {prisma}=await import('../lib/prisma');t.after(()=>prisma.$disconnect())
  assert.equal(await prisma.user.count(),0);assert.equal(await prisma.pointLog.count(),0);assert.equal(await prisma.growthTaskCompletion.count(),0);assert.equal(await prisma.mobileAuthSession.count(),0)
  const {createMobileAccessToken}=await import('../lib/mobile-auth')
  const {setBetaAccessRequired}=await import('../lib/mobile-beta')
  const {getShanghaiDateKey}=await import('../lib/checkin');const day=getShanghaiDateKey()
  const {middleware}=await import('../middleware');const {NextRequest}=await import('next/server')
  const {POST}=await import('../app/api/growth/actions/share/route')
  await setBetaAccessRequired(false)
  let origin='',dropped=0,routeCalled=0
  const path='/api/growth/actions/share'
  const server=createServer(async(req,res)=>{try{
    if(req.url!==path||req.method!=='POST'){res.writeHead(404).end();return}
    const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(typeof v==='string')headers.set(k,v)
    const ingress=await middleware(new NextRequest(origin+path,{method:'POST',headers}))
    const send=async(r:Response)=>{res.writeHead(r.status,Object.fromEntries(r.headers));res.end(Buffer.from(await r.arrayBuffer()))}
    if(ingress.headers.get('x-middleware-next')!=='1'){await send(ingress);return}
    routeCalled++
    const result=await POST(new Request(origin+path,{method:'POST',headers,body:Readable.toWeb(req) as ReadableStream,duplex:'half'} as RequestInit))
    if(headers.get('x-qa-drop-after-commit')==='1'){assert.equal(result.status,200);assert.equal((await result.json()).awardedAmount,2);dropped++;res.destroy();return}
    await send(result)
  }catch(e){console.error('isolated HTTP error',e);res.destroy()}})
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
  const address=server.address();assert.ok(address&&typeof address==='object');origin='http://127.0.0.1:'+address.port
  const seed=async()=>{const name='share-http-'+randomUUID();const user=await prisma.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',email:name+'@example.invalid',points:200,status:'ACTIVE',role:'USER',Profile:{create:{displayName:name}}}});const session=await prisma.mobileAuthSession.create({data:{userId:user.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}});return {id:user.id,sessionId:session.id,token:await createMobileAccessToken(user.id,session.id)}}
  const [a,b]=await Promise.all([seed(),seed()])
  const send=async(token:string|undefined,body:object,extra:Record<string,string>={})=>{const r=await fetch(origin+path,{method:'POST',headers:{'content-type':'application/json','X-ECFC-Client':'android','X-ECFC-App-Version':'1.0.0-beta.6',...(token?{authorization:'Bearer '+token}:{}),...extra},body:JSON.stringify(body),signal:AbortSignal.timeout(20_000)});return {status:r.status,body:await r.json(),cache:r.headers.get('cache-control')}}
  const ok=(r:Awaited<ReturnType<typeof send>>,value:number)=>{assert.equal(r.status,200,JSON.stringify(r.body));assert.equal(r.body.ok,true);assert.equal(r.body.awardedAmount,value);assert.match(r.cache||'',/private.*no-store/)}
  const check=async(id:string,reward:number)=>{assert.equal((await prisma.user.findUniqueOrThrow({where:{id}})).points,200+reward);const led=await prisma.pointLog.findMany({where:{userId:id,growthTaskCode:'CONTENT_SHARE_ACTIVE'}});assert.equal(led.length,reward?1:0);if(reward){assert.equal(led[0].action,'GROWTH_REWARD');assert.equal(led[0].points,2);assert.equal(led[0].before,200);assert.equal(led[0].after,202);assert.equal(led[0].sourceEventId,'content:'+day);assert.ok(led[0].businessKey)};const c=await prisma.growthTaskCompletion.findMany({where:{userId:id,taskCode:'CONTENT_SHARE_ACTIVE'}});assert.equal(c.length,reward?1:0);if(reward){assert.equal(c[0].periodKey,day);assert.equal(c[0].sourceEventId,'content:'+day);assert.equal(c[0].rewardAmount,2)}}
  assert.equal((await send(undefined,{contentId:'qa-no-auth'})).status,401)
  assert.equal((await send('bad-token',{contentId:'qa-invalid'})).status,401)
  assert.equal((await send(a.token,{contentId:' '})).status,400)
  await check(a.id,0);await check(b.id,0)
  await assert.rejects(send(a.token,{contentId:'qa-A',userId:b.id},{'x-qa-drop-after-commit':'1'}));assert.equal(dropped,1)
  await check(a.id,2);await check(b.id,0);ok(await send(a.token,{contentId:'qa-A',userId:b.id}),0);ok(await send(a.token,{contentId:'different-A-content'}),0)
  const concurrent=await Promise.all([send(b.token,{contentId:'qa-B-one',userId:a.id}),send(b.token,{contentId:'qa-B-two',userId:a.id})]);let received=0
  for(const r of concurrent){assert.ok(r.status===200||r.status===503,JSON.stringify(r));if(r.status===200){assert.ok([0,2].includes(r.body.awardedAmount));received+=r.body.awardedAmount}}
  if(concurrent.some(r=>r.status===503)){const retry=await send(b.token,{contentId:'qa-B-retry'});assert.equal(retry.status,200);received+=retry.body.awardedAmount}
  assert.equal(received,2);ok(await send(b.token,{contentId:'qa-B-duplicate'}),0);await check(a.id,2);await check(b.id,2)
  const forged=await createMobileAccessToken(a.id,b.sessionId);assert.equal((await send(forged,{contentId:'qa-forged'})).status,401)
  await prisma.mobileAuthSession.update({where:{id:a.sessionId},data:{revokedAt:new Date()}})
  assert.equal((await send(a.token,{contentId:'qa-revoked'})).status,401)
  await check(a.id,2);await check(b.id,2);assert.equal(await prisma.pointLog.count({where:{growthTaskCode:'CONTENT_SHARE_ACTIVE'}}),2);assert.equal(getShanghaiDateKey(),day);assert.ok(routeCalled>=7)
  console.log(JSON.stringify({result:'PASS',day,realSocket:true,realMiddleware:true,realRoute:true,dropped,routeCalled,accounts:2,rewardPerAccount:2,totalLedger:2,concurrentStatuses:concurrent.map(r=>r.status)}))
})
