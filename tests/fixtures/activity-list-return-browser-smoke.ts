import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

async function main() {
  assert.equal(process.env.ACTIVITY_HISTORY_FIXTURE,'1')
  const {url}=JSON.parse(readFileSync(process.env.TEMP+'/dot-event-history-fixture-v1.json','utf8').replace(/^\uFEFF/,''))
  const db=new URL(url)
  assert.equal(db.protocol,'mysql:')
  assert.equal(db.hostname,'127.0.0.1')
  assert.equal(db.port,'33379')
  assert.equal(db.pathname,'/detail_fixture')
  process.env.DATABASE_URL=url
  const {prisma}=await import('../../lib/prisma')
  const tag='qa'+randomUUID().slice(0,8)
  const now=Date.now()
  try {
    await prisma.activity.createMany({data:Array.from({length:40},(_,i)=>({title:tag+' 活动 '+i,description:'分页返回隔离验收',type:'OTHER',status:'PUBLISHED',startsAt:new Date(now+3600000+i*60000),endsAt:new Date(now+7200000+i*60000)}))})
    const browser=await chromium.launch({channel:'chrome'})
    try {
      const base='http://127.0.0.1:18115'
      for(const back of ['browser','link'] as const){
        const page=await browser.newPage({viewport:{width:390,height:844}})
        await page.addInitScript(()=>localStorage.setItem('ecfc-theme','midnight'))
        await page.goto(base+'/activities',{waitUntil:'domcontentloaded',timeout:150000})
        await page.waitForFunction(()=>document.documentElement.dataset.theme==='midnight')
        await page.getByRole('button',{name:'即将开始',exact:true}).click()
        const search=page.getByRole('searchbox')
        await search.fill(tag)
        await page.getByText('共 40 个活动',{exact:true}).waitFor({timeout:90000})
        await page.getByRole('button',{name:'下一页'}).click()
        await page.getByText('2 / 2',{exact:true}).waitFor()
        const link=page.getByRole('link',{name:new RegExp(tag+' 活动 34')})
        await link.scrollIntoViewIfNeeded()
        const href=await link.getAttribute('href')
        const before=await page.evaluate(()=>scrollY)
        assert.ok(href && before>100)
        await link.click()
        await page.waitForURL('**'+href)
        if(back==='browser')await page.goBack()
        else await page.getByRole('link',{name:/返回活动中心/}).click()
        await page.getByText('2 / 2',{exact:true}).waitFor()
        assert.equal(await search.inputValue(),tag)
        assert.equal(await page.getByRole('button',{name:'即将开始',exact:true}).getAttribute('aria-pressed'),'true')
        await page.waitForFunction(y=>Math.abs(scrollY-y)<20,before)
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
        await page.screenshot({path:process.env.TEMP+'/dot-event-detail-evidence/activities-dark-return-'+back+'.png'})
        console.log('PASS 390px midnight: '+back+' return keeps page 2, filters and scroll')
        await page.close()
      }
    }finally{await browser.close()}
  }finally{await prisma.$disconnect()}
}
void main().catch(error=>{console.error(error);process.exitCode=1})
