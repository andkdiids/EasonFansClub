import assert from 'node:assert/strict'
import { randomBytes,randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const url=process.env.FRAME_SALARY_ISOLATED_DB_URL
if(url){
 const d=new URL(url)
 assert.equal(d.protocol,'mysql:')
 assert.equal(d.hostname,'127.0.0.1')
 assert.equal(d.port,'56189')
 assert.equal(d.pathname,'/frame_salary_v2_qa')
 process.env.DATABASE_URL=url
 process.env.MOBILE_ACCESS_TOKEN_SECRET=randomBytes(32).toString('hex')
}

test('native creator earnings route accepts real bearer sessions and cannot read another author', {skip:!url}, async()=>{
 const db=new PrismaClient({datasourceUrl:url!})
 const [{GET},{issueMobileSession,getMobileUserById},{settleFrameCreatorSalarySnapshot},{completedFrameRevenueWeek,frameRevenueMonth}]=await Promise.all([
  import('../app/api/studio/frame-revenue/route'),import('../lib/mobile-auth'),import('../lib/avatar-frame-creator-salary-settlement'),import('../lib/avatar-frame-market-rules'),
 ])
 const prefix='qa-revenue-bearer-'+randomUUID(),ids:string[]=[]
 async function user(suffix:string){
  const username=prefix+'-'+suffix
  const row=await db.user.create({data:{username,usernameNormalized:username,nickname:username,passwordHash:'isolated-fixture',
   status:'ACTIVE',Profile:{create:{displayName:username}}}})
  ids.push(row.id);return row
 }
 try{
  const creator=await user('owner'),other=await user('other')
  const now=new Date()
  // Always choose a closed week even if CI runs at the first ten minutes on Monday.
  const period=completedFrameRevenueWeek(new Date(now.getTime()-600_000)),month=frameRevenueMonth(period.end)
  await db.frameRevenueMonth.create({data:{creatorId:creator.id,month,capUnits:BigInt(1874000)}})
  await settleFrameCreatorSalarySnapshot({creatorId:creator.id,weekStart:period.start,activationWeekStart:period.start,eligibleProjectCount:1},{db,clock:()=>now})
  const [owner,foreign]=await Promise.all([creator,other].map(async row=>issueMobileSession((await getMobileUserById(row.id))!)))
  const {NextRequest}=await import('next/server')
  const {middleware}=await import('../middleware')
  const authHeaders={Authorization:'Bearer '+owner.accessToken}
  const nativeIngress=await middleware(new NextRequest('https://ecfc.fans/api/studio/frame-revenue',{headers:authHeaders}))
  assert.equal(nativeIngress.headers.get('x-middleware-next'),'1')
  for(const [path,method] of [['/api/studio/frame-revenue/anything','GET'],['/api/studio/frame-revenue','POST']]){
   const blocked=await middleware(new NextRequest('https://ecfc.fans'+path,{headers:authHeaders,method}))
   assert.notEqual(blocked.headers.get('x-middleware-next'),'1')
  }
  const base='https://example.invalid/api/studio/frame-revenue?month='+month
  const read=(token:string,query='')=>GET(new Request(base+query,{headers:{Authorization:'Bearer '+token}}))
  const ok=await read(owner.accessToken)
  assert.equal(ok.status,200);assert.match(ok.headers.get('cache-control')??'',/private, no-store/)
  assert.match(ok.headers.get('vary')??'',/Cookie, Authorization/)
  assert.equal((await ok.json()).actual.monthSalaryPaid,27)
  const zero=await read(foreign.accessToken)
  assert.equal(zero.status,200);assert.equal((await zero.json()).actual.monthSalaryPaid,0)
  for(const query of ['&creatorId='+creator.id,'&userId='+creator.id]){
   const denied=await read(foreign.accessToken,query)
   assert.equal(denied.status,403);assert.deepEqual(await denied.json(),{code:'OWNER_SCOPE_ONLY'})
  }
  assert.equal((await read('invalid-isolated-token')).status,401)
  await db.mobileAuthSession.updateMany({where:{userId:creator.id},data:{revokedAt:new Date()}})
  assert.equal((await read(owner.accessToken)).status,401)
 }finally{
  if(ids.length){
   await db.notification.deleteMany({where:{recipientId:{in:ids}}})
   await db.frameCreatorWeeklySalary.deleteMany({where:{creatorId:{in:ids}}})
   await db.frameRevenueMonth.deleteMany({where:{creatorId:{in:ids}}})
   await db.pointLog.deleteMany({where:{userId:{in:ids}}})
   await db.mobileAuthSession.deleteMany({where:{userId:{in:ids}}})
   await db.profile.deleteMany({where:{userId:{in:ids}}})
   await db.user.deleteMany({where:{id:{in:ids}}})
  }
  await db.$disconnect()
 }
})
