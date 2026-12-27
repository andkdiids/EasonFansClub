import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import {ClaimOfficialFrameButton} from './app/market/ClaimOfficialFrameButton'
import {AvatarFrameSeriesManager} from './app/admin/avatar-frames/AvatarFrameSeriesManager'
const frames=[{id:'a',name:'微信群1',source:'OFFICIAL',distribution:{mode:'FREE'},imageUrl:'/avatar.png'}, {id:'b',name:'微信群2',source:'OFFICIAL',distribution:{mode:'POINTS'},imageUrl:'/avatar.png'}]
createRoot(document.getElementById('root')).render(<><ClaimOfficialFrameButton frameId="a" series={{id:'series-a',name:'微信群',version:2}}/><ClaimOfficialFrameButton frameId="ordinary"/><AvatarFrameSeriesManager initialSeries={[]} frames={frames}/></>)
`
test('real series confirmation and admin configuration under desktop Chromium and mobile WebKit',{skip:process.env.AVATAR_FRAME_SERIES_QA!=='1',timeout:120000},async()=>{
  const fixture=await buildFixtureBundle(entry)
  for(const [engine,provider,width] of [['desktop',chromium,1280],['mobile',webkit,390]] as const){
    const browser=await provider.launch()
    try {
      const context=await browser.newContext({viewport:{width,height:800},colorScheme:engine==='mobile'?'dark':'light'})
      await serveShell(context,await productionCss()+fixture.css)
      const claims:unknown[]=[];const saves:unknown[]=[]
      await context.route('**/api/avatar-frames/*/claim',r=>{claims.push(r.request().postDataJSON());return r.fulfill({json:{created:true}})})
      await context.route('**/api/admin/avatar-frames/series',r=>{
        if(r.request().method()==='POST'){saves.push(r.request().postDataJSON());return r.fulfill({json:{series:{id:'created-series',name:'新系列',version:1}}})}
        return r.fulfill({json:{series:[{id:'created-series',name:'新系列',version:1,Frames:[{id:'a',name:'微信群1',imageUrl:'/avatar.png'}]}]}})
      })
      const page=await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:fixture.js})
      const first=page.getByRole('button',{name:'免费领取',exact:true}).first()
      page.once('dialog',async d=>{assert.match(d.message(),/每个账号只能选择一次/);await d.dismiss()})
      await first.click()
      assert.equal(claims.length,0)
      page.once('dialog',async d=>{assert.match(d.message(),/未来追加款式/);await d.accept()})
      await first.click()
      await page.getByRole('button',{name:'已获得'}).waitFor()
      assert.deepEqual(claims,[{seriesConfirmation:{seriesId:'series-a',version:2}}])
      await page.getByRole('button',{name:'免费领取',exact:true}).click()
      await page.getByRole('button',{name:'已获得'}).last().waitFor()
      assert.deepEqual(claims,[{seriesConfirmation:{seriesId:'series-a',version:2}},{}])
      await page.getByLabel('系列名称').fill('新系列')
      await page.getByLabel('微信群1').check()
      page.once('dialog',async d=>{assert.match(d.message(),/历史多款冲突/);await d.dismiss()})
      await page.getByRole('button',{name:'保存系列'}).click()
      assert.equal(saves.length,0)
      page.once('dialog',async d=>{await d.accept()})
      await page.getByRole('button',{name:'保存系列'}).click()
      await page.getByText('已有款式',{exact:true}).waitFor()
      assert.deepEqual(saves,[{name:'新系列',appendFrameIds:['a']}])
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      await context.close()
    }finally{await browser.close()}
  }
})
