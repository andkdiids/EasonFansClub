import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium,webkit } from 'playwright'
import { buildFixtureBundle,serveShell,productionCss } from './fixtures/post-detail-harness'

const enabled=process.env.ANGEL_GIFT_RANKING_BROWSER_QA==='1'
const dir=process.env.ANGEL_GIFT_RANKING_OUT||'artifacts/evidence/angel-gift-ranking-v1'
const date='2026-12-27T12:00:00.000Z'
const periods=[{id:'current',title:'Recording I',coverUrl:null,startsAt:date,endsAt:null,status:'ACTIVE',ready:true},{id:'past',title:'戀愛三部曲',coverUrl:null,startsAt:date,endsAt:date,status:'ENDED',ready:true,sealed:true}]
const stats={periodDraws:80,periodParticipants:3,periodComplete:2,lifetimeDraws:727,lifetimeParticipants:8}
const user={uid:727,nickname:'合成測試院友',avatarUrl:null}
const archive={lifetimeDraws:727,lifetimeCost:5089,currentDraws:127,participated:3,completed:2,fastest:74,syncing:false,page:1,pageSize:20,total:1,records:[{id:'past',title:'戀愛三部曲',coverUrl:null,startsAt:date,endsAt:date,sealed:true,evidence:'VERIFIED',syncing:false,actualDraws:127,cost:889,freeDraws:0,singles:7,fives:4,tens:10,repeatedBadgeDraws:115,distinctBadges:12,firstDrawAt:date,lastDrawAt:date,completedAt:date,completionOrdinal:74,extraDraws:53,collected:12,total:12,complete:true,fortuneRank:5,blackRank:7,fortuneScore:74,blackScore:74}]}

test('Angel Gift ranking real component: period/history boards, private archive and responsive rows',{skip:!enabled,timeout:180_000},async()=>{
  const bundle=await buildFixtureBundle(`import {createRoot} from 'react-dom/client';import {AngelGiftRankingPanel} from './components/AngelGiftRankingPanel';createRoot(document.getElementById('root')).render(<AngelGiftRankingPanel initialScope="current"/>);`)
  const globalCss=await productionCss()
  await mkdir(dir,{recursive:true})
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{for(const width of [320,390,1280])for(const theme of ['day','midnight']){
      const context=await browser.newContext({viewport:{width,height:900},deviceScaleFactor:1})
      try{
        await serveShell(context,globalCss+'\n'+bundle.css)
        await context.route('**/api/angel-gift/ranking?**',route=>{
          const query=new URL(route.request().url()).searchParams,scope=query.get('scope'),kind=query.get('kind'),current=periods.find(p=>p.id===query.get('campaignId'))??periods[0]
          if(scope==='archive')return route.fulfill({json:{ok:true,data:archive}})
          if(scope==='period'&&current.id==='past'&&kind==='FORTUNE')return route.fulfill({json:{ok:true,data:{periods,current,kind,page:1,pageSize:100,total:1,reference:true,stats:{...stats,periodOwnedComplete:1},rows:[{user,rank:1,score:118,complete:null,progress:{collected:3,total:3,basis:'OWNERSHIP',ownedComplete:true},historicalActual:true}],my:{user:{uid:728,nickname:'我的測試院友',avatarUrl:null},rank:null,referenceRank:1,rankReason:'HISTORICAL_INCOMPLETE',actualDraws:118,score:118,complete:null,progress:{collected:2,total:3,basis:'OWNERSHIP',ownedComplete:false}}}}})
          if(scope==='history')return route.fulfill({json:{ok:true,data:{kind,page:1,pageSize:100,total:1,stats,rows:[{user,rank:1,points:100,listed:1,bestRank:1,participated:2,validDraws:74,historicalActualPeriods:1}],my:{user:{uid:728,nickname:'我的測試院友',avatarUrl:null},rank:1,points:100,listed:1,bestRank:1,participated:2,validDraws:74,historicalActualPeriods:1}}}})
          return route.fulfill({json:{ok:true,data:{periods,current,kind,page:Number(query.get('page')??1),pageSize:100,total:101,stats,rows:[{user,rank:1,score:kind==='BLACK'?527:74,complete:kind!=='BLACK',progress:null}],my:{user:{uid:728,nickname:'我的測試院友',avatarUrl:null},rank:101,actualDraws:80,score:74,complete:true,progress:{collected:12,total:12},locked:true}}}})
        })
        const page=await context.newPage();await page.goto('http://post-qa.test/');await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);await page.addScriptTag({content:bundle.js})
        await page.getByText('合成測試院友',{exact:true}).waitFor();const key=engine.name()+'-'+width+'-'+theme
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,key)
        assert.equal(await page.getByRole('link',{name:'合成測試院友'}).getAttribute('href'),'/user/00727')
        await page.locator('[aria-label="我的排名"]').getByText('101',{exact:true}).waitFor();assert.equal(await page.locator('[aria-label="我的排名"]').evaluate(el=>el.previousElementSibling?.firstElementChild?.textContent==='排名'),true);await page.screenshot({path:join(dir,key+'-fortune.png')})
        await page.getByRole('button',{name:/黑面/}).click();await page.getByText('527 次',{exact:true}).waitFor();await page.screenshot({path:join(dir,key+'-black.png')})
        await page.getByRole('button',{name:'往期榜單'}).click();await page.getByText('戀愛三部曲',{exact:true}).waitFor();await page.screenshot({path:join(dir,key+'-past.png')})
        await page.getByRole('button',{name:/幸災樂禍/}).click();await page.locator('[aria-label="我的排名"]').getByText(/參考 第 1 名/).waitFor();await page.getByText('118 次',{exact:true}).first().waitFor();assert.equal(await page.getByText('歷史資料不完整',{exact:true}).count(),0);await page.getByText('收藏狀態',{exact:true}).waitFor();await page.getByText('已集齊',{exact:true}).first().waitFor();await page.locator('[aria-label="我的排名"]').getByText('未集齊',{exact:true}).waitFor();assert.equal(await page.getByText('3/3',{exact:true}).count(),0);assert.equal(await page.getByText('2/3',{exact:true}).count(),0);assert.equal(await page.getByText('未公開',{exact:true}).count(),0);await page.getByText('目前持有集齊',{exact:true}).waitFor();await page.getByText('按實際收藏進度及執藥次數排列（參考排名）。',{exact:true}).waitFor()
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,key+' reference')
        await page.getByRole('button',{name:'歷史總榜'}).click();await page.getByText(/74 次/).first().waitFor();assert.equal(await page.getByText('100 分',{exact:true}).count(),0);await page.getByText('集齊 / 參與',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,key+' history');await page.screenshot({path:join(dir,key+'-history.png')})
        await page.getByRole('button',{name:'我的檔案'}).click();await page.getByText('戀愛三部曲',{exact:true}).first().waitFor();await page.locator('summary').click();await page.locator('dd').filter({hasText:'74次'}).waitFor();await page.screenshot({path:join(dir,key+'-archive.png')})
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,key+' archive')
      }finally{await context.close()}
    }}finally{await browser.close()}
  }
})

