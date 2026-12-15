import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { chromium } from 'playwright'

async function main(){
  const url=new URL(process.env.ACTIVITY_BENEFITS_TEST_DATABASE_URL??'mysql://invalid')
  if(url.protocol!=='mysql:'||url.hostname!=='127.0.0.1'||url.pathname!=='/detail_fixture'||!url.port)throw new Error('Disposable loopback detail_fixture only')
  const db=new PrismaClient({datasourceUrl:url.toString()})
  const mark='browserfixture'+Date.now()
  const now=new Date()
  const start=new Date(now.getTime()+3_600_000),end=new Date(now.getTime()+7_200_000)
  try{
    const [event,badge]=await Promise.all([
      db.activity.create({data:{title:'活动详情浏览器验收',description:'这是隔离库中的活动正文',status:'PUBLISHED',type:'OTHER',startsAt:start,endsAt:end,verificationMode:'QR',locationName:'测试现场',coverUrl:'/images/og-default.png'}}),
      db.badge.create({data:{name:'浏览器验收勋章 '+mark,code:mark,slug:mark,iconUrl:'/images/og-default.png'}}),
    ])
    await Promise.all([
      db.activityReward.create({data:{activityId:event.id,badgeId:badge.id,type:'BADGE',badgeGrantAt:end}}),
      db.lottery.create({data:{activityId:event.id,title:'参与奖',status:'SCHEDULED',drawAt:end,LotteryPrize:{create:{name:'挂号费奖励',tierName:'一等奖',type:'POINTS',prizeType:'VIRTUAL',virtualPrizeType:'REGISTRATION_FEE',registrationFeeAmount:77,quantity:270,remaining:270}}}}),
    ])
    const browser=await chromium.launch({channel:process.env.ACTIVITY_FIXTURE_BROWSER_CHANNEL || 'chrome',headless:true})
    try{
      const link='http://127.0.0.1:18115/activities/'+event.id
      for(const name of ['mobile','desktop']){
        const page=await browser.newPage({viewport:name==='mobile'?{width:390,height:844}:{width:1440,height:960}})
        page.on('pageerror',error=>console.log('browser error:',error.message))
        const response=await page.goto(link,{waitUntil:'domcontentloaded',timeout:150_000})
        assert.equal(response?.status(),200)
        await page.getByRole('heading',{name:event.title,exact:true}).waitFor()
        await page.getByText(badge.name,{exact:true}).waitFor()
        await page.getByRole('heading',{name:'参与奖',exact:true}).waitFor()
        await page.getByText('一等奖',{exact:true}).waitFor()
        await page.getByText('77 挂号费',{exact:true}).waitFor()
        await page.getByText('共270份',{exact:true}).waitFor()
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
        const open=page.getByRole('button',{name:'放大查看'+badge.name})
        await page.locator('[data-activity-benefits-ready="true"]').waitFor()
        await open.click()
        const dialog=page.getByRole('dialog',{name:badge.name})
        await dialog.waitFor()
        await dialog.getByRole('button',{name:'关闭福利预览'}).click()
        await dialog.waitFor({state:'hidden'})
        const output=process.env.ACTIVITY_FIXTURE_SCREENSHOTS
        if(output) await page.screenshot({path:output+'/activity-detail-'+name+'.png',fullPage:true})
        await page.close()
      }
    }finally{await browser.close()}
    console.log('PASS real localhost desktop/mobile: configured badge dialog, lottery title/tier/amount/quantity and no horizontal overflow')
  }finally{await db.$disconnect()}
}
void main().catch(error=>{console.error(error);process.exitCode=1})
