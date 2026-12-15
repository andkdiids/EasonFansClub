import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
async function main() {
const {url,secret}=JSON.parse(readFileSync(process.env.TEMP+'/dot-event-reg-fixture-v1.json','utf8').replace(/^\uFEFF/,''))
const target=new URL(url)
assert.equal(target.hostname,'127.0.0.1');assert.equal(target.port,'33379');assert.equal(target.pathname,'/detail_fixture')
process.env.DATABASE_URL=url;process.env.DIRECT_URL=url;process.env.AUTH_SECRET=secret;process.env.JWT_SECRET=secret
const {prisma}=await import('../../lib/prisma')
const {authCookieName,createSessionToken}=await import('../../lib/auth')
const {chromium}=await import('playwright')
const base='http://127.0.0.1:18115'
assert.equal(process.env.ACTIVITY_REG_FIXTURE, '1')
try {
const tag='eventfixture'+randomUUID().replaceAll('-','')
const mk=(i:number)=>prisma.user.create({data:{username:tag+i,usernameNormalized:tag+i,nickname:'Fixture '+i,passwordHash:'fixture-never-used',status:'ACTIVE',points:100,Profile:{create:{displayName:'Fixture '+i}},role:i===2?'SUPER_ADMIN':'USER'}})
const [u,other,admin]=await Promise.all([0,1,2].map(mk))
const sessions=await Promise.all([u,other,admin].map(({id,uid,username,nickname,role})=>createSessionToken({id,uid,username,nickname,role})))
const now=Date.now()
const ev=await prisma.activity.create({data:{title:'票券实测 '+tag,description:'隔离活动',type:'OTHER',status:'PUBLISHED',startsAt:new Date(now-60000),endsAt:new Date(now+7200000),registrationStartAt:new Date(now-3600000),registrationEndAt:new Date(now+3600000),registrationFee:7,signupLimit:1,verificationMode:'QR'}})
const make=(suffix:string,i:number,body:object)=>fetch(base+'/api/'+suffix,{method:'POST',redirect:'manual',headers:{cookie:authCookieName+'='+sessions[i],origin:base,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(90000)})
const path='activities/'+ev.id+'/register'
const browser=await chromium.launch({channel:'chrome'})
try {
const page=await browser.newPage({viewport:{width:390,height:844}})
await page.context().addCookies([{name:authCookieName,value:sessions[0],url:base}])
const http=await page.goto(base+'/activities/'+ev.id,{waitUntil:'domcontentloaded',timeout:120000})
assert.equal(http?.status(),200)
await page.getByRole('button',{name:'立即报名',exact:true}).first().click()
const dialog=page.getByRole('dialog',{name:'确认报名'})
await dialog.getByText('确认后将立即扣除 7 挂号费。').waitFor()
const result=page.waitForResponse(r=>r.url().endsWith('/'+path)&&r.request().method()==='POST',{timeout:90000})
await dialog.getByRole('button',{name:'确认报名',exact:true}).click()
const r=await result
assert.equal(r.status(),200,await r.text())
await page.getByRole('button',{name:'查看电子票券'}).click()
const ticket=page.getByRole('dialog',{name:'电子票券'})
await ticket.waitFor()
await ticket.locator('canvas').waitFor()
await page.waitForFunction(()=>{const c=document.querySelector<HTMLCanvasElement>('[data-registration-qr-state] canvas');const ctx=c?.getContext('2d');return Boolean(c && ctx && c.width>=220 && ctx.getImageData(0,0,c.width,c.height).data.some((x,i)=>i%4===3 && x===255))})
await page.screenshot({path:process.env.TEMP+'/dot-event-detail-evidence/activity-ticket-mobile.png'})
console.log('PASS mobile Chrome signup consent, paid registration and rendered ticket')
const registration=await prisma.activityRegistration.findFirstOrThrow({where:{activityId:ev.id,userId:u.id}})
assert.equal(registration.paidRegistrationFee,7)
const retries=await Promise.all([make(path,0,{confirm:true}),make(path,1,{confirm:true})])
assert.equal(retries[0].status,200,await retries[0].text())
assert.equal(retries[1].status,409,await retries[1].text())
assert.equal((await prisma.user.findUniqueOrThrow({where:{id:u.id}})).points,93)
assert.equal((await prisma.user.findUniqueOrThrow({where:{id:other.id}})).points,100)
assert.equal(await prisma.activityRegistration.count({where:{activityId:ev.id,status:'ACTIVE'}}),1)
console.log('PASS repeated submission charged exactly once; capacity denied second user')
const redeem='admin/activities/'+ev.id+'/redemption-confirm'
const req={token:registration.verificationToken,entitlements:[{type:'ACTIVITY_REGISTRATION',id:registration.id}]}
const denied=await make(redeem,1,req)
assert.equal(denied.status,403,await denied.text())
const allowed=await make(redeem,2,req)
assert.equal(allowed.status,200,await allowed.text())
assert.ok((await prisma.activityRegistration.findUniqueOrThrow({where:{id:registration.id}})).verifiedAt)
console.log('PASS QR check-in authorized and ordinary user forbidden')
const cancelEv=await prisma.activity.create({data:{title:'退款实测 '+tag,description:'隔离活动',status:'PUBLISHED',registrationFee:7,startsAt:new Date(now+600000),endsAt:new Date(now+7200000),registrationStartAt:new Date(now-3600000),registrationEndAt:new Date(now+500000)}})
const cancelPath='activities/'+cancelEv.id+'/register'
const registered=await make(cancelPath,1,{confirm:true})
assert.equal(registered.status,200,await registered.text())
const cancelled=await make(cancelPath+'/cancel',1,{})
assert.equal(cancelled.status,200,await cancelled.text())
assert.equal((await prisma.user.findUniqueOrThrow({where:{id:other.id}})).points,100)
const cancelledRetry=await make(cancelPath,1,{confirm:true})
assert.equal(cancelledRetry.status,409,await cancelledRetry.text())
console.log('PASS fee refunded exactly once on cancellation and no repeat registration')
} finally { await browser.close() }
}finally{await prisma.$disconnect()}
}
main().catch(error=>{console.error(error);process.exitCode=1})
