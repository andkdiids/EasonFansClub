import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium,webkit} from 'playwright'
import {buildFixtureBundle,productionCss,serveShell} from './fixtures/post-detail-harness'
const summary={"asOf":"2026-12-26T18:12:00.000Z","total":{"count":30,"income":23500,"expense":2200,"net":21300},"sources":[{"category":"checkin","count":25,"income":17900,"expense":700,"net":17200},{"category":"prescription","count":1,"income":700,"expense":0,"net":700},{"category":"shun","count":2,"income":1400,"expense":1000,"net":400},{"category":"dailyActivity","count":0,"income":0,"expense":0,"net":0},{"category":"event","count":2,"income":3500,"expense":500,"net":3000},{"category":"packet","count":0,"income":0,"expense":0,"net":0},{"category":"creator","count":0,"income":0,"expense":0,"net":0},{"category":"pharmacy","count":0,"income":0,"expense":0,"net":0},{"category":"market","count":0,"income":0,"expense":0,"net":0},{"category":"growth","count":0,"income":0,"expense":0,"net":0},{"category":"leaderboard","count":0,"income":0,"expense":0,"net":0},{"category":"entertainment","count":0,"income":0,"expense":0,"net":0},{"category":"redemption","count":0,"income":0,"expense":0,"net":0},{"category":"system","count":0,"income":0,"expense":0,"net":0},{"category":"other","count":0,"income":0,"expense":0,"net":0}]}
const fixture="import {createRoot} from 'react-dom/client'\nimport {RegistrationFeeHistoryClient} from './app/registration-fee/RegistrationFeeHistoryClient'\nimport {GrowthPanel} from './components/GrowthPanel'\nimport {buildGrowthDockCache} from './lib/activity-dock-warm'\nconst summary={\"asOf\":\"2026-12-26T18:12:00.000Z\",\"total\":{\"count\":30,\"income\":23500,\"expense\":2200,\"net\":21300},\"sources\":[{\"category\":\"checkin\",\"count\":25,\"income\":17900,\"expense\":700,\"net\":17200},{\"category\":\"prescription\",\"count\":1,\"income\":700,\"expense\":0,\"net\":700},{\"category\":\"shun\",\"count\":2,\"income\":1400,\"expense\":1000,\"net\":400},{\"category\":\"dailyActivity\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"event\",\"count\":2,\"income\":3500,\"expense\":500,\"net\":3000},{\"category\":\"packet\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"creator\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"pharmacy\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"market\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"growth\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"leaderboard\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"entertainment\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"redemption\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"system\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0},{\"category\":\"other\",\"count\":0,\"income\":0,\"expense\":0,\"net\":0}]}\nconst row=(id)=>({id,amount:7,sourceType:'DAILY_CHECK_IN',sourceLabel:'合成挂号 '+id,description:'隔离测试流水说明',relatedId:null,createdAt:'2026-12-26T18:01:00.000Z',displayTime:'02:01'})\nconst initialData={currentBalance:501,records:Array.from({length:20},(_,i)=>i===19?{...row('initial-'+i),description:'完整长说明'+ '长'.repeat(120)+' ABCDEFGHIJKLMNOPQRSTUVWXYZ'.repeat(6),amount:-123456789}:row('initial-'+i)),page:1,pageSize:20,total:30,totalPages:2,summary,snapshotAt:summary.asOf,filter:{range:'all',category:'all',dateKey:null}}\nconst cache=buildGrowthDockCache()\ncache.overview={points:501,todayEarned:7,today:{complete:false,items:[],dateKey:'2026-12-27',total:0,completed:0,coreTotal:0,coreCompleted:0,bonusTotal:0,bonusCompleted:0,listTotal:0,listCompleted:0},passive:{items:[]},week:{completedDays:0,totalDays:7,milestones:[]},newLife:{items:[],completedCount:0,total:0},rewardRules:[]}\ncache.freshUntil=Date.now()+600000\ncreateRoot(document.getElementById('root')).render(globalThis.__feeHistoryFixtureMode==='dialog'?<GrowthPanel view=\"today\" cache={cache}/>:<RegistrationFeeHistoryClient initialData={initialData}/>)"

