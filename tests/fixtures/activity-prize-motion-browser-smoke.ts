import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
async function main() {
  assert.equal(process.env.ACTIVITY_MOTION_FIXTURE,'1')
  const db=new URL(readFileSync(process.env.TEMP+'/dot-event-motion-fixture-v1.url','utf8'))
  assert.equal(db.protocol,'mysql:');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'33381');assert.equal(db.pathname,'/detail_fixture')
  process.env.DATABASE_URL=db.toString()
  const {prisma}=await import('../../lib/prisma')
  try{
    const now=Date.now()
    const event=await prisma.activity.create({data:{title:'抽奖动效隔离验收',description:'仅本地测试',status:'PUBLISHED',type:'OTHER',startsAt:new Date(now-60000),endsAt:new Date(now+3600000)}})
    await prisma.lottery.create({data:{activityId:event.id,title:'参与奖',status:'SCHEDULED',drawAt:new Date(now+1800000),LotteryPrize:{create:[
      {name:'挂号费奖励',tierName:'一等奖',sortOrder:0,type:'POINTS',prizeType:'VIRTUAL',virtualPrizeType:'REGISTRATION_FEE',registrationFeeAmount:77,quantity:270,remaining:270},
      {name:'海报',tierName:'二等奖',sortOrder:1,type:'PHYSICAL',prizeType:'PHYSICAL',imageUrl:'/images/og-default.png',quantity:2,remaining:2},
    ]}}})
    const browser=await chromium.launch({channel:'chrome'})
    try{
      for(const reducedMotion of ['no-preference','reduce'] as const){
        if(process.env.ACTIVITY_MOTION_REDUCED_ONLY==='1'&&reducedMotion!=='reduce')continue
        const page=await browser.newPage({viewport:{width:390,height:844},reducedMotion})
        const response=await page.goto('http://127.0.0.1:18116/activities/'+event.id,{waitUntil:'domcontentloaded',timeout:150000})
        assert.equal(response?.status(),200)
        await page.getByRole('heading',{name:'参与奖',exact:true}).waitFor()
        const toggle=page.getByRole('button',{name:/查看其余 1 个奖项/})
        const id=await toggle.getAttribute('aria-controls')
        const group=page.locator('[id="'+id+'"]')
        assert.equal(await group.getAttribute('inert'),'')
        const opened=page.getByRole('button',{name:/收起奖品/})
        await toggle.click()
        await opened.waitFor()
        assert.equal(await opened.getAttribute('aria-expanded'),'true')
        await page.waitForFunction(id=>{const el=document.getElementById(id!);return el&&el.getBoundingClientRect().height>24},id)
        const duration=await group.evaluate(el=>getComputedStyle(el).transitionDuration)
        assert.ok(reducedMotion==='reduce'?Number.parseFloat(duration)<0.001:duration==='0.24s',duration)
        await group.getByRole('button',{name:/查看大图.*海报/}).click()
        const dialog=page.getByRole('dialog')
        await dialog.waitFor()
        await page.keyboard.press('Escape')
        await dialog.waitFor({state:'hidden'})
        await opened.click()
        assert.equal(await toggle.getAttribute('aria-expanded'),'false')
        assert.notEqual(await group.getAttribute('inert'),null)
        console.log('PASS award disclosure, full image preview and reduced motion: '+reducedMotion)
        await page.close()
      }
    }finally{await browser.close()}
  }finally{await prisma.$disconnect()}
}
void main().catch(error=>{console.error(error);process.exitCode=1})
