import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'
import { christmasDecorationDraft } from '../../lib/site-decoration-christmas'
async function main(){
  assert.equal(process.env.ACTIVITY_HISTORY_FIXTURE,'1')
  const {url,secret}=JSON.parse(readFileSync(process.env.TEMP+'/dot-event-history-fixture-v1.json','utf8').replace(/^\uFEFF/,''))
  const db=new URL(url)
  assert.equal(db.protocol,'mysql:');assert.equal(db.hostname,'127.0.0.1');assert.equal(db.port,'33379');assert.equal(db.pathname,'/detail_fixture')
  process.env.DATABASE_URL=url
  process.env.JWT_SECRET=secret
  const {prisma}=await import('../../lib/prisma')
  const pack={...christmasDecorationDraft(new Date(Date.now()-60000)),status:'PUBLISHED',revision:1}
  async function put(key:string,data:object){
    const value=JSON.stringify(data)
    await prisma.siteSetting.upsert({where:{key},create:{key,value,group:'site-decoration'},update:{value}})
  }
  try{
    await put('site.decoration.pack.merry-christmas',pack)
    await put('site.decoration.runtime',{defaultPackId:'merry-christmas',revision:1})
    const { authCookieName, createSessionToken }=await import('../../lib/auth')
    const name='christmasqa'+Date.now()
    const {id,uid,username,nickname,role}=await prisma.user.create({data:{username:name,usernameNormalized:name,nickname:name,passwordHash:'fixture-never-used',status:'ACTIVE',Profile:{create:{displayName:name}}}})
    const token=await createSessionToken({id,uid,username,nickname,role})
    const browser=await chromium.launch({channel:'chrome'})
    try{
      const base='http://127.0.0.1:18115'
      for(const width of [390,1440]){
        const page=await browser.newPage({viewport:{width,height:900}})
        await page.context().addCookies([{name:authCookieName,value:token,url:base}])
        await page.goto(base+'/activities',{waitUntil:'domcontentloaded',timeout:150000})
        await page.locator('[data-decoration-asset="christmas-v4-pine"]').filter({visible:true}).first().waitFor({timeout:45000})
        await page.getByLabel('筛选活动类型').click()
        await page.getByRole('button',{name:'确认',exact:true}).click()
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
        await page.screenshot({path:process.env.TEMP+'/dot-event-detail-evidence/activities-christmas-'+width+'.png'})
        console.log('PASS Christmas official pack: '+width+'px, filter clickable, no horizontal overflow')
        await page.close()
      }
    }finally{await browser.close()}
  }finally{await prisma.$disconnect()}
}
void main().catch(error=>{console.error(error);process.exitCode=1})
