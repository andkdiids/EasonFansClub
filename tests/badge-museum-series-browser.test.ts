import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium,webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import {BadgeExhibitionHall} from './components/BadgeExhibitionHall'
import {getMuseumSeriesProgress} from './lib/badge-museum'
const series=[{id:'partial',name:'尚未集齊系列',sortOrder:1},{id:'complete',name:'已集齊系列',sortOrder:2},{id:'normal',name:'普通系列',sortOrder:3}].map(s=>({...s,code:s.id,description:null,isEnabled:true}))
const badge=(id,seriesId,visibility='PUBLIC',owned=true)=>({id,seriesId,visibility,owned,name:'Fixture '+id,series:series.find(s=>s.id===seriesId),status:owned?'OBTAINED':'NOT_OBTAINED',isEnabled:true,isActive:true,countsTowardSeriesCompletion:true,isWearable:true,isEquipped:false,sortOrder:0,rarity:'COMMON',effectType:'NONE',nicknameEffect:'NONE',imageUrl:null})
const all=[...Array.from({length:10},(_,i)=>badge('public-'+i,'partial')),badge('unrevealed-secret','partial','SECRET',false),badge('unrevealed-hidden','partial','HIDDEN',false),badge('owned-complete','complete'),badge('owned-secret','complete','SECRET'),badge('normal-1','normal'),badge('normal-2','normal','PUBLIC',false)]
const owned=new Set(all.filter(x=>x.owned).map(x=>x.id))
const items=all.filter(x=>x.visibility==='PUBLIC'||x.owned)
const progress=series.map(s=>({series:s,...getMuseumSeriesProgress(all,s.id,owned),reward:null}))
createRoot(document.getElementById('root')).render(<BadgeExhibitionHall gallery={{isAuthenticated:true,items,series:progress,total:items.length,obtainedCount:items.filter(x=>x.owned).length,collectibleTotal:13,collectibleObtainedCount:12,completionPercentage:92}} />)
`
test('actual exhibition labels never show 100% when a required hidden or secret badge is missing',{skip:process.env.BADGE_MUSEUM_SERIES_QA!=='1',timeout:90_000},async()=>{
 const path=resolve('components/BadgeExhibitionHall.tsx')
 const source=(await readFile(path,'utf8')).replace("import './badgeMuseumHall.css'",'')
 const [fixture,css,hallCSS]=await Promise.all([buildFixtureBundle(entry,new Map([[path,source]])),productionCss(),readFile('components/badgeMuseumHall.css','utf8')])
 const engines=process.env.BADGE_MUSEUM_SERIES_WEBKIT==='1'?[chromium,webkit]:[chromium]
 const out='artifacts/evidence/badge-museum-series-progress';await mkdir(out,{recursive:true})
 for(const driver of engines){
  const browser=await driver.launch()
  try{for(const width of [390,1280]){
   const ctx=await browser.newContext({viewport:{width,height:844},reducedMotion:'reduce'})
   try{
    await ctx.route('**/*',r=>r.abort());await serveShell(ctx,css+'\n'+fixture.css+'\n'+hallCSS)
    const page=await ctx.newPage();await page.goto('http://post-qa.test/');await page.addScriptTag({content:fixture.js})
    const partial=page.locator('#badge-series-partial header p'),complete=page.locator('#badge-series-complete header p'),normal=page.locator('#badge-series-normal header p')
    await partial.waitFor();assert.equal(await partial.innerText(),'已获得 10 枚 · 尚未集齐')
    assert.equal(await complete.innerText(),'系列完成 ✓ · 100%')
    assert.equal(await normal.innerText(),'已获得 1 / 2 · 50%')
    assert.equal(await page.getByText(/unrevealed-secret|unrevealed-hidden/).count(),0)
    assert.equal(await page.getByText(/owned-secret/).count(),0)
    await page.screenshot({path:out+'/'+driver.name()+'-'+width+'.png',fullPage:true})
   }finally{await ctx.close()}
  }}finally{await browser.close()}
 }
})
