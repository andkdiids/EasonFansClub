import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium,webkit} from 'playwright'
import {buildFixtureBundle,productionCss,serveShell} from './fixtures/post-detail-harness'
const summary={"asOf":"2026-12-26T18:12:00.000Z","total":{"count":28,"income":200,"expense":17,"net":183},"sources":[{"category":"checkin","count":25,"income":179,"expense":7,"net":172},{"category":"prescription","count":1,"income":7,"expense":0,"net":7},{"category":"shun","count":2,"income":14,"expense":10,"net":4},{"category":"dailyActivity","count":0,"income":0,"expense":0,"net":0}]}
const fixture="import {createRoot} from 'react-dom/client'\nimport {RegistrationFeeHistoryClient} from './app/registration-fee/RegistrationFeeHistoryClient'\nimport {GrowthPanel} from './components/GrowthPanel'\nimport {buildGrowthDockCache} from './lib/activity-dock-warm'\nconst summary={\"asOf\":\"2026-12-26T18:12:00.000Z\",\"total\":{\"count\":28,\"income\":200,\"expense\":17,\"net\":183},\"sources\":[{\"category\":\"checkin\",\"count\":25,\"income\":179,\"expense\":7,\"net\":172},{\"category\":\"prescription\",\"count\":1,\"income\":7,\"expense\":0,\"net\":7},{\"category\":\"shun\",\"count\":2,\"income\":14,\"expense\":10,\"net\":4},{\"category\":\"dailyActivity\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0}]}\nconst row=(id)=>({id,amount:7,sourceType:'DAILY_CHECK_IN',sourceLabel:'合成挂号 '+id,description:null,relatedId:null,createdAt:'2026-12-26T18:01:00.000Z',displayTime:'02:01'})\nconst initialData={currentBalance:501,records:Array.from({length:20},(_,i)=>row('initial-'+i)),page:1,pageSize:20,total:28,totalPages:2,summary,snapshotAt:summary.asOf,filter:{range:'all',category:'all',dateKey:null}}\nconst cache=buildGrowthDockCache()\ncache.overview={points:501,todayEarned:7,today:{complete:false,items:[],dateKey:'2026-12-27',total:0,completed:0,coreTotal:0,coreCompleted:0,bonusTotal:0,bonusCompleted:0,listTotal:0,listCompleted:0},passive:{items:[]},week:{completedDays:0,totalDays:7,milestones:[]},newLife:{items:[],completedCount:0,total:0},rewardRules:[]}\ncache.freshUntil=Date.now()+600000\ncreateRoot(document.getElementById('root')).render(globalThis.__feeHistoryFixtureMode==='dialog'?<GrowthPanel view=\"today\" cache={cache}/>:<RegistrationFeeHistoryClient initialData={initialData}/>)"

