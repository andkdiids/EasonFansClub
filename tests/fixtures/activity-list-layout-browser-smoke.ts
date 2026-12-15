import { chromium } from 'playwright'
import assert from 'node:assert/strict'
async function main(){
  const browser=await chromium.launch({channel:'chrome'})
  try {
    for(const width of [320,360,390,430,1440]){
      const page=await browser.newPage({viewport:{width,height:850}})
      const response=await page.goto('http://127.0.0.1:18115/activities',{waitUntil:'domcontentloaded',timeout:120000})
      assert.equal(response?.status(),200)
      await page.getByRole('button',{name:'进行中',exact:true}).waitFor()
      assert.equal(await page.getByRole('button',{name:'进行中',exact:true}).getAttribute('aria-pressed'),'true')
      const filter=page.getByLabel('筛选活动类型')
      await filter.click()
      await page.getByRole('button',{name:'全部类型',exact:true}).waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
      await page.getByRole('button',{name:'确认',exact:true}).click()
      await page.getByRole('button',{name:'全部类型',exact:true}).waitFor({state:'hidden'})
      if(width===390){
        const search=page.getByRole('searchbox')
        await search.fill('票券实测')
        const link=page.getByRole('link',{name:/票券实测/}).first()
        await link.waitFor()
        await link.click()
        await page.getByRole('link',{name:/返回活动中心/}).click()
        await page.waitForFunction(()=>document.querySelector<HTMLInputElement>('input[type=search]')?.value==='票券实测')
      }
      if(width===390||width===1440)await page.screenshot({path:process.env.TEMP+'/dot-event-detail-evidence/activity-center-'+width+'.png',fullPage:true})
      await page.close()
      console.log('PASS '+width+'px: default selection, filter popup and page width'+(width===390?', search restored after detail':''))
    }
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1})
