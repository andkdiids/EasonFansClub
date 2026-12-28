import './fixtures/next-request-test-bootstrap'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import test from 'node:test'
import type { BadgeSeriesCompletionView, BadgeCollectionView, BadgeView } from '../lib/badge-types'

type Detail = BadgeSeriesCompletionView & { series: BadgeSeriesCompletionView['series'] & {completionRewardBadgeId: string|null}; items: BadgeView[] }
test('actual isolated Bearer HTTP list/detail share privacy-safe authoritative series progress', {
  skip: process.env.BADGE_SERIES_MYSQL_QA !== '1', timeout: 180_000,
}, async t => {
  const db=new URL(process.env.DATABASE_URL||'')
  assert.deepEqual([db.protocol,db.hostname,db.port,db.pathname],['mysql:','127.0.0.1','56361','/badge_gif_qa'])
  process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(48).toString('hex')
  process.env.JWT_SECRET=randomBytes(48).toString('hex')
  const {prisma}=await import('../lib/prisma')
  const {createMobileAccessToken}=await import('../lib/mobile-auth')
  const {workUnitAsyncStorage}=await import('next/dist/server/app-render/work-unit-async-storage.external')
  const {workAsyncStorage}=await import('next/dist/server/app-render/work-async-storage.external')
  const {createRequestStoreForAPI}=await import('next/dist/server/async-storage/request-store')
  const {NextRequest}=await import('next/server')
  const list=await import('../app/api/users/me/badges/route')
  const detail=await import('../app/api/badge-series/[seriesId]/route')
  t.after(()=>prisma.$disconnect())
  const tag='series-'+randomUUID()
  const seed=async (label:string)=>{
    const name=tag+'-'+label
    const user=await prisma.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-only',email:name+'@example.invalid',status:'ACTIVE',role:'USER',Profile:{create:{displayName:name}}}})
    const session=await prisma.mobileAuthSession.create({data:{userId:user.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900_000)}})
    return {...user,token:await createMobileAccessToken(user.id,session.id)}
  }
  const [owner,complete,partial,viewer]=await Promise.all(['owner','complete','partial','viewer'].map(seed))
  const series=await prisma.badgeSeries.create({data:{code:tag+'-main',name:tag+' main'}})
  const privateSeries=await prisma.badgeSeries.create({data:{code:tag+'-private',name:tag+' private series'}})
  const create=async(label:string,visibility:'PUBLIC'|'HIDDEN'|'SECRET'='PUBLIC',flags:{isEnabled?:boolean;isActive?:boolean;countsTowardSeriesCompletion?:boolean;seriesId?:string}={})=>prisma.badge.create({data:{code:tag+'-'+label,slug:tag+'-'+label,name:tag+' '+label,description:tag+' '+label+' private metadata',visibility,seriesId:series.id,countsTowardSeriesCompletion:true,...flags}})
  const [a,b,secret,hidden,reward,excluded,disabled,inactive,privateItem]=await Promise.all([
    create('visible-a'),create('visible-b'),create('secret','SECRET'),create('hidden','HIDDEN'),create('secret-reward','SECRET'),create('non-target','PUBLIC',{countsTowardSeriesCompletion:false}),create('disabled','SECRET',{isEnabled:false}),create('inactive','SECRET',{isActive:false}),create('private-only','SECRET',{seriesId:privateSeries.id}),
  ])
  await prisma.badgeSeries.update({where:{id:series.id},data:{completionRewardBadgeId:reward.id}})
  await prisma.badgeSerialEdition.create({data:{badgeId:b.id,enabled:true,kind:'LIMITED',total:30,digits:3,method:'SEQUENTIAL'}})
  // Direct fixture rows only: deliberately avoid grantBadge and all reward effects.
  await prisma.userBadge.createMany({data:[
    ...[a,b].map(x=>({userId:owner.id,badgeId:x.id})),
    ...[a,b,secret,hidden].map(x=>({userId:complete.id,badgeId:x.id,isHidden:x.id===hidden.id})),
    {userId:partial.id,badgeId:a.id},
    {userId:owner.id,badgeId:secret.id,status:'EXPIRED' as const,expiresAt:new Date(Date.now()-1000),expiredAt:new Date()},
  ]})
  const ownershipBefore=await prisma.userBadge.count({where:{userId:{in:[owner.id,complete.id,partial.id,viewer.id]}}})
  let origin=''
  const server=createServer(async(req,res)=>{
    try {
      const headers=new Headers()
      for(const [key,value] of Object.entries(req.headers)) if(typeof value==='string') headers.set(key,value)
      const url=new URL(req.url||'/',origin)
      const request=new NextRequest(url,{headers})
      const match=url.pathname.match(/^\/api\/badge-series\/([^/]+)$/)
      const context=createRequestStoreForAPI(request,request.nextUrl,{tags:[],expirationsByCacheKind:new Map()},undefined,undefined)
      const workContext={route:url.pathname,isStaticGeneration:false} as Parameters<typeof workAsyncStorage.run>[0]
      const out=await workAsyncStorage.run(workContext,()=>workUnitAsyncStorage.run(context,()=>url.pathname==='/api/users/me/badges'?list.GET(request):match?detail.GET(request,{params:Promise.resolve({seriesId:decodeURIComponent(match[1])})}):Promise.resolve(new Response(null,{status:404}))))
      res.writeHead(out.status,Object.fromEntries(out.headers))
      res.end(Buffer.from(await out.arrayBuffer()))
    } catch {res.writeHead(500).end()}
  })
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  const addr=server.address();assert.ok(addr&&typeof addr==='object');origin='http://127.0.0.1:'+addr.port
  const request=async(path:string,token?:string)=>{
    const response=await fetch(origin+path,{headers:token?{authorization:'Bearer '+token}:{},signal:AbortSignal.timeout(30_000)})
    const body=await response.json().catch(()=>null);return {status:response.status,cache:response.headers.get('cache-control'),body}
  }
  const project=(value:BadgeSeriesCompletionView)=>({collected:value.collected,total:value.total,percentage:value.percentage,completed:value.completed,displayPercentage:value.displayPercentage,completionState:value.completionState})
  const compare=async(user:typeof owner)=>{
    const response=await request('/api/users/me/badges',user.token)
    assert.equal(response.status,200);assert.equal(response.cache,'private, no-store')
    const data=response.body as BadgeCollectionView
    const progress=data.seriesCompletions?.find(x=>x.series.id===series.id);assert.ok(progress)
    const d=await request('/api/badge-series/'+series.id,user.token)
    assert.equal(d.status,200);assert.equal(d.cache,'private, no-store')
    assert.deepEqual(project(d.body),project(progress))
    return {data,progress,detail:d.body as Detail}
  }
  const incomplete=await compare(owner)
  assert.deepEqual(project(incomplete.progress),{collected:2,total:2,percentage:99,completed:false,displayPercentage:null,completionState:'INCOMPLETE_UNDISCLOSED'})
  const serialized=JSON.stringify([incomplete.data,incomplete.detail])
  for(const badge of [secret,reward,privateItem,disabled,inactive]) {assert.ok(!serialized.includes(badge.id));assert.ok(!serialized.includes(badge.name))}
  assert.ok(!serialized.includes(hidden.name));assert.ok(!JSON.stringify(incomplete.detail).includes(hidden.id))
  assert.equal(incomplete.detail.series.completionRewardBadgeId,null)
  assert.equal(incomplete.detail.reward,null)
  assert.equal(incomplete.detail.items.some((badge)=>badge.id===excluded.id),true)
  assert.equal((await request('/api/badge-series/'+privateSeries.id,owner.token)).status,404)
  const full=await compare(complete)
  assert.deepEqual(project(full.progress),{collected:4,total:4,percentage:100,completed:true,displayPercentage:100,completionState:'COMPLETE'})
  assert.equal(full.detail.items.some(b=>b.id===secret.id),true)
  assert.equal(full.detail.reward,null)
  const half=await compare(partial)
  assert.deepEqual(project(half.progress),{collected:1,total:2,percentage:50,completed:false,displayPercentage:50,completionState:'INCOMPLETE'})
  const other=await request('/api/badge-series/'+series.id+'?user='+complete.uid,viewer.token)
  assert.equal(other.status,200);assert.equal(other.body.completionState,'VISITOR_VISIBLE_ONLY')
  assert.equal(other.body.completed,false);assert.equal(other.body.displayPercentage,null);assert.ok(other.body.percentage<100)
  const otherJson=JSON.stringify(other.body)
  for(const badge of [secret,hidden,reward,privateItem])assert.ok(!otherJson.includes(badge.id))
  assert.equal(other.body.series.completionRewardBadgeId,null)
  assert.equal((await request('/api/badge-series/'+privateSeries.id+'?user='+complete.uid,viewer.token)).status,404)
  assert.equal((await request('/api/users/me/badges')).status,401)
  assert.equal((await request('/api/users/me/badges','invalid-token')).status,401)
  assert.equal((await request('/api/badge-series/'+series.id)).status,401)
  assert.equal(await prisma.userBadge.count({where:{userId:{in:[owner.id,complete.id,partial.id,viewer.id]}}}),ownershipBefore)
  assert.equal(await prisma.userBadge.count({where:{badgeId:reward.id}}),0)
  console.info('PASS isolated actual HTTP owner missing/complete/partial, visitor, secret reward/privacy, no reward issuance')
})
