import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const entry=`
import React from 'react'
import {createRoot} from 'react-dom/client'
import {VoiceCommentPlayer} from './components/VoiceCommentPlayer'
const wav=Array.from({length:80},(_,i)=>i===47?210:Math.round(8+18*Math.abs(Math.sin(i*0.43))))
const longer=Array.from({length:80},(_,i)=>Math.round(30+150*Math.abs(Math.sin(i*.22))))
createRoot(document.getElementById('root')).render(<main className="flat-page" style={{padding:18,maxWidth:700,margin:'auto'}}><article style={{border:'1px solid var(--border)',padding:14,background:'var(--surface)',marginBottom:12}}><p style={{margin:0,fontWeight:700,fontSize:14}}>我的评论</p><VoiceCommentPlayer voice={{resourceId:'short-fixture',durationMs:8000,waveform:wav,hasAudibleSignal:true}}/><p style={{margin:'10px 0 0',fontSize:12,color:'var(--primary)'}}>点赞　回复　置顶</p></article><article style={{border:'1px solid var(--border)',padding:14,background:'var(--surface)',marginBottom:12}}><p style={{margin:0,fontWeight:700,fontSize:14}}>语音回复</p><VoiceCommentPlayer voice={{resourceId:'long-fixture',durationMs:45000,waveform:longer,hasAudibleSignal:true}} canReport/><p style={{margin:'10px 0 0',fontSize:12,color:'var(--primary)'}}>点赞　回复</p></article><div style={{width:180}}><VoiceCommentPlayer voice={{resourceId:'nested-fixture',durationMs:60000,waveform:longer,hasAudibleSignal:true}} canReport/></div></main>)
`
test('compact real comment players align, stay accessible and fit narrow nested replies',{skip:process.env.VOICE_COMMENT_PLAYER_QA!=='1',timeout:120_000},async()=>{
 const [bundle,css]=await Promise.all([buildFixtureBundle(entry),productionCss()])
 const out='artifacts/evidence/voice-comment-player-compact';await mkdir(out,{recursive:true})
 for(const engine of [chromium,webkit]){
  const browser=await engine.launch()
  try{for(const width of [320,390,1280])for(const theme of ['day','midnight']){
   const context=await browser.newContext({viewport:{width,height:800},reducedMotion:'reduce'})
   let audioRequests=0
   try{
    await context.route('**/*',r=>r.abort())
    await context.route('http://post-qa.test/',r=>r.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+theme+'"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+bundle.css+'</style><div id="root"></div></html>'}))
    await context.route('http://post-qa.test/api/voice-comment/audio/**',r=>{audioRequests++;return r.abort()})
    const page=await context.newPage();await page.goto('http://post-qa.test/');await page.addScriptTag({content:'globalThis.__name=(value)=>value;'+bundle.js})
    const first=page.locator('[data-resource-id="short-fixture"]')
    await first.getByRole('button',{name:'播放語音'}).waitFor()
    const rows=await page.locator('.voice-comment-strip').evaluateAll(elements=>elements.map(e=>{
     const box=e.getBoundingClientRect(), play=e.querySelector<HTMLElement>('.voice-comment-play')!,time=e.querySelector<HTMLElement>('.voice-comment-time')!,rate=e.querySelector<HTMLElement>('.voice-comment-rate')!,wave=e.querySelector<HTMLElement>('.voice-comment-waveform')!,report=e.querySelector<HTMLElement>('.voice-comment-report')
     const measure=(x:HTMLElement)=>{const b=x.getBoundingClientRect();return {width:b.width,height:b.height,mid:b.y+b.height/2,right:b.right}}
     return {width:box.width,height:box.height,mid:box.y+box.height/2,play:measure(play),time:measure(time),rate:measure(rate),wave:measure(wave),report:report?measure(report):null,radius:parseFloat(getComputedStyle(play).borderTopLeftRadius),bars:wave.querySelectorAll('i').length,overflow:e.scrollWidth-e.clientWidth}
    }))
    for(const row of rows){
     assert.ok(row.height>=32&&row.height<=36,'compact height')
     assert.ok(row.play.width>=28&&row.play.height>=28&&row.rate.width>=28&&row.rate.height>=28,'usable touch targets')
     assert.ok(row.radius>=13,'circle unaffected by flat-page')
     for(const part of [row.play,row.time,row.rate,row.wave,row.report]) if(part)assert.ok(Math.abs(part.mid-row.mid)<=1.5,'unified vertical center')
     assert.ok(row.overflow<=1&&row.wave.width>24,'fits narrow reply')
    }
    assert.ok(rows[0].width<=155&&rows[2].width<=180)
    assert.equal(rows[0].bars,24);assert.equal(audioRequests,0)
    const speed=first.getByRole('button',{name:'倍速 1',exact:true});await speed.click();await first.getByRole('button',{name:'倍速 1.5',exact:true}).click();await first.getByRole('button',{name:'倍速 2',exact:true}).click();assert.equal(await speed.count(),1)
    await first.getByRole('slider',{name:'拖動語音播放進度'}).focus();await first.getByRole('slider',{name:'拖動語音播放進度'}).press('End')
    assert.ok(await first.locator('i.is-played').count()>0);assert.equal(audioRequests,0)
    await first.getByRole('slider',{name:'拖動語音播放進度'}).press('Home')
    const longer=page.locator('[data-resource-id="long-fixture"]')
    await longer.getByRole('button',{name:'舉報語音'}).click();assert.equal(await longer.locator('select').isVisible(),true);await longer.getByRole('button',{name:'取消',exact:true}).click()
    if(width===390)await page.locator('main').screenshot({path:out+'/'+engine.name()+'-'+theme+'.png'})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),true)
   }finally{await context.close()}
  }}finally{await browser.close()}
 }
})
