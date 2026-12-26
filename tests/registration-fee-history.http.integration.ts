import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import type {PointActionType} from '@prisma/client'
import type {RegistrationFeeCategory} from '../lib/registration-fee-constants'

const config=JSON.parse(readFileSync(process.env.FEE_HISTORY_QA_SECRET_FILE||'', 'utf8'))
if(config.databaseUrl!=='mysql://root@127.0.0.1:33397/ecfc_fee_history_qa'||config.baseUrl!=='http://127.0.0.1:32197')throw Error('ISOLATED_QA_ONLY')
process.env.DATABASE_URL=config.databaseUrl
process.env.JWT_SECRET=config.jwtSecret
process.env.MOBILE_ACCESS_TOKEN_SECRET=config.mobileSecret

type Seed={id:string;category:RegistrationFeeCategory;action:PointActionType;points:number;createdAt:Date;businessKey?:string;growthTaskCode?:string;reversalOfBusinessKey?:string}
async function main(){
  const {prisma}=await import('../lib/prisma')
  const {createSessionToken,authCookieName}=await import('../lib/auth')
  const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth')
  const {registrationFeeSourceCategorySql}=await import('../lib/registration-fee-sources')
  const prefix='fee-summary-qa-'+randomUUID(), ownerId=prefix+'-owner', otherId=prefix+'-other'
  const data:Seed[]=[]
  const inside=new Date('2026-09-10T00:00:00.000Z'), lower=new Date('2026-09-09T16:00:00.000Z'), upper=new Date('2026-09-10T16:00:00.000Z')
  const add=(category:RegistrationFeeCategory,action:PointActionType,points:number,extra:Partial<Omit<Seed,'id'|'category'|'action'|'points'>>={})=>{
    const id=prefix+'-'+String(data.length).padStart(3,'0')
    data.push({id,category,action,points,createdAt:inside,businessKey:id,...extra})
  }
  // More than a page for the same category/time: verify deterministic id tie-breaks.
  for(let i=0;i<27;i++)add('checkin','DAILY_CHECK_IN',7)
  add('checkin','CONTINUOUS_CHECK_IN_BONUS',14,{createdAt:lower})
  add('checkin','CHECK_IN_MAKEUP',-74)
  add('checkin','DAILY_CHECK_IN',3,{createdAt:new Date(lower.getTime()-1)})
  add('checkin','DAILY_CHECK_IN',5,{createdAt:upper})
  add('prescription','ENTERTAINMENT_DAILY_DRAW',17)
  add('shun','SHUN_STEAL',14)
  add('shun','SHUN_STEAL',-7)
  add('shun','SHUN_RECOVERY',7)
  add('shun','SHUN_COMPENSATION',4)
  add('shun','SHUN_ITEM_PACK_PURCHASE',-74)
  add('dailyActivity','POST_DAILY_FIRST',7)
  add('dailyActivity','COMMENT_POST',1)
  add('dailyActivity','COMMENT_REVOKE',-1)
  add('dailyActivity','GROWTH_REWARD',7,{growthTaskCode:'DAILY_GAME'})
  add('dailyActivity','GROWTH_REWARD_REVERSAL',-2,{growthTaskCode:'CONTENT_SHARE_ACTIVE',reversalOfBusinessKey:prefix+'-original'})
  add('growth','GROWTH_REWARD',74,{growthTaskCode:'WEEKLY_MILESTONE_5'})
  add('growth','GROWTH_REWARD',27,{growthTaskCode:'PROFILE_COMPLETE'})
  add('growth','GROWTH_REWARD',5,{growthTaskCode:'FUTURE_GROWTH_CODE'})
  add('growth','GROWTH_REWARD_REVERSAL',-2,{growthTaskCode:'POST_COLLECTED'})
  add('growth','ACTIVITY_REWARD',16)
  add('event','ACTIVITY_REGISTRATION_FEE',-40)
  add('event','ACTIVITY_REGISTRATION_REFUND',40)
  add('event','ACTIVITY_LOTTERY_PRIZE',12)
  add('event','TOPIC_ACTIVITY_REWARD',74)
  add('packet','USER_REWARD',127,{businessKey:'redemption:packet-'+randomUUID()})
  add('redemption','USER_REWARD',19,{businessKey:'redemption:'+prefix})
  add('system','USER_REWARD',4,{businessKey:'user-reward:'+prefix})
  add('system','ADMIN_ADJUST',-2)
  add('creator','AVATAR_FRAME_CREATOR_SETTLEMENT',21)
  add('pharmacy','PHARMACY_DRAW_COST',-27)
  add('pharmacy','PHARMACY_PRIZE_REWARD',7)
  add('market','MATERIAL_REDEMPTION',-7)
  add('market','MATERIAL_REDEMPTION_REFUND',7)
  add('market','AVATAR_FRAME_PURCHASE',-27)
  add('leaderboard','LEADERBOARD_WEEKLY_REWARD',27)
  add('entertainment','GUESS_SONG_DUEL_WIN',7)
  add('other','USER_REWARD',8,{businessKey:prefix+'-unknown'})
  add('other','FEATURED_POST',1)
  add('other','ADMIN_ADJUST',0) // Zero rows are not money movements and stay hidden.
  const sums=(rows:Seed[])=>{
    const nonzero=rows.filter(r=>r.points!==0)
    const income=nonzero.reduce((n,r)=>n+Math.max(0,r.points),0)
    const expense=nonzero.reduce((n,r)=>n+Math.max(0,-r.points),0)
    return {count:nonzero.length,income,expense,net:income-expense}
  }
  try{
    const [{db}]=await prisma.$queryRaw<Array<{db:string}>>`SELECT DATABASE() AS db`
    assert.equal(db,'ecfc_fee_history_qa')
    let balance=1000
    const all=sums(data)
    const create=(id:string,points:number)=>prisma.user.create({data:{id,username:id,usernameNormalized:id,nickname:'isolated fee',passwordHash:'fixture',points,status:'ACTIVE',Profile:{create:{displayName:'isolated fee'}}}})
    const [owner,other]=await Promise.all([create(ownerId,balance+all.net),create(otherId,9999)])
    await prisma.pointLog.createMany({data:data.map(row=>{
      const before=balance;balance+=row.points
      return {id:row.id,action:row.action,points:row.points,createdAt:row.createdAt,businessKey:row.businessKey,
        growthTaskCode:row.growthTaskCode,reversalOfBusinessKey:row.reversalOfBusinessKey,userId:ownerId,before,after:balance}
    })})
    await prisma.pointLog.create({data:{id:prefix+'-foreign',userId:otherId,action:'DAILY_CHECK_IN',points:9999,before:0,after:9999,createdAt:inside}})
    const cookies=async(user:typeof owner)=>({Cookie:authCookieName+'='+await createSessionToken(user)})
    const ownerHeaders=await cookies(owner), otherHeaders=await cookies(other)
    const endpoint=config.baseUrl+'/api/points/history'
    const get=(params:Record<string,string>,headers:Record<string,string>={})=>fetch(endpoint+'?'+new URLSearchParams(params),{headers,redirect:'manual'})
    const read=async(params:Record<string,string>,headers:Record<string,string>=ownerHeaders)=>{
      const response=await get(params,headers)
      assert.equal(response.status,200)
      // Next dev may normalize private,no-store into stricter no-store/no-cache.
      const cacheControl=response.headers.get('cache-control')||''
      assert.match(cacheControl,/no-store/)
      assert.doesNotMatch(cacheControl,/\b(?:public|immutable)\b/)
      const body=await response.json()
      assert.equal(body.ok,true)
      return body.data
    }
    const state=async()=>[
      await prisma.user.findMany({where:{id:{in:[ownerId,otherId]}},select:{id:true,points:true},orderBy:{id:'asc'}}),
      await prisma.pointLog.findMany({where:{userId:{in:[ownerId,otherId]}},select:{id:true,points:true,before:true,after:true},orderBy:{id:'asc'}}),
    ]
    const before=await state()
    assert.equal((await get({})).status,401)
    assert.equal((await get({category:'unknown'},ownerHeaders)).status,400)
    assert.equal((await get({summary:'0'},ownerHeaders)).status,400)
    assert.equal((await get({asOf:'invalid'},ownerHeaders)).status,400)
    const full=await read({range:'all',pageSize:'5',category:'all',summary:'1'})
    assert.deepEqual(full.summary.total,all)
    assert.equal(full.total,all.count)
    assert.equal(full.records.length,5)
    assert.equal(full.currentBalance,1000+all.net)
    const legacyFirst=await read({range:'all',page:'1',pageSize:'5'})
    assert.equal(legacyFirst.summary,null)
    assert.equal(legacyFirst.total,all.count)
    assert.deepEqual(legacyFirst.records,full.records)
    const legacyNext=await read({range:'all',page:'2',pageSize:'5'})
    assert.equal(legacyNext.summary,null)
    assert.equal(legacyNext.total,all.count)
    const mobileUser=await getMobileUserById(ownerId)
    assert.ok(mobileUser)
    const mobileHeaders={Authorization:'Bearer '+(await issueMobileSession(mobileUser)).accessToken}
    const legacyMobile=await read({range:'all',page:'1',pageSize:'20'},mobileHeaders)
    assert.equal(legacyMobile.summary,null)
    assert.equal(legacyMobile.total,all.count)
    assert.equal(legacyMobile.currentBalance,1000+all.net)
    const reused=await read({range:'all',category:'shun',page:'1',summary:'0',asOf:full.snapshotAt})
    assert.equal(reused.summary,null)
    assert.equal(reused.snapshotAt,full.snapshotAt)
    assert.equal(reused.total,sums(data.filter(row=>row.category==='shun')).count)
    for(const source of full.summary.sources)assert.deepEqual(
      {count:source.count,income:source.income,expense:source.expense,net:source.net},sums(data.filter(r=>r.category===source.category)))
    const scope=data.filter(r=>r.createdAt>=lower&&r.createdAt<upper)
    const filtered=await read({range:'date',date:'2026-09-10',category:'checkin',pageSize:'5'})
    assert.deepEqual(filtered.summary.total,sums(scope))
    assert.equal(filtered.filter.category,'checkin')
    const scopedCheckin=scope.filter(r=>r.category==='checkin'&&r.points!==0)
    assert.equal(filtered.total,scopedCheckin.length)
    const ids=[...filtered.records.map((r:{id:string})=>r.id)]
    for(let i=2;i<=filtered.totalPages;i++){
      const next=await read({range:'date',date:'2026-09-10',category:'checkin',pageSize:'5',page:String(i),summary:'0',asOf:filtered.snapshotAt})
      assert.equal(next.summary,null)
      assert.equal(next.snapshotAt,filtered.snapshotAt)
      assert.equal(next.total,scopedCheckin.length)
      ids.push(...next.records.map((r:{id:string})=>r.id))
    }
    const expectIds=scopedCheckin.sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime()||b.id.localeCompare(a.id)).map(r=>r.id)
    assert.deepEqual(ids,expectIds)
    const cutoff=await read({range:'date',date:'2026-09-10',category:'all',summary:'1',asOf:inside.toISOString()})
    assert.deepEqual(cutoff.summary.total,sums(scope.filter(r=>r.createdAt<inside)))
    const refund=await read({category:'event'})
    assert.equal(refund.summary.sources.find((r:{category:string})=>r.category==='event').expense,40)
    assert.equal(refund.records.some((r:{amount:number})=>r.amount<0),true)
    const packet=await read({category:'packet'})
    assert.equal(packet.total,1)
    assert.equal(packet.records[0].amount,127)
    const otherAccount=await read({userId:ownerId,category:'checkin'},otherHeaders)
    assert.equal(otherAccount.total,1)
    assert.equal(otherAccount.summary.total.income,9999)
    assert.equal(otherAccount.records[0].id,prefix+'-foreign')
    const located=await read({record:data.find(x=>x.category==='packet')!.id,category:'all',summary:'1'})
    assert.ok(located.focusRecordId)
    assert.deepEqual(located.summary.total,all)
    const refused=await read({record:prefix+'-foreign'})
    assert.equal(refused.focusRecordId,undefined)
    assert(!refused.records.some((r:{id:string})=>r.id===prefix+'-foreign'))
    // Real MySQL CASE future-action fallback without modifying the real enum.
    const future=await prisma.$queryRaw<Array<{category:string}>>`SELECT ${registrationFeeSourceCategorySql} AS category FROM (SELECT 'FUTURE_UNKNOWN_ACTION' AS action, NULL AS businessKey, NULL AS growthTaskCode) AS synthetic`
    assert.equal(future[0].category,'other')
    assert.deepEqual(await state(),before)
    console.log('REGISTRATION_FEE_REAL_HTTP_MYSQL_PASS',{rows:data.length,categoryCount:full.summary.sources.length,pages:filtered.totalPages,productionTouched:false})
  }finally{
    await prisma.$disconnect()
  }
}
main().catch(error=>{console.error(error instanceof assert.AssertionError?error.message:error.name);process.exitCode=1})
