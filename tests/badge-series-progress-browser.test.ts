import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'
import { getCollectionSeriesProgress, getVisitorSeriesProgress } from '../lib/badge-series-progress'

const entry=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import {BadgeCollectionPanel} from './components/BadgeCollectionPanel'
import {BadgeSeriesDetail} from './components/BadgeSeriesDetail'
createRoot(document.getElementById('root')).render(<main><div id="collection"><BadgeCollectionPanel uid="01696" isSelf previewOnly={false}/></div><div id="partial-detail"><BadgeSeriesDetail seriesId="partial" isSelf/></div><div id="complete-detail"><BadgeSeriesDetail seriesId="complete" isSelf/></div><div id="visitor-detail"><BadgeSeriesDetail seriesId="visitor" userUid="01697" isSelf={false}/></div></main>)
`
test('actual collection and detail Web components show undisclosed and visitor progress without a false full bar', { skip:process.env.BADGE_SERIES_BROWSER_QA!=='1',timeout:90_000 },async()=>{
  const [bundle,css]=await Promise.all([buildFixtureBundle(entry),productionCss()])
  const series=(id:string,name:string)=>({id,code:id,name,description:null,sortOrder:0,isEnabled:true})
  const target=(id:string,seriesId:string,visibility='PUBLIC')=>({id,seriesId,visibility,isEnabled:true,isActive:true,countsTowardSeriesCompletion:true})
  const partial={series:series('partial','未齐系列'), ...getCollectionSeriesProgress([target('a','partial'),target('s','partial','SECRET')],'partial',new Set(['a'])),reward:null}
  const complete={series:series('complete','全齐系列'),...getCollectionSeriesProgress([target('b','complete'),target('t','complete','SECRET')],'complete',new Set(['b','t'])),reward:null}
  const visitor={series:series('visitor','访问系列'),...getVisitorSeriesProgress(1),reward:null}
  const collection={target:{id:'owner',uid:1696},isSelf:true,equippedBadges:[],equippedBadgeId:null,obtainedCount:0,visibleTotal:0,publicObtainedCount:0,publicTotal:0,hiddenObtainedCount:0,hiddenTotal:0,completionPercentage:0,items:[],showcase:[],recent:[],history:[],seriesCompletions:[partial,complete]}
  const browsers=process.env.BADGE_SERIES_WEBKIT==='1'?[chromium,webkit]:[chromium]
  for(const driver of browsers){
    const browser=await driver.launch()
    try{for(const width of [390,1280]){
      const context=await browser.newContext({viewport:{width,height:844},reducedMotion:'reduce'})
      try{
        await context.route('**/*',r=>r.abort())
        await serveShell(context,css+'\n'+bundle.css)
        await context.route('http://post-qa.test/api/users/01696/badges',r=>r.fulfill({json:collection}))
        await context.route('http://post-qa.test/api/badge-series/**',r=>{
          const id=new URL(r.request().url()).pathname.split('/').at(-1)
          return r.fulfill({json:{...(id==='visitor'?visitor:id==='partial'?partial:complete),items:[]}})
        })
        const page=await context.newPage();await page.goto('http://post-qa.test/');await page.addScriptTag({content:bundle.js})
        const listPartial=page.locator('#collection a[href="/badge-series/partial"]')
        const listComplete=page.locator('#collection a[href="/badge-series/complete"]')
        await listPartial.waitFor()
        assert.match(await listPartial.innerText(),/已获得 1 枚[\s\S]*尚未集齐/)
        assert.equal(await listPartial.locator('[style*="width: 100%"]').count(),0)
        assert.match(await listComplete.innerText(),/已完成/)
        assert.equal(await listComplete.locator('[style*="width: 100%"]').count(),1)
        await page.locator('#partial-detail').getByText('尚未集齐',{exact:true}).waitFor()
        assert.equal(await page.locator('#partial-detail').locator('[style*="width: 100%"]').count(),0)
        assert.equal(await page.locator('#complete-detail').locator('[style*="width: 100%"]').count(),1)
        await page.locator('#visitor-detail').getByText('仅展示可见收藏',{exact:true}).waitFor()
        assert.equal(await page.locator('#visitor-detail').locator('[style*="width: 100%"]').count(),0)
        assert.equal(await page.locator('#visitor-detail').getByText('100%',{exact:true}).count(),0)
      }finally{await context.close()}
    }}finally{await browser.close()}
  }
})