test('both actual history entries share all-time source totals and combine date/category; paging keeps snapshot', {
  skip:process.env.REGISTRATION_FEE_BROWSER_QA!=='1',timeout:180_000,
},async()=>{
  const {js}=await buildFixtureBundle(fixture),css=await productionCss()
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const [width,theme] of [[320,'dark'],[390,'light'],[1280,'dark'],[1280,'light']] as const){
        const ctx=await browser.newContext({viewport:{width,height:760},colorScheme:theme})
        try{
          await serveShell(ctx,css)
          const requests:URLSearchParams[]=[]
          await ctx.route('**/api/**',async route=>{
            const url=new URL(route.request().url()), params=url.searchParams
            if(url.pathname!=='/api/points/history')return route.fulfill({json:{ok:true}})
            assert.equal(route.request().method(),'GET')
            requests.push(params)
            const cat=params.get('category')??'all',range=params.get('range')??'all',page=Number(params.get('page')??1)
            const row=(id:string)=>({id,amount:7,sourceType:'DAILY_CHECK_IN',sourceLabel:'合成挂号 '+id,description:null,relatedId:null,createdAt:'2026-12-26T18:01:00.000Z'})
            const total=cat==='checkin'?25:cat==='shun'?2:28
            return route.fulfill({json:{ok:true,data:{currentBalance:501,records:Array.from({length:Math.min(20,total-(page-1)*20)},(_,i)=>row(range+'-'+cat+'-'+page+'-'+i)),
              total,page,pageSize:20,totalPages:Math.ceil(total/20),summary:params.get('summary')==='0'?null:summary,
              snapshotAt:summary.asOf,filter:{range,category:cat,dateKey:params.get('date')}}}})
          })
          const page=await ctx.newPage()
          page.setDefaultTimeout(8000)
          const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message))
          async function load(mode:string){
            await page.goto('http://post-qa.test/')
            await page.evaluate(({dark,dialog})=>{
              Reflect.set(globalThis,'__feeHistoryFixtureMode',dialog?'dialog':'page')
              document.documentElement.classList.toggle('dark',dark);document.documentElement.dataset.theme=dark?'dark':'light'
            },{dark:theme==='dark',dialog:mode==='?dialog'})
            await page.addScriptTag({content:js})
          }
          await load('')
          await page.getByRole('heading',{name:'挂号费记录'}).waitFor()
          const panel=page.getByRole('region',{name:'挂号费来源统计'})
          await panel.waitFor()
          assert.match(await panel.locator('.fee-source-summary-totals').innerText(),/\+200/)
          const dateFilters=page.getByRole('group',{name:'记录日期筛选'}).or(page.locator('.fee-history-page-dates'))
          const select=page.getByRole('combobox',{name:'挂号费来源类型'})
          assert.equal(await select.inputValue(),'all')
          await select.selectOption('shun')
          await page.getByText('合成挂号 all-shun-1-0',{exact:true}).waitFor()
          assert.match(await panel.locator('.fee-source-summary-totals').innerText(),/\+14[\s\S]*-10[\s\S]*\+4/)
          assert.equal(requests.at(-1)?.get('summary'),'0')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          await select.selectOption('checkin')
          await page.getByText('合成挂号 all-checkin-1-0',{exact:true}).waitFor()
          await dateFilters.getByRole('button',{name:'今日',exact:true}).click()
          await page.getByText('合成挂号 today-checkin-1-0',{exact:true}).waitFor()
          await page.getByRole('button',{name:'下一页',exact:true}).click()
          await page.getByText('合成挂号 today-checkin-2-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('summary'),'0')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          assert.equal(requests.at(-1)?.get('category'),'checkin')
          assert.equal(requests.at(-1)?.get('range'),'today')
          assert.match(await panel.locator('.fee-source-summary-totals').innerText(),/\+179/)
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
          await load('?dialog')
          await page.getByRole('button',{name:'挂号费记录'}).click()
          const dialog=page.getByRole('dialog',{name:'挂号费记录'})
          await dialog.getByText('合成挂号 all-all-1-0',{exact:true}).waitFor()
          const modalSource=dialog.getByRole('combobox',{name:'挂号费来源类型'})
          assert.equal(await modalSource.inputValue(),'all')
          await modalSource.selectOption('checkin')
          await dialog.getByText('合成挂号 all-checkin-1-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('summary'),'0')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          await dialog.getByRole('button',{name:'本周',exact:true}).click()
          await dialog.getByText('合成挂号 week-checkin-1-0',{exact:true}).waitFor()
          const list=dialog.getByRole('list')
          await list.evaluate(el=>{el.scrollTop=el.scrollHeight})
          await dialog.getByText('合成挂号 week-checkin-2-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('summary'),'0')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          assert.equal(requests.at(-1)?.get('category'),'checkin')
          assert.equal(requests.at(-1)?.get('range'),'week')
          assert.equal(await list.getByRole('listitem').count(),25)
          assert.match(await dialog.locator('.fee-source-summary-totals').innerText(),/\+179/)
          await dialog.getByRole('button',{name:'选择日期',exact:true}).click()
          await dialog.getByRole('button',{name:'15',exact:true}).click()
          await dialog.getByText('合成挂号 date-checkin-1-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('range'),'date')
          assert.equal(requests.at(-1)?.get('category'),'checkin')
          assert.match(requests.at(-1)?.get('date')??'',/^\d{4}-\d{2}-15$/)
          const box=await dialog.boundingBox()
          assert(box&&box.width<=width&&box.height<=760)
          await dialog.getByRole('button',{name:'关闭挂号费记录'}).click()
          assert.equal(await dialog.count(),0)
          assert.deepEqual(errors,[])
          console.log('FEE_HISTORY_BROWSER_PASS',engine.name(),width,theme)
        }finally{await ctx.close()}
      }
    }finally{await browser.close()}
  }
})