const adminStats={periods,reconciled:true,draws:727,participants:8,averageDraws:90.875,cost:5089,free:7,periodParticipants:9,complete:2,incomplete:5,unknown:2,completionRate:2/7,singles:70,fives:15,tens:58,operations:143,extra:53,minComplete:74,maxComplete:127,averageComplete:100.5,medianComplete:100.5,badgeStats:[{badgeId:'one',name:'合成勳章',awards:27,owners:8,newBadges:8,duplicates:19,remaining:0,target:true}],exhaustedTargetWarning:true,comparison:[{campaignId:'current',participants:8,draws:727,cost:5089}]}
test('Angel Gift administrative statistics real component: responsive stats, rankings, query and future policy',{skip:!enabled,timeout:180_000},async()=>{
 const bundle=await buildFixtureBundle("import {createRoot} from 'react-dom/client';import {RankingAdminClient} from './app/admin/angel-gift/ranking/RankingAdminClient';createRoot(document.getElementById('root')).render(<RankingAdminClient/>);")
 const css=await productionCss()
 await mkdir(dir,{recursive:true})
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch()
  try{for(const width of [320,390,1280])for(const theme of ['day','midnight']){
   const context=await browser.newContext({viewport:{width,height:900},deviceScaleFactor:1})
   try{
    await serveShell(context,css+'\n'+bundle.css)
    await context.route('**/api/admin/angel-gift/ranking?**',route=>{
     const params=new URL(route.request().url()).searchParams
     if(params.get('view')==='stats')return route.fulfill({json:{ok:true,data:adminStats}})
     if(params.get('view')==='history')return route.fulfill({json:{ok:true,data:{rows:[{rank:1,points:100,participated:2,listed:1,bestRank:1,user}],total:1,page:1,pageSize:100}}})
     return route.fulfill({json:{ok:true,data:{rows:[{campaignId:'current',title:'Recording I',uid:727,nickname:user.nickname,actualDraws:127,cost:889,completionOrdinal:74,collected:12,evidence:'VERIFIED',rank:2,score:74}],total:1,page:1,pageSize:100}}})
    })
    await context.route('**/api/admin/angel-gift/ranking/policy',route=>route.fulfill({json:{ok:true,data:{version:1,pointBands:[{through:1,points:100},{through:10,points:50}]}}}))
    const page=await context.newPage();await page.goto('http://post-qa.test/');await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);await page.addScriptTag({content:bundle.js})
    await page.getByText('勳章產出及限量庫存',{exact:true}).waitFor()
    await page.getByText('合成測試院友',{exact:true}).waitFor()
    const key=engine.name()+'-'+width+'-'+theme
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,key)
    await page.screenshot({path:join(dir,key+'-admin.png'),fullPage:true})
    await page.getByLabel('統計範圍').selectOption('current')
    await page.getByLabel('榜單類型').selectOption('BLACK')
    await page.getByLabel('查詢 UID 或暱稱').fill('727');await page.getByRole('button',{name:'查詢',exact:true}).click()
    await page.getByText('合成測試院友',{exact:true}).waitFor()
    assert.ok((await page.getByRole('link',{name:'匯出 CSV'}).getAttribute('href'))?.includes('search=727'))
    await page.getByLabel('查詢模式').selectOption('history')
    await page.getByText('最高單期名次',{exact:true}).waitFor()
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,key+' history')
   }finally{await context.close()}
  }}finally{await browser.close()}
 }
})