test('both actual history entries share all-time source totals and combine date/category; paging keeps snapshot', {
  skip:process.env.REGISTRATION_FEE_BROWSER_QA!=='1',timeout:180_000,
},async()=>{
  const {js}=await buildFixtureBundle(fixture),css=await productionCss()
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const [width,height,theme] of [[320,568,'light'],[320,568,'dark'],[390,760,'light'],[390,760,'dark'],[430,831,'light'],[430,831,'dark'],[1280,760,'light'],[1280,760,'dark'],[1920,900,'light'],[1920,900,'dark']] as const){
        const ctx=await browser.newContext({viewport:{width,height},colorScheme:theme,reducedMotion:theme==='dark'?'reduce':'no-preference'})
        try{
          await serveShell(ctx,css)
          const requests:URLSearchParams[]=[]
          const delayed=new Map<string,()=>Promise<void>>()
          const failures=new Set<string>()
          await ctx.route('**/api/**',async route=>{
            const url=new URL(route.request().url()), params=url.searchParams
            if(url.pathname!=='/api/points/history')return route.fulfill({json:{ok:true}})
            assert.equal(route.request().method(),'GET')
            requests.push(params)
            const cat=params.get('category')??'all',range=params.get('range')??'all',page=Number(params.get('page')??1)
            const key=range+'-'+cat
            const held=delayed.get(key)
            if(held)await held()
            if(failures.delete(key))return route.fulfill({status:503,json:{ok:false,message:'隔离测试暂时失败'}})
            const row=(id:string)=>({id,amount:7,sourceType:'DAILY_CHECK_IN',sourceLabel:'合成挂号 '+id,description:'隔离测试流水说明',relatedId:null,createdAt:'2026-12-26T18:01:00.000Z'})
            const total=cat==='checkin'?25:cat==='shun'?2:cat==='event'?2:30
            return route.fulfill({json:{ok:true,data:{currentBalance:501,records:Array.from({length:Math.min(20,total-(page-1)*20)},(_,i)=>row(range+'-'+cat+'-'+page+'-'+i)),
              total,page,pageSize:20,totalPages:Math.ceil(total/20),summary:params.get('summary')==='0'?null:summary,
              snapshotAt:summary.asOf,filter:{range,category:cat,dateKey:params.get('date')}}}}).catch(error=>{if(!held)throw error})
          })
          const page=await ctx.newPage()
          page.setDefaultTimeout(8000)
          const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message))
          async function load(mode:string){
            await page.goto('http://post-qa.test/')
            await page.evaluate(({dark,dialog})=>{
              Reflect.set(globalThis,'__feeHistoryFixtureMode',dialog?'dialog':'page')
              document.documentElement.classList.toggle('dark',dark);document.documentElement.dataset.theme=dark?'midnight':'day';document.documentElement.style.colorScheme=dark?'dark':'light'
            },{dark:theme==='dark',dialog:mode==='?dialog'})
            await page.addScriptTag({content:js})
            assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--surface-elevated').trim()),theme==='dark'?'#171f2a':'#fff')
          }
          await load('')
          await page.getByRole('heading',{name:'挂号费记录'}).waitFor()
          assert.equal(await page.getByRole('dialog',{name:'挂号费记录'}).count(),0)
          assert.equal(await page.locator('.growth-fee-history-backdrop').count(),0)
          const panel=page.getByRole('region',{name:'挂号费来源统计'})
          await panel.waitFor()
          const pageGeometry=await page.evaluate(()=>{
            const root=document.querySelector('main.site-page-main')!,shell=root.querySelector('section')!,stats=root.querySelector('.fee-source-summary')!,filters=root.querySelector('.fee-history-filters')!,items=root.querySelector('.fee-history-items')!,row=items.querySelector('.fee-ledger-entry')!
            return {root:Math.round(root.getBoundingClientRect().width),shell:Math.round(shell.getBoundingClientRect().width),summary:Math.round(stats.getBoundingClientRect().width),filters:Math.round(filters.getBoundingClientRect().width),list:Math.round(items.getBoundingClientRect().width),rowHeight:Math.round(row.getBoundingClientRect().height),visible:[...items.querySelectorAll('.fee-ledger-entry')].filter(el=>{const r=el.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight}).length}
          })
          console.log('FEE_PAGE_GEOMETRY',engine.name(),width,theme,JSON.stringify(pageGeometry))
          assert(pageGeometry.root<=1080&&pageGeometry.root<=width)
          assert(Math.abs(pageGeometry.summary-pageGeometry.list)<=1&&Math.abs(pageGeometry.filters-pageGeometry.list)<=1,JSON.stringify(pageGeometry))
          assert(pageGeometry.rowHeight<(width>=768?44:77),JSON.stringify(pageGeometry))
          assert(pageGeometry.visible>=(width>=1920?12:width>=768?10:width===320?3:5),JSON.stringify(pageGeometry))
          const topLink=page.getByRole('link',{name:'返回每日挂号',exact:true})
          assert.equal(await topLink.count(),1)
          assert.equal(await topLink.getAttribute('href'),'/checkin')
          const topBox=await topLink.boundingBox(),statsBox=await panel.boundingBox()
          assert(topBox&&statsBox&&topBox.y<statsBox.y&&topBox.height>=36)
          const table=page.getByRole('table',{name:'挂号费流水'})
          const firstEntry=table.locator('.fee-ledger-entry').first()
          assert.equal(await firstEntry.locator('time').innerText(),'2026-12-27 02:01')
          const rowLayout=await firstEntry.evaluate(el=>{
            const copy=el.querySelector('.fee-ledger-copy')!,label=copy.querySelector('strong')!.getBoundingClientRect(),description=copy.querySelector('span')!.getBoundingClientRect(),time=el.querySelector('time')!.getBoundingClientRect(),amount=el.querySelector('.fee-ledger-amount')!.getBoundingClientRect()
            return {labelY:label.y,descY:description.y,timeX:time.x,amountX:amount.x,copyRight:copy.getBoundingClientRect().right}
          })
          if(width>=768){
            assert(Math.abs(rowLayout.labelY-rowLayout.descY)<4&&rowLayout.timeX>rowLayout.copyRight&&rowLayout.amountX>rowLayout.timeX,JSON.stringify(rowLayout))
            const primaryColumns=await panel.locator('.fee-source-summary-primary').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length)
            assert.equal(primaryColumns,4)
          }
          const lastEntry=table.locator('.fee-ledger-entry').last()
          assert.match(await lastEntry.locator('.fee-ledger-copy').innerText(),/完整长说明长{120}/)
          assert.equal(await lastEntry.locator('.fee-ledger-amount').innerText(),'-123,456,789')
          assert.equal(await lastEntry.evaluate(el=>[...el.querySelectorAll('.fee-ledger-copy,.fee-ledger-copy span,.fee-ledger-amount')].every(node=>node.scrollWidth<=node.clientWidth+1)),true)
          if(process.env.FEE_UI_EVIDENCE&&engine===chromium&&(width===390||width===1920))await page.screenshot({path:process.env.FEE_UI_EVIDENCE+'/fee-page-'+width+'-'+theme+'.png'})
          await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight))
          assert(await page.evaluate(()=>window.scrollY>100))
          await page.getByRole('button',{name:'返回顶部'}).click()
          // A smooth scroll can still be moving near the top on WebKit.
          // Keep the predicate synchronous: a Promise itself is truthy.
          // Playwright's default RAF polling verifies three stable samples.
          await page.evaluate(()=>Reflect.set(window,'__feeHistoryTopFrame',{last:NaN,stable:0}))
          await page.waitForFunction(()=>{
            const state=Reflect.get(window,'__feeHistoryTopFrame') as {last:number;stable:number}
            const y=window.scrollY
            state.stable=Math.abs(y)<=1&&Math.abs(y-state.last)<.5?state.stable+1:0
            state.last=y
            return state.stable>=2
          })
          await page.evaluate(()=>Reflect.deleteProperty(window,'__feeHistoryTopFrame'))
          assert.match(await panel.locator('.fee-source-summary-totals').innerText(),/\+23,500/)
          const dateFilters=page.getByRole('combobox',{name:'挂号费记录日期'})
          const select=page.getByRole('combobox',{name:'挂号费来源类型'})
          assert.equal(await select.inputValue(),'all')
          const assertCompact=async(scope:typeof page|ReturnType<typeof page.getByRole>)=>{
            const filters=scope.getByRole('group',{name:'记录日期筛选'})
            // Both rects must come from one actual layout frame: two
            // separate protocol reads can straddle a scroll/animation.
            const controls=await filters.evaluate(el=>{
              const date=el.querySelector<HTMLSelectElement>('select[aria-label="挂号费记录日期"]')
              const source=el.querySelector<HTMLSelectElement>('select[aria-label="挂号费来源类型"]')
              if(!date||!source)throw Error('missing actual history selectors')
              const dr=date.getBoundingClientRect(),sr=source.getBoundingClientRect()
              const dateStyle=getComputedStyle(date),sourceStyle=getComputedStyle(source)
              return {
                date:{y:dr.y,height:dr.height,width:dr.width,cssHeight:dateStyle.height,minHeight:dateStyle.minHeight},
                source:{y:sr.y,height:sr.height,width:sr.width,cssHeight:sourceStyle.height,minHeight:sourceStyle.minHeight},
                scrollY:window.scrollY,viewport:window.visualViewport?.height??window.innerHeight,
              }
            })
            console.log('FEE_FILTER_GEOMETRY',engine.name(),width,theme,JSON.stringify(controls))
            assert(Math.abs(controls.date.y-controls.source.y)<2&&controls.date.height>=36&&controls.source.height>=36,JSON.stringify(controls))
            if(scope===page)assert(Math.abs(controls.scrollY)<=1,JSON.stringify(controls))
            const stats=scope.getByRole('region',{name:'挂号费来源统计'})
            const measured=await stats.evaluate(el=>({overflow:el.scrollWidth>el.clientWidth+1,rows:[...el.querySelectorAll('.fee-source-summary-primary button')].map(node=>node.getBoundingClientRect().height)}))
            assert.equal(measured.overflow,false)
            assert.equal(measured.rows.length,4)
            assert(measured.rows.every(height=>height>=36))
            assert.equal(await filters.getByRole('combobox',{name:'挂号费来源类型'}).locator('option').count(),16)
            const more=stats.getByRole('button',{name:'更多来源（11）'})
            await more.click()
            const extra=stats.locator('.fee-source-summary-more')
            await extra.getByRole('button').first().waitFor()
            assert.equal(await extra.getByRole('button').count(),11)
            assert.equal(await extra.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
            await extra.getByRole('button',{name:/活动中心/}).click()
            assert.equal(await filters.getByRole('combobox',{name:'挂号费来源类型'}).inputValue(),'event')
            assert.equal(await extra.getByRole('button',{name:/活动中心/}).getAttribute('aria-pressed'),'true')
            assert.match(await stats.locator('.fee-source-summary-totals').innerText(),/\+3,500[\s\S]*-500[\s\S]*\+3,000/)
            await stats.getByRole('button',{name:'收起来源'}).click()
            await extra.locator('..').waitFor({state:'hidden'})
            assert.equal(await extra.locator('..').getAttribute('aria-hidden'),'true')
            assert.equal(await extra.getByRole('button').count(),0)
            const shun=stats.locator('.fee-source-summary-primary').getByRole('button',{name:/顺大师/})
            await shun.click()
            assert.equal(await shun.getAttribute('aria-pressed'),'true')
            assert.equal(await filters.getByRole('combobox',{name:'挂号费来源类型'}).inputValue(),'shun')
            assert.match(await stats.locator('.fee-source-summary-totals').innerText(),/\+1,400[\s\S]*-1,000[\s\S]*\+400/)
            await filters.getByRole('combobox',{name:'挂号费来源类型'}).selectOption('all')
          }
          await assertCompact(page)
          await page.getByText('合成挂号 all-all-1-0',{exact:true}).waitFor()
          await select.selectOption('shun')
          await page.getByText('合成挂号 all-shun-1-0',{exact:true}).waitFor()
          assert.match(await panel.locator('.fee-source-summary-totals').innerText(),/\+1,400[\s\S]*-1,000[\s\S]*\+400/)
          assert.equal(requests.at(-1)?.get('summary'),'0')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          await select.selectOption('checkin')
          await page.getByText('合成挂号 all-checkin-1-0',{exact:true}).waitFor()
          await dateFilters.selectOption('today')
          await page.getByText('合成挂号 today-checkin-1-0',{exact:true}).waitFor()
          await page.getByRole('button',{name:'下一页',exact:true}).click()
          await page.getByText('合成挂号 today-checkin-2-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('summary'),'0')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          assert.equal(requests.at(-1)?.get('category'),'checkin')
          assert.equal(requests.at(-1)?.get('range'),'today')
          assert.match(await panel.locator('.fee-source-summary-totals').innerText(),/\+17,900/)
          await page.getByRole('spinbutton',{name:'页码'}).fill('1')
          await page.getByRole('button',{name:'跳转',exact:true}).click()
          await page.getByText('合成挂号 today-checkin-1-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('page'),'1')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          assert.equal(requests.at(-1)?.get('summary'),'0')
          await page.getByRole('button',{name:'下一页',exact:true}).click()
          await page.getByText('合成挂号 today-checkin-2-0',{exact:true}).waitFor()
          assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
          if(width===390&&theme==='light'){
            let release!:()=>void,startedResolve!:()=>void
            const started=new Promise<void>(resolve=>{startedResolve=resolve})
            delayed.set('yesterday-checkin',()=>new Promise<void>(resolve=>{release=resolve;startedResolve()}))
            await dateFilters.selectOption('yesterday')
            await page.getByText('正在更新，以下为上次记录',{exact:true}).waitFor()
            await page.getByText('合成挂号 today-checkin-2-0',{exact:true}).waitFor()
            assert.equal(await panel.getAttribute('data-waiting'),'true')
            assert.equal(await page.locator('.fee-history-items').getAttribute('aria-hidden'),'true')
            await started
            await dateFilters.selectOption('week')
            await page.getByText('合成挂号 week-checkin-1-0',{exact:true}).waitFor()
            release?.();delayed.delete('yesterday-checkin')
            assert.equal(await page.locator('.fee-history-items').getAttribute('data-switching'),'false')
            assert.equal(await page.getByText('合成挂号 yesterday-checkin-1-0',{exact:true}).count(),0)
            failures.add('yesterday-checkin')
            await dateFilters.selectOption('yesterday')
            await page.getByRole('alert').waitFor()
            assert.match(await page.getByRole('alert').innerText(),/隔离测试暂时失败/)
            assert.equal(await page.getByText('合成挂号 week-checkin-1-0',{exact:true}).count(),0)
            await page.getByRole('alert').getByRole('button',{name:'重试'}).click()
            await page.getByText('合成挂号 yesterday-checkin-1-0',{exact:true}).waitFor()
          }
          await dateFilters.selectOption('pick')
          const pageDate=page.getByLabel('所选记录日期')
          await pageDate.fill('2026-12-15')
          await page.getByText('合成挂号 date-checkin-1-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('date'),'2026-12-15')
          assert.equal(requests.at(-1)?.get('category'),'checkin')
          await load('?dialog')
          if(width===320&&theme==='dark')await page.evaluate(()=>Object.defineProperty(window,'visualViewport',{configurable:true,value:undefined}))
          await page.getByRole('button',{name:'挂号费记录'}).click()
          const dialog=page.getByRole('dialog',{name:'挂号费记录'})
          await dialog.getByText('合成挂号 all-all-1-0',{exact:true}).waitFor()
          await page.waitForFunction(()=>document.querySelector('.growth-fee-history-dialog')!.getAnimations().every(animation=>animation.playState!=='running'))
          const baseline=await dialog.evaluate(el=>{
            const shell=el.getBoundingClientRect(),header=el.querySelector('.growth-fee-history-header')!.getBoundingClientRect(),list=el.querySelector('.growth-fee-history-list')!.getBoundingClientRect()
            return {top:Math.round(list.top-header.bottom),records:[...el.querySelectorAll('[role=listitem]')].filter(row=>{const r=row.getBoundingClientRect();return r.top>=list.top-.5&&r.bottom<=Math.min(list.bottom,shell.bottom)+.5}).length,visible:Math.round(list.height)}
          })
          console.log('FEE_HISTORY_GEOMETRY',engine.name(),width,theme,JSON.stringify(baseline))
          if(process.env.FEE_UI_EVIDENCE&&engine===chromium&&(width===390||width===1280))await dialog.screenshot({path:process.env.FEE_UI_EVIDENCE+'/fee-'+width+'-'+theme+'.png'})
          assert(baseline.top<=205,JSON.stringify(baseline))
          assert(baseline.records>=(height===568?3:5),JSON.stringify(baseline))
          const backdrop=page.locator('.growth-fee-history-backdrop')
          const bounded=await dialog.boundingBox()
          assert(bounded)
          if(width<768){
            assert(bounded.y>=25&&height-bounded.y-bounded.height>=25,JSON.stringify(bounded))
            assert(bounded.height<=620.5)
            assert.equal(await backdrop.getAttribute('data-fee-compact-viewport'),'false')
            if(width===320&&theme==='dark')assert.equal(await backdrop.evaluate(el=>el.style.getPropertyValue('--fee-viewport-height')),height+'px')
          }else assert(bounded.height<=680.5&&bounded.width<=430.5)
          const animations=await dialog.evaluate(el=>({panel:getComputedStyle(el).animationName,items:getComputedStyle(el.querySelector('.fee-history-items')!).transitionDuration}))
          if(theme==='dark'){assert.equal(animations.panel,'none');assert(Number.parseFloat(animations.items)<=.001,animations.items)}
          else{assert.equal(animations.panel,'fee-history-panel-in');assert.equal(animations.items,'0.18s')}
          if(width===390&&theme==='light'){
            // Explicit visual viewport resize/offset models software keyboard or PWA chrome.
            // No production user/session or actual device keyboard is involved.
            await page.evaluate(()=>{
              const vv=window.visualViewport
              if(!vv)throw Error('visual viewport unavailable')
              Object.defineProperty(vv,'height',{configurable:true,value:320})
              Object.defineProperty(vv,'offsetTop',{configurable:true,value:70})
              vv.dispatchEvent(new Event('resize'))
            })
            await page.waitForFunction(()=>document.querySelector<HTMLElement>('.growth-fee-history-backdrop')?.dataset.feeCompactViewport==='true')
            const keyboardBox=await dialog.boundingBox()
            assert(keyboardBox&&keyboardBox.y>=81&&keyboardBox.y+keyboardBox.height<=379,JSON.stringify(keyboardBox))
            const keyboardScroll=await dialog.evaluate(el=>{const list=el.querySelector('.growth-fee-history-list')!;el.scrollTop=el.scrollHeight;list.scrollTop=50;const result={outer:el.scrollTop,list:list.scrollTop};el.scrollTop=0;list.scrollTop=0;return result})
            assert(keyboardScroll.outer>0&&keyboardScroll.list>0,JSON.stringify(keyboardScroll))
            await page.evaluate(()=>{
              const vv=window.visualViewport!
              Reflect.deleteProperty(vv,'height');Reflect.deleteProperty(vv,'offsetTop')
              vv.dispatchEvent(new Event('resize'))
            })
            await page.waitForFunction(()=>document.querySelector<HTMLElement>('.growth-fee-history-backdrop')?.dataset.feeCompactViewport==='false')
          }
          await assertCompact(dialog)
          await dialog.getByText('合成挂号 all-all-1-0',{exact:true}).waitFor()
          if(width===390&&theme==='light'){
            const dateSelect=dialog.getByRole('combobox',{name:'挂号费记录日期'})
            let release!:()=>void,startedResolve!:()=>void
            const started=new Promise<void>(resolve=>{startedResolve=resolve})
            delayed.set('today-all',()=>new Promise<void>(resolve=>{release=resolve;startedResolve()}))
            await dateSelect.selectOption('today')
            await dialog.getByText('正在更新，以下为上次记录',{exact:true}).waitFor()
            await dialog.getByText('合成挂号 all-all-1-0',{exact:true}).waitFor()
            assert.equal(await dialog.locator('.fee-history-items').getAttribute('aria-hidden'),'true')
            assert.equal(await dialog.getByRole('region',{name:'挂号费来源统计'}).getAttribute('data-waiting'),'true')
            await started
            await dateSelect.selectOption('week')
            await dialog.getByText('合成挂号 week-all-1-0',{exact:true}).waitFor()
            release?.();delayed.delete('today-all')
            assert.equal(await dialog.getByText('合成挂号 today-all-1-0',{exact:true}).count(),0)
            failures.add('yesterday-all')
            await dateSelect.selectOption('yesterday')
            await dialog.getByRole('alert').waitFor()
            assert.equal(await dialog.getByText('合成挂号 week-all-1-0',{exact:true}).count(),0)
            await dialog.getByRole('alert').getByRole('button',{name:'重试'}).click()
            await dialog.getByText('合成挂号 yesterday-all-1-0',{exact:true}).waitFor()
            await dateSelect.selectOption('all')
            await dialog.getByText('合成挂号 all-all-1-0',{exact:true}).waitFor()
          }
          const modalSource=dialog.getByRole('combobox',{name:'挂号费来源类型'})
          assert.equal(await modalSource.inputValue(),'all')
          await modalSource.selectOption('checkin')
          await dialog.getByText('合成挂号 all-checkin-1-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('summary'),'0')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          await dialog.getByRole('combobox',{name:'挂号费记录日期'}).selectOption('week')
          await dialog.getByText('合成挂号 week-checkin-1-0',{exact:true}).waitFor()
          const list=dialog.getByRole('list')
          await list.evaluate(el=>{el.scrollTop=el.scrollHeight})
          await dialog.getByText('合成挂号 week-checkin-2-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('summary'),'0')
          assert.equal(requests.at(-1)?.get('asOf'),summary.asOf)
          assert.equal(requests.at(-1)?.get('category'),'checkin')
          assert.equal(requests.at(-1)?.get('range'),'week')
          assert.equal(await list.getByRole('listitem').count(),25)
          assert.match(await dialog.locator('.fee-source-summary-totals').innerText(),/\+17,900/)
          await dialog.getByRole('combobox',{name:'挂号费记录日期'}).selectOption('pick')
          await dialog.getByRole('button',{name:'15',exact:true}).click()
          await dialog.getByText('合成挂号 date-checkin-1-0',{exact:true}).waitFor()
          assert.equal(requests.at(-1)?.get('range'),'date')
          assert.equal(requests.at(-1)?.get('category'),'checkin')
          assert.match(requests.at(-1)?.get('date')??'',/^\d{4}-\d{2}-15$/)
          const box=await dialog.boundingBox()
          assert(box&&box.width<=width&&box.height<=height)
          await dialog.getByRole('button',{name:'关闭挂号费记录'}).click()
          assert.equal(await dialog.count(),0)
          assert.deepEqual(errors,[])
          console.log('FEE_HISTORY_BROWSER_PASS',engine.name(),width,theme)
        }finally{await ctx.close()}
      }
    }finally{await browser.close()}
  }
})
