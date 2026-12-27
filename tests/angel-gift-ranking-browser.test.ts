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
          if(scope==='history')return route.fulfill({json:{ok:true,data:{kind,page:1,pageSize:100,total:1,stats,rows:[{user,rank:1,points:100,listed:1,bestRank:1,participated:2}],my:{rank:1,points:100,listed:1,bestRank:1,participated:2}}}})
          return route.fulfill({json:{ok:true,data:{periods,current,kind,page:Number(query.get('page')??1),pageSize:100,total:101,stats,rows:[{user,rank:1,score:kind==='BLACK'?527:74,complete:kind!=='BLACK',progress:null}],my:{rank:101,actualDraws:80,score:74,complete:true,progress:{collected:12,total:12},locked:true}}}})
        })
        const page=await context.newPage();await page.goto('http://post-qa.test/');await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);await page.addScriptTag({content:bundle.js})
        await page.getByText('合成測試院友',{exact:true}).waitFor();const key=engine.name()+'-'+width+'-'+theme
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,key)
        assert.equal(await page.getByRole('link',{name:'合成測試院友'}).getAttribute('href'),'/user/00727')
        await page.getByText('第 101 名',{exact:true}).waitFor();await page.screenshot({path:join(dir,key+'-fortune.png')})
        await page.getByRole('button',{name:/黑面/}).click();await page.getByText('527 次',{exact:true}).waitFor();await page.screenshot({path:join(dir,key+'-black.png')})
        await page.getByRole('button',{name:'往期榜單'}).click();await page.getByText('戀愛三部曲',{exact:true}).waitFor();await page.screenshot({path:join(dir,key+'-past.png')})
        await page.getByRole('button',{name:'歷史總榜'}).click();await page.getByText('100 分',{exact:true}).waitFor();await page.screenshot({path:join(dir,key+'-history.png')})
        await page.getByRole('button',{name:'我的檔案'}).click();await page.getByText('戀愛三部曲',{exact:true}).first().waitFor();await page.locator('summary').click();await page.locator('dd').filter({hasText:'74次'}).waitFor();await page.screenshot({path:join(dir,key+'-archive.png')})
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,key+' archive')
      }finally{await context.close()}
    }}finally{await browser.close()}
  }
})
