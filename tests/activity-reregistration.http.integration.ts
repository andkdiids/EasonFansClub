import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
const config=JSON.parse(readFileSync(process.env.ACTIVITY_REREG_QA_CONFIG||'','utf8'))
assert.equal(config.databaseUrl,'mysql://root@127.0.0.1:33447/ecfc_activity_rereg_qa')
assert.equal(config.baseUrl,'http://127.0.0.1:32147')
process.env.DATABASE_URL=config.databaseUrl
process.env.JWT_SECRET=config.jwtSecret
process.env.MOBILE_ACCESS_TOKEN_SECRET=config.mobileSecret
async function main(){
 const {prisma}=await import('../lib/prisma')
 const { createMobileAccessToken }=await import('../lib/mobile-auth')
 const {getActivityRedemptionLookupByToken,confirmActivityRedemption}=await import('../lib/activity-redemption')
 const {randomBytes}=await import('node:crypto')
 try {
  const existing=await prisma.activity.findMany({select:{id:true,allowReregistration:true}})
  assert.ok(existing.length===0 || (existing.length===1 && existing[0].id==='rereg-legacy-activity' && !existing[0].allowReregistration),'requires isolated fixture DB')
  if(existing.length){const legacy=await prisma.activityRegistration.findUniqueOrThrow({where:{id:'rereg-legacy-reg'}});assert.equal(legacy.registrationAttempt,1);assert.equal(legacy.status,'CANCELLED');assert.equal(legacy.paidRegistrationFee,7);assert.equal(legacy.verificationToken,'legacy-verification-token')}
  const seed=async(role:'USER'|'SUPER_ADMIN'='USER')=>{
   const id='rereg-'+randomUUID()
   const u=await prisma.user.create({data:{id,username:id,usernameNormalized:id,nickname:id,passwordHash:'fixture',role,status:'ACTIVE',points:200,Profile:{create:{displayName:id}}}})
   const session=await prisma.mobileAuthSession.create({data:{userId:u.id,refreshTokenHash:randomBytes(32).toString('hex'),expiresAt:new Date(Date.now()+900000)}})
   return {id:u.id,token:await createMobileAccessToken(u.id,session.id)}
  }
  const [owner,other,admin]=await Promise.all([seed(),seed(),seed('SUPER_ADMIN')])
  const now=new Date(),future=new Date(now.getTime()+3600000)
  const activity=await prisma.activity.create({data:{title:'re-registration free fixture',description:'fixture',status:'PUBLISHED',registrationFee:0,allowReregistration:false,signupLimit:1,startsAt:now,endsAt:future,registrationEndAt:future}})
  const paid=await prisma.activity.create({data:{title:'re-registration paid fixture',description:'fixture',status:'PUBLISHED',registrationFee:7,allowReregistration:true,signupLimit:1,startsAt:now,endsAt:future,registrationEndAt:future,verificationMode:'QR'}})
  const mat=await prisma.materialRedemption.create({data:{title:'fixture material',description:'fixture',stockTotal:1,stockRemaining:1,createdByAdminId:admin.id,exchangeStartAt:now,exchangeEndAt:future,redeemEndAt:future,status:'PUBLISHED',redemptionRule:'ACTIVITY_REGISTRATION_REQUIRED',linkedActivityId:paid.id}})
  const req=async(u:typeof owner,id:string,body:object,action='register')=>{
   const r=await fetch(config.baseUrl+'/api/activities/'+id+'/'+action,{method:'POST',headers:{authorization:'Bearer '+u.token,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)})
   return {status:r.status,body:await r.json()}
  }
  const first=await req(owner,activity.id,{confirm:true});assert.equal(first.status,200,JSON.stringify(first.body))
  const firstId=first.body.registration.id
  assert.equal((await req(owner,activity.id,{registrationId:firstId},'register/cancel')).status,200)
  assert.equal((await req(owner,activity.id,{confirm:true,previousRegistrationId:firstId})).status,409,'default-off')
  await prisma.activity.update({where:{id:activity.id},data:{allowReregistration:true}})
  assert.equal((await req(owner,activity.id,{confirm:true})).status,409,'delayed old POST cannot re-register')
  const free=await req(owner,activity.id,{confirm:true,previousRegistrationId:firstId});assert.equal(free.status,200,JSON.stringify(free.body))
  assert.notEqual(free.body.registration.id,firstId)
  assert.equal(await prisma.activityRegistration.count({where:{activityId:activity.id,status:'ACTIVE'}}),1)
  assert.equal((await req(owner,activity.id,{registrationId:firstId},'register/cancel')).status,200)
  assert.equal((await prisma.activityRegistration.findUniqueOrThrow({where:{id:free.body.registration.id}})).status,'ACTIVE')
  assert.equal((await req(owner,activity.id,{},'register/cancel')).status,409,'ambiguous late legacy cancel')
  assert.equal((await req(other,activity.id,{registrationId:free.body.registration.id},'register/cancel')).status,404)
  const p1=await req(owner,paid.id,{confirm:true});assert.equal(p1.status,200,JSON.stringify(p1.body))
  const id1=p1.body.registration.id
  const row1=await prisma.activityRegistration.findUniqueOrThrow({where:{id:id1}})
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:owner.id}})).points,193)
  assert.equal((await prisma.materialRedemption.findUniqueOrThrow({where:{id:mat.id}})).stockRemaining,0)
  assert.equal((await req(owner,paid.id,{registrationId:id1},'register/cancel')).status,200)
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:owner.id}})).points,200)
  assert.equal((await prisma.materialRedemption.findUniqueOrThrow({where:{id:mat.id}})).stockRemaining,1)
  const responses=await Promise.all(Array.from({length:4},()=>req(owner,paid.id,{confirm:true,previousRegistrationId:id1})))
  assert.ok(responses.every(r=>r.status===200),JSON.stringify(responses))
  const id2=responses[0].body.registration.id
  assert.ok(responses.every(r=>r.body.registration.id===id2))
  assert.notEqual(id1,id2)
  const row2=await prisma.activityRegistration.findUniqueOrThrow({where:{id:id2}})
  assert.equal(row2.registrationAttempt,2);assert.notEqual(row1.verificationToken,row2.verificationToken)
  await assert.rejects(getActivityRedemptionLookupByToken(row1.verificationToken!), (e:unknown)=>(e as {code?:string}).code==='REGISTRATION_CANCELLED')
  await assert.rejects(confirmActivityRedemption(paid.id,row1.verificationToken!,[{type:'ACTIVITY_REGISTRATION',id:id1}],admin.id), (e:unknown)=>(e as {code?:string}).code==='REGISTRATION_CANCELLED')
  assert.equal((await getActivityRedemptionLookupByToken(row2.verificationToken!)).registration.id,id2)
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:owner.id}})).points,193)
  assert.equal((await prisma.materialRedemption.findUniqueOrThrow({where:{id:mat.id}})).stockRemaining,0)
  assert.notEqual(row1.linkedMaterialRedemptionId,row2.linkedMaterialRedemptionId)
  assert.equal((await prisma.materialRedemptionOrder.findUniqueOrThrow({where:{id:row1.linkedMaterialRedemptionId!}})).status,'CANCELLED')
  assert.equal((await prisma.materialRedemptionOrder.findUniqueOrThrow({where:{id:row2.linkedMaterialRedemptionId!}})).status,'SUCCESS')
  assert.equal(await prisma.activityRegistration.count({where:{activityId:paid.id,status:'ACTIVE'}}),1)
  assert.equal((await req(other,paid.id,{confirm:true})).status,409)
  assert.equal((await req(owner,paid.id,{registrationId:id1},'register/cancel')).status,200)
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:owner.id}})).points,193)
  assert.equal((await req(owner,paid.id,{registrationId:id2},'register/cancel')).status,200)
  assert.equal((await prisma.user.findUniqueOrThrow({where:{id:owner.id}})).points,200)
  assert.equal((await prisma.materialRedemption.findUniqueOrThrow({where:{id:mat.id}})).stockRemaining,1)
  const stale=await req(owner,paid.id,{confirm:true,previousRegistrationId:id1});assert.equal(stale.status,409)
  const ledger=await prisma.pointLog.findMany({where:{activityId:paid.id,userId:owner.id,action:{in:['ACTIVITY_REGISTRATION_FEE','ACTIVITY_REGISTRATION_REFUND']}}})
  assert.equal(ledger.length,4);assert.equal(ledger.reduce((n,r)=>n+r.points,0),0)
  assert.equal(await prisma.activityRegistration.count({where:{activityId:paid.id,status:'CANCELLED'}}),2)
  await prisma.activity.update({where:{id:paid.id},data:{registrationEndAt:new Date(now.getTime()-1000)}})
  assert.equal((await req(owner,paid.id,{confirm:true,previousRegistrationId:id2})).status,409,'closed window')
  await prisma.activity.update({where:{id:paid.id},data:{registrationEndAt:future}})
  await prisma.lottery.create({data:{activityId:paid.id,status:'DRAWN',title:'drawn fixture'}})
  assert.equal((await req(owner,paid.id,{confirm:true,previousRegistrationId:id2})).status,409)
  const verifiedActivity=await prisma.activity.create({data:{title:'verified fixture',description:'fixture',status:'PUBLISHED',allowReregistration:true,verificationMode:'QR',startsAt:now,endsAt:future,registrationEndAt:future}})
  const checked=await req(other,verifiedActivity.id,{confirm:true});assert.equal(checked.status,200)
  const checkedId=checked.body.registration.id
  await prisma.activityRegistration.update({where:{id:checkedId},data:{verifiedAt:now}})
  assert.equal((await req(other,verifiedActivity.id,{registrationId:checkedId},'register/cancel')).status,409,'verified cannot cancel')
  assert.equal(await prisma.activityRegistration.count({where:{activityId:verifiedActivity.id,status:'ACTIVE'}}),1)
  // The actual browser uses cookie auth and the same server registration API.
  const {authCookieName,createSessionToken}=await import('../lib/auth')
  const {chromium}=await import('playwright')
  const cookieFor=async(id:string)=>{const u=await prisma.user.findUniqueOrThrow({where:{id},select:{id:true,uid:true,username:true,nickname:true,role:true}});return await createSessionToken(u)}
  const webUser=await seed();const webToken=await cookieFor(webUser.id);const adminToken=await cookieFor(admin.id)
  const uiActivity=await prisma.activity.create({data:{title:'browser re-registration fixture',description:'browser fixture',status:'PUBLISHED',allowReregistration:false,startsAt:now,endsAt:future,registrationEndAt:future,signupLimit:1}})
  const uiInitial=await req(webUser,uiActivity.id,{confirm:true});assert.equal(uiInitial.status,200)
  const cancelledUiId=uiInitial.body.registration.id
  assert.equal((await req(webUser,uiActivity.id,{registrationId:cancelledUiId},'register/cancel')).status,200)
  const browser=await chromium.launch()
  try {
    const page=await browser.newPage({viewport:{width:390,height:844}})
    await page.context().addCookies([{name:authCookieName,value:webToken,url:config.baseUrl}])
    const uiUrl=config.baseUrl+'/activities/'+uiActivity.id
    assert.equal((await page.goto(uiUrl,{waitUntil:'domcontentloaded',timeout:120000}))?.status(),200)
    assert.equal(await page.getByRole('button',{name:'重新报名',exact:true}).count(),0)
    const patch=await fetch(config.baseUrl+'/api/admin/activities/'+uiActivity.id,{method:'PATCH',headers:{cookie:authCookieName+'='+adminToken,origin:config.baseUrl,'content-type':'application/json'},body:JSON.stringify({allowReregistration:true}),signal:AbortSignal.timeout(60000)})
    assert.equal(patch.status,200,await patch.text())
    assert.equal((await prisma.activity.findUniqueOrThrow({where:{id:uiActivity.id}})).allowReregistration,true)
    assert.equal((await page.reload({waitUntil:'domcontentloaded',timeout:90000}))?.status(),200)
    const rereg=page.getByRole('button',{name:'重新报名',exact:true}).first()
    await rereg.click({timeout:60000})
    const dialog=page.getByRole('dialog',{name:'确认报名'})
    await dialog.waitFor({timeout:30000})
    assert.equal(await prisma.activityRegistration.count({where:{activityId:uiActivity.id,status:'ACTIVE'}}),0,'opening dialog cannot register')
    const responseWait=page.waitForResponse(r=>r.url().endsWith('/api/activities/'+uiActivity.id+'/register')&&r.request().method()==='POST',{timeout:60000})
    await dialog.getByRole('button',{name:'确认报名',exact:true}).click()
    const response=await responseWait;assert.equal(response.status(),200,await response.text())
    assert.equal(response.request().postDataJSON().previousRegistrationId,cancelledUiId)
    const receipt=await response.json();assert.notEqual(receipt.registration.id,cancelledUiId)
    assert.equal((await prisma.activityRegistration.findUniqueOrThrow({where:{id:cancelledUiId}})).status,'CANCELLED')
    assert.equal(await prisma.activityRegistration.count({where:{activityId:uiActivity.id,status:'ACTIVE'}}),1)
    assert.equal((await prisma.user.findUniqueOrThrow({where:{id:webUser.id}})).points,200)
    console.log('REAL_ACTIVITY_REREG_BROWSER_ADMIN_OPTION_AND_CONFIRMATION=PASS')
  }finally{await browser.close()}
  console.log('REAL_ACTIVITY_REREG_FREE_PAID_MATERIAL_CONCURRENCY=PASS')
 }finally{await prisma.$disconnect()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
