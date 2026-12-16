import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

test('P0 packet admin confirmation and distribution preview', { skip: process.env.PACKET_MANAGEMENT_BROWSER_QA !== '1', timeout: 90_000 }, async () => {
  const bundle = await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import PacketAdmin from './app/admin/redemption-codes/PacketAdmin'
    createRoot(document.querySelector('#root')).render(<PacketAdmin frames={[]} badges={[]} />)
  `)
  const css = await productionCss()
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({viewport:{width:390,height:800}})
      await serveShell(context,css+bundle.css)
      let ended = false
      let writes = 0
      let sentPreview = false
      const base = {blessing:null,description:null,theme:'VERMILION',failedCount:0,totalSlots:5,claimedSlots:2,remainingBudget:35,totalBudget:45,remainingSlots:3,grantedBudget:10}
      await context.route('**/api/admin/redemption-codes/packets*',async route=>{
        if(route.request().method()==='PATCH'){
          writes++
          assert.deepEqual(route.request().postDataJSON(),{id:'live',action:'END',confirmed:true})
          ended = true
          await route.fulfill({json:{packet:{id:'live',status:'ENDED_EARLY'}}}); return
        }
        if(route.request().url().endsWith('?preview=1')){
          const data = route.request().postDataJSON()
          assert.ok(!('password' in data))
          if(data.allocationMode==='UNIFORM' && data.budget!==320){
            await route.fulfill({status:400,json:{message:'区间均匀要求平均值为中点'}});return
          }
          sentPreview = data.allocationMode==='UNIFORM'
          await route.fulfill({json:{total:data.budget,slots:data.totalSlots,min:1,max:63,mean:data.budget/data.totalSlots,mode:data.allocationMode,sampleSlots:10,buckets:[{lower:1,upper:31,count:5},{lower:32,upper:63,count:5}]}})
          return
        }
        await route.fulfill({json:{packets:[{...base,id:'live',name:'可提前结束',status:ended?'ENDED_EARLY':'ACTIVE',canEnd:!ended},{...base,id:'old',name:'已抢光示例',status:'SOLD_OUT',canEnd:false}]}})
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:'window.__name = fn => fn'})
      await page.addScriptTag({content:bundle.js})
      await page.getByRole('button',{name:'提前结束',exact:true}).waitFor()
      assert.equal(await page.getByRole('button',{name:'提前结束',exact:true}).count(),1)
      await page.getByRole('button',{name:'提前结束',exact:true}).click()
      let dialog=page.getByRole('dialog',{name:'提前结束红包'})
      await dialog.getByText('确定提前结束该红包？结束后用户将无法继续领取，已领取的奖励不受影响。').waitFor()
      const quantities=dialog.locator('dd')
      assert.deepEqual(await quantities.allTextContents(),['2','3','10','35'])
      await dialog.getByRole('button',{name:'取消',exact:true}).click()
      await dialog.waitFor({state:'hidden'})
      assert.equal(writes,0)
      await page.getByRole('button',{name:'提前结束',exact:true}).click()
      dialog=page.getByRole('dialog',{name:'提前结束红包'})
      await dialog.getByRole('button',{name:'确认提前结束',exact:true}).click()
      await page.getByText('已提前结束',{exact:true}).waitFor()
      assert.equal(writes,1)
      assert.equal(await page.getByRole('link',{name:'导出'}).count(),2)
      await page.getByRole('button',{name:/新建红包/}).click()
      await page.locator('select[name=rewardType]').selectOption('RANDOM_POINTS')
      assert.equal(await page.locator('select[name=allocationMode]').inputValue(),'UNIFORM')
      await page.locator('select[name=allocationMode]').getByText('拼手气（区间等概率）',{exact:true}).waitFor({state:'attached'})
      await page.locator('input[name=total]').fill('10')
      await page.locator('input[name=budget]').fill('321')
      await page.locator('input[name=min]').fill('1')
      await page.locator('input[name=max]').fill('63')
      await page.getByText('区间均匀要求平均值为中点').waitFor()
      await page.locator('input[name=budget]').fill('320')
      await page.getByText('平均每份 32 挂号费').waitFor()
      assert.equal(sentPreview,true)
      const overflow=await page.evaluate(()=>({viewport:innerWidth, width:document.documentElement.scrollWidth, elements:[...document.querySelectorAll('section,form,fieldset,input,select,div')].filter(el=>el.getBoundingClientRect().right>innerWidth+1).slice(0,8).map(el=>[el.tagName,el.className,el.getBoundingClientRect().right])}))
      assert.equal(overflow.width>overflow.viewport,false,JSON.stringify(overflow))
      console.info(engine.name()+' packet admin P0 checks passed')
      await context.close()
    } finally {await browser.close()}
  }
})
