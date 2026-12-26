import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {getBeijingDateKey} from '../lib/beijing-time'
import {PUBLIC_COS_HOST} from '../lib/media-url'

const config=JSON.parse(readFileSync(process.env.MATERIAL_REMINDER_QA_SECRET_FILE||'', 'utf8'))
if(config.databaseUrl!=='mysql://root:material-popup-qa@127.0.0.1:33398/ecfc_material_popup_qa'||config.baseUrl!=='http://127.0.0.1:32208')throw Error('ISOLATED_QA_ONLY')
process.env.DATABASE_URL=config.databaseUrl
process.env.JWT_SECRET=config.jwtSecret
process.env.MOBILE_ACCESS_TOKEN_SECRET=config.mobileSecret

async function main(){
  const {prisma}=await import('../lib/prisma')
  const {createSessionToken,authCookieName}=await import('../lib/auth')
  const {getMobileUserById,issueMobileSession}=await import('../lib/mobile-auth')
  const {activityRegistrationSuccessNotificationKey}=await import('../lib/activity-registration')
  // Real registration notifications use a composite key bounded by VARCHAR(191).
  const prefix='mrqa-'+randomUUID().replace(/-/g,'').slice(0,14)
  try{
    const [{db}]=await prisma.$queryRaw<Array<{db:string}>>`SELECT DATABASE() AS db`
    assert.equal(db,'ecfc_material_popup_qa')
    const user=async(label:string,admin=false)=>prisma.user.create({data:{
      id:prefix+'-'+label,username:prefix+'-'+label,usernameNormalized:prefix+'-'+label,nickname:'isolated '+label,
      passwordHash:'fixture',points:500,status:'ACTIVE',...(admin?{role:'SUPER_ADMIN' as const}:{}),Profile:{create:{displayName:'isolated '+label}},
    }})
    const [admin,owner,other]=await Promise.all([user('admin',true),user('owner'),user('other')])
    const cookie=async(u:typeof owner)=>({Cookie:authCookieName+'='+await createSessionToken(u)})
    const adminHeaders=await cookie(admin),ownerHeaders=await cookie(owner),otherHeaders=await cookie(other)
    const mobileUser=await getMobileUserById(owner.id);assert.ok(mobileUser)
    const bearer={Authorization:'Bearer '+(await issueMobileSession(mobileUser)).accessToken}
    const endpoint='/api/material-redemptions/reminders',adminEndpoint='/api/admin/material-redemptions'
    const request=async(path:string,headers:Record<string,string>={},method='GET',body?:unknown)=>{
      const response=await fetch(config.baseUrl+path,{method,headers:{...headers,...(body!==undefined?{'Content-Type':'application/json'}:{})},...(body!==undefined?{body:JSON.stringify(body)}:{}),redirect:'manual'})
      const data=await response.json().catch(()=>({}))
      return {status:response.status,data,cache:response.headers.get('cache-control')||''}
    }
    const expect=async(path:string,headers:Record<string,string>,method='GET',body?:unknown)=>{
      const r=await request(path,headers,method,body)
      assert(r.status>=200&&r.status<300,JSON.stringify({path,status:r.status,code:r.data.code,message:r.data.message}))
      return r.data
    }
    const post=(headers:Record<string,string>,body:Record<string,unknown>)=>expect(endpoint,headers,'POST',body)
    const read=async(headers:Record<string,string>=ownerHeaders)=>{
      const r=await request(endpoint,headers);assert.equal(r.status,200);assert.equal(r.data.enabled,true)
      assert.match(r.cache,/no-store/);assert.doesNotMatch(r.cache,/\b(public|immutable)\b/);return r.data.candidates as Array<{materialId:string;activityKey:string;redemptionDate:string;state:string;href:string}>
    }
    const now=new Date(),date=getBeijingDateKey(now),midnight=new Date(date+'T00:00:00+08:00'),tomorrow=new Date(midnight.getTime()+86_400_000),nextDate=getBeijingDateKey(tomorrow)
    const start=midnight.toISOString(),end=new Date(tomorrow.getTime()+86_400_000-1).toISOString()
    const cover='https://'+PUBLIC_COS_HOST+'/material-redemptions/'+randomUUID()+'.webp'
    const draft=(label:string,extra:Record<string,unknown>={})=>({title:'isolated '+label,description:'isolated material',coverImageUrl:cover,
      instructions:'isolated instructions',cost:7,stockTotal:3,perUserLimit:2,exchangeStartAt:start,exchangeEndAt:end,redeemEndAt:end,
      status:'PUBLISHED',redemptionRule:'DEFAULT',linkedActivityId:'',rules:[{type:'NONE',operator:'EQ',value:''}],...extra})
    // Existing historical material gets no implicit reminder. Legacy editor
    // update without a new reminder object must not enroll it either.
    const legacy=await prisma.materialRedemption.create({data:{title:'legacy material',description:'legacy',coverImageUrl:cover,instructions:'legacy',cost:0,
      stockTotal:2,stockRemaining:2,exchangeStartAt:new Date(start),exchangeEndAt:new Date(end),redeemEndAt:new Date(end),status:'PUBLISHED',publishedAt:now,createdByAdminId:admin.id}})
    const create=async(label:string,extra:Record<string,unknown>={})=>(await expect(adminEndpoint,adminHeaders,'POST',draft(label,extra))).material
    const one=await create('one',{stockTotal:1}),two=await create('two'),disabled=await create('disabled',{reminder:{enabled:false}})
    assert.equal(one.reminder.enabled,true);assert.equal(two.reminder.enabled,true);assert.equal(disabled.reminder.enabled,false)
    assert.equal(one.reminder.preview.redemptionDate,date)
    assert.equal(one.reminder.preview.displayStartAt,midnight.toISOString())
    assert.equal(one.reminder.preview.imageUrl?.includes('/material-redemptions/'),true)
    assert.equal(await prisma.materialRedemptionReminder.findUnique({where:{materialId:legacy.id}}),null)
    await expect(adminEndpoint+'/'+legacy.id,adminHeaders,'PUT',draft('legacy edit',{cost:0,stockTotal:2}))
    assert.equal(await prisma.materialRedemptionReminder.findUnique({where:{materialId:legacy.id}}),null)
    assert.equal((await request(adminEndpoint+'/'+one.id+'/reminder',ownerHeaders)).status,403)
    assert.equal((await request(endpoint)).status,401)
    assert.equal((await request(endpoint,{...ownerHeaders,Origin:'https://invalid.example','Sec-Fetch-Site':'cross-site'},'POST',{action:'claim',nonce:randomUUID(),candidates:[]})).status,403)
    const activity=await prisma.activity.create({data:{id:prefix+'-activity',title:'isolated future activity',description:'isolated',type:'OFFLINE',status:'PUBLISHED',
      startsAt:tomorrow,endsAt:new Date(tomorrow.getTime()+86_400_000-1),publishedAt:now,
      registrationStartAt:midnight,registrationEndAt:new Date(tomorrow.getTime()+86_400_000-1),registrationFee:9,signupLimit:10}})
    assert(activityRegistrationSuccessNotificationKey(activity.id,owner.id,'x'.repeat(25),'x'.repeat(32)).length<=191)
    const bound=await create('activity',{redemptionRule:'ACTIVITY_REGISTRATION_REQUIRED',linkedActivityId:activity.id,rules:[],
      reminder:{enabled:true,displayStartAt:date+'T00:00:00+08:00',displayEndAt:nextDate+'T23:59:00+08:00'}})
    // Existing ordinary actual exchange deliberately before the popup click,
    // to prove that it cannot later become attributed.
    const old=(await expect('/api/material-redemptions/'+two.id+'/exchange',ownerHeaders,'POST',{quantity:1,idempotencyKey:randomUUID()})).order
    const state=async()=>({
      users:await prisma.user.findMany({where:{id:{in:[owner.id,other.id]}},select:{id:true,points:true},orderBy:{id:'asc'}}),
      materials:await prisma.materialRedemption.findMany({where:{id:{in:[one.id,two.id,bound.id,disabled.id]}},select:{id:true,stockRemaining:true},orderBy:{id:'asc'}}),
      orders:await prisma.materialRedemptionOrder.count({where:{materialId:{in:[one.id,two.id,bound.id,disabled.id]}}}),
      ledger:await prisma.pointLog.count({where:{userId:{in:[owner.id,other.id]}}}),
    })
    const before=await state()
    const darkRuntime=await import('../lib/material-reminders')
    assert.equal(darkRuntime.materialReminderRuntimeEnabled(),false,'runtime must be dark by default outside the explicitly enabled QA HTTP server')
    assert.deepEqual((await darkRuntime.listMaterialReminderCandidates(owner.id)).candidates,[])
    const candidates=await read()
    assert.equal(candidates.length,3)
    assert(!candidates.some(row=>row.materialId===legacy.id||row.materialId===disabled.id))
    assert(candidates.some(row=>row.materialId===bound.id&&row.activityKey===activity.id&&row.redemptionDate===nextDate&&row.state==='UPCOMING'))
    assert(candidates.every(row=>row.href==='/material-redemptions/'+row.materialId))
    const mobileCandidates=await read(bearer);assert.deepEqual(mobileCandidates.map(x=>x.materialId),candidates.map(x=>x.materialId))
    const keys=candidates.map(({materialId,activityKey,redemptionDate})=>({materialId,activityKey,redemptionDate}))
    const nonces=[randomUUID(),randomUUID()]
    const [a,b]=await Promise.all([post(ownerHeaders,{action:'claim',nonce:nonces[0],candidates:keys}),post(bearer,{action:'claim',nonce:nonces[1],candidates:keys})])
    assert.equal(a.cards.length+b.cards.length,3,'same account/2 devices must not receive duplicate material claims')
    assert(a.cards.length===0||b.cards.length===0,'one atomic same-batch claim wins')
    const winning=a.cards.length?a:b,nonce=a.cards.length?nonces[0]:nonces[1]
    const replay=await post(ownerHeaders,{action:'claim',nonce,candidates:keys});assert.deepEqual(replay.cards.map((x:{exposureId:string})=>x.exposureId).sort(),winning.cards.map((x:{exposureId:string})=>x.exposureId).sort())
    assert.deepEqual(await read(),[])
    const otherBatch=await post(otherHeaders,{action:'claim',nonce:randomUUID(),candidates:keys});assert.equal(otherBatch.cards.length,3)
    const exposures=new Map<string,string>(winning.cards.map((x:{materialId:string;exposureId:string})=>[x.materialId,x.exposureId]))
    const e1=exposures.get(one.id)!,e2=exposures.get(two.id)!,e3=exposures.get(bound.id)!
    assert.equal((await request(endpoint,otherHeaders,'POST',{action:'shown',nonce,exposureId:e1})).status,404)
    const foreign=await expect(endpoint+'?exposure='+e1,otherHeaders);assert.deepEqual(foreign.items,[])
    const noInflation=await expect(adminEndpoint+'/'+one.id+'/reminder',adminHeaders);assert.equal(noInflation.stats.shownCount,0)
    for(let i=0;i<2;i++)await post(ownerHeaders,{action:'shown',nonce,exposureId:e1})
    for(let i=0;i<2;i++)await post(bearer,{action:'click',nonce,exposureId:e1})
    await post(ownerHeaders,{action:'click',nonce,exposureId:e2})
    await post(ownerHeaders,{action:'click',nonce,exposureId:e3})
    assert.deepEqual(await state(),before,'show/click/read/claim are never exchange operations')
    assert.equal((await request(endpoint,ownerHeaders,'POST',{action:'attribute',exposureId:e2,orderId:old.id})).status,404)
    const attempt=randomUUID()
    const exchanged=(await expect('/api/material-redemptions/'+one.id+'/exchange',ownerHeaders,'POST',{quantity:1,idempotencyKey:attempt})).order
    const replayOrder=(await expect('/api/material-redemptions/'+one.id+'/exchange',ownerHeaders,'POST',{quantity:1,idempotencyKey:attempt})).order
    assert.equal(replayOrder.id,exchanged.id)
    assert.equal((await prisma.user.findUniqueOrThrow({where:{id:owner.id}})).points, before.users.find(x=>x.id===owner.id)!.points-7)
    assert.equal((await prisma.materialRedemption.findUniqueOrThrow({where:{id:one.id}})).stockRemaining,0)
    for(let i=0;i<2;i++)assert.equal((await post(ownerHeaders,{action:'attribute',exposureId:e1,orderId:exchanged.id})).attributed,true)
    assert.equal((await request(endpoint,otherHeaders,'POST',{action:'attribute',exposureId:e1,orderId:exchanged.id})).status,404)
    assert.equal((await request(endpoint,ownerHeaders,'POST',{action:'attribute',exposureId:e2,orderId:exchanged.id})).status,404)
    const sold=await expect(endpoint+'?exposure='+e1,ownerHeaders);assert.equal(sold.items[0].state,'SOLD_OUT')
    const stats=await expect(adminEndpoint+'/'+one.id+'/reminder',adminHeaders)
    assert.deepEqual(stats.stats,{shownUsers:1,shownCount:1,clickedUsers:1,clickedCount:1,clickThroughRate:100,convertedUsers:1})
    // Real activity registration route creates the genuine linked auto order.
    const registration=await expect('/api/activities/'+activity.id+'/register',ownerHeaders,'POST',{confirm:true,answers:[]})
    assert.equal(registration.isRegistered,true)
    const auto=await prisma.materialRedemptionOrder.findFirstOrThrow({where:{materialId:bound.id,userId:owner.id}})
    assert.equal(auto.source,'ACTIVITY_REGISTRATION_AUTO');assert.equal(auto.linkedActivityId,activity.id)
    assert.equal((await post(ownerHeaders,{action:'attribute',exposureId:e3,orderId:auto.id})).attributed,true)
    const activityStats=await expect(adminEndpoint+'/'+bound.id+'/reminder',adminHeaders)
    assert.equal(activityStats.stats.convertedUsers,1)
    await prisma.activity.update({where:{id:activity.id},data:{status:'CANCELLED'}})
    const cancelled=await expect(endpoint+'?exposure='+e3,ownerHeaders);assert.equal(cancelled.items[0].state,'ENDED')
    // Editing text on the same date does not reset the unique claim.
    await expect(adminEndpoint+'/'+two.id,adminHeaders,'PUT',draft('two renamed',{reminder:{enabled:true,title:'new title'}}))
    assert.deepEqual(await read(),[])
    // Explicit reschedule to a new exchange date with a valid custom preview window.
    await expect(adminEndpoint+'/'+two.id,adminHeaders,'PUT',draft('two rescheduled',{
      exchangeStartAt:tomorrow.toISOString(),exchangeEndAt:end,redeemEndAt:end,reminder:{enabled:true,displayStartAt:date+'T00:00:00+08:00',displayEndAt:nextDate+'T23:59:00+08:00'},
    }))
    const changed=await read();assert.equal(changed.length,1);assert.equal(changed[0].materialId,two.id);assert.equal(changed[0].redemptionDate,nextDate)
    const rescheduled=await post(ownerHeaders,{action:'claim',nonce:randomUUID(),candidates:changed});assert.equal(rescheduled.cards.length,1)
    const preEnd=await state()
    await expect(adminEndpoint+'/'+two.id+'/reminder',adminHeaders,'POST',{action:'END_CURRENT_WINDOW'})
    assert.deepEqual(await read(),[])
    assert.deepEqual(await state(),preEnd,'ending reminder must not change original order, stock or points')
    await post(ownerHeaders,{action:'dismiss',nonce,exposureIds:[e1,e2,e3]})
    assert.equal(await prisma.materialReminderAttribution.count({where:{exposure:{userId:owner.id}}}),2)
    console.log('MATERIAL_REMINDER_REAL_MYSQL_HTTP_PASS',{actualOrders:3,attributed:2,ownerClaimCount:4,productionTouched:false})
  }finally{await prisma.$disconnect()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
