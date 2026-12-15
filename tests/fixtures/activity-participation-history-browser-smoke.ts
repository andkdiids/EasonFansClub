import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
async function main() {
  assert.equal(process.env.ACTIVITY_HISTORY_FIXTURE, '1')
  const { url, secret }=JSON.parse(readFileSync(process.env.TEMP+'/dot-event-history-fixture-v1.json','utf8').replace(/^\uFEFF/,''))
  const target=new URL(url)
  assert.equal(target.protocol,'mysql:'); assert.equal(target.hostname,'127.0.0.1'); assert.equal(target.port,'33379'); assert.equal(target.pathname,'/detail_fixture')
  process.env.DATABASE_URL=url; process.env.DIRECT_URL=url; process.env.JWT_SECRET=secret
  const { prisma }=await import('../../lib/prisma')
  const { authCookieName, createSessionToken }=await import('../../lib/auth')
  const base='http://127.0.0.1:18115'
  try {
    const tag='historyfixture'+randomUUID().replaceAll('-','')
    const mk=(i:number)=>prisma.user.create({data:{username:tag+i,usernameNormalized:tag+i,nickname:'History Fixture '+i,passwordHash:'fixture-never-used',status:'ACTIVE',Profile:{create:{displayName:'History Fixture '+i}}}})
    const [owner,other]=await Promise.all([mk(1),mk(2)])
    const { id, uid, username, nickname, role }=owner
    const token=await createSessionToken({id,uid,username,nickname,role})
    const now=Date.now()
    const fixtures=await Promise.all(['有效票券','已核销票券','已取消票券','他人票券'].map(async (label,i)=>{
      const event=await prisma.activity.create({data:{title:label+tag,description:'隔离票券历史验收',type:'OTHER',status:'PUBLISHED',startsAt:new Date(now-60000),endsAt:new Date(now+7200000),verificationMode:'QR'}})
      const reg=await prisma.activityRegistration.create({data:{activityId:event.id,userId:i===3?other.id:owner.id,verificationToken:randomUUID(),paidRegistrationFee:i===2?7:0,status:i===2?'CANCELLED':'ACTIVE',verifiedAt:i===1?new Date(now):null,cancelledAt:i===2?new Date(now):null}})
      if(i===2) await prisma.pointLog.create({data:{userId:owner.id,activityId:event.id,activityRegistrationId:reg.id,action:'ACTIVITY_REGISTRATION_REFUND',points:7,before:93,after:100,businessKey:'activity-registration-refund:'+reg.id}})
      return event
    }))
    const browser=await chromium.launch({channel:'chrome'})
    try {
      const page=await browser.newPage({viewport:{width:390,height:844}})
      await page.context().addCookies([{name:authCookieName,value:token,url:base}])
      const loadHistory=async()=>{
        await page.goto(base+'/activities',{waitUntil:'domcontentloaded',timeout:150000})
        await page.getByRole('searchbox').waitFor()
        await page.waitForFunction(()=>document.querySelector('input[type=search]:enabled')!==null)
        await page.getByRole('tab',{name:'我的参与'}).click()
        await page.getByRole('heading',{name:'我的报名'}).waitFor()
      }
      const card=(name:string)=>page.getByRole('article').filter({has:page.getByRole('link',{name,exact:true})})
      await loadHistory()
      await card(fixtures[0].title).getByText('未核销',{exact:true}).waitFor()
      await card(fixtures[1].title).getByText('已核销',{exact:true}).waitFor()
      await card(fixtures[2].title).getByText('已取消',{exact:true}).waitFor()
      await card(fixtures[2].title).getByText('已退款 · 7 挂号费',{exact:true}).waitFor()
      const response=await page.request.get(base+'/api/activities/me/registrations?view=history')
      assert.equal(response.status(),200)
      assert.ok((await response.json()).registrations.every((row:{registration:object})=>!('verificationToken' in row.registration)))
      assert.equal(await card(fixtures[3].title).count(),0)
      assert.equal(await card(fixtures[2].title).getByRole('link',{name:'查看电子票券'}).count(),0)
      const ticket=page.getByRole('dialog',{name:'电子票券'})
      await card(fixtures[0].title).getByRole('link',{name:'查看电子票券'}).click()
      await ticket.locator('[data-registration-qr-state="active"] canvas').waitFor({timeout:90000})
      await loadHistory()
      await card(fixtures[1].title).getByRole('link',{name:'查看电子票券'}).click()
      await ticket.locator('[data-registration-qr-state="verified"] canvas').waitFor({timeout:90000})
      await page.goto(base+'/activities/'+fixtures[2].id+'#activity-ticket-'+fixtures[2].id,{waitUntil:'domcontentloaded'})
      await page.getByText(/报名已取消/).first().waitFor()
      assert.equal(await page.getByRole('button',{name:'查看电子票券'}).count(),0)
      assert.equal(await ticket.count(),0)
      console.log('PASS isolated Chrome: My Participation reopens active and redeemed tickets, masks cancelled and other users’ tickets')
    } finally { await browser.close() }
  } finally { await prisma.$disconnect() }
}
void main().catch(error=>{console.error(error);process.exitCode=1})
