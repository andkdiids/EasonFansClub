import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { chromium, webkit } from 'playwright'
import { createDailyPrescriptionDistributionReader, summarizeDailyPrescriptionDistribution } from '../lib/daily-prescription-distribution'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const date=new Date('2026-12-26T08:00:00Z')
const counts={totalDraws:5,low:1,middle:1,high:1,outside:1}
test('actual paid denominator includes special out-of-range amounts and explicitly excludes unverified rows',()=>{
  const data=summarizeDailyPrescriptionDistribution('2026-12-26',date,counts)
  assert.equal(data.total,4)
  assert.equal(data.unverified,1)
  assert.deepEqual(data.ranges.map(({min,max,count,percentTenths})=>[min,max,count,percentTenths]),[[7,13,1,250],[14,20,1,250],[21,27,1,250]])
  assert.deepEqual(data.outside,{count:1,percentTenths:250})
  const thirds=summarizeDailyPrescriptionDistribution('2026-12-26',date,{...counts,totalDraws:3,outside:0})
  assert.deepEqual(thirds.ranges.map(r=>r.percentTenths),[334,333,333])
  assert.equal(thirds.ranges.reduce((s,r)=>s+r.percentTenths,0)+thirds.outside.percentTenths,1000)
  const empty=summarizeDailyPrescriptionDistribution('2026-12-26',date,{totalDraws:0,low:0,middle:0,high:0,outside:0})
  assert.equal(empty.total,0)
  assert.equal(empty.ranges.reduce((s,r)=>s+r.percentTenths,0),0)
  assert.throws(()=>summarizeDailyPrescriptionDistribution('2026-12-26',date,{...counts,totalDraws:2}))
})
test('same-day requests singleflight, midnight never returns stale day, failed read is backed off',async()=>{
  let now=new Date('2026-12-26T15:59:59Z')
  const calls:string[]=[]
  let resolveRead!:()=>void
  let gate=new Promise<void>(done=>{resolveRead=done})
  let fail=false
  const reader=createDailyPrescriptionDistributionReader(async key=>{calls.push(key);await gate;if(fail)throw Error('fixture');return counts},()=>now,60_000)
  const pending=Array.from({length:100},()=>reader())
  await Promise.resolve()
  assert.deepEqual(calls,['2026-12-26'])
  now=new Date('2026-12-26T16:00:01Z')
  await assert.rejects(reader(),/BUSY/)
  resolveRead()
  assert.equal((await pending[0]).dateKey,'2026-12-26')
  assert.equal(new Set(await Promise.all(pending)).size,1)
  assert.equal((await reader()).dateKey,'2026-12-27')
  assert.equal((await reader()).dateKey,'2026-12-27')
  assert.deepEqual(calls,['2026-12-26','2026-12-27'])
  now=new Date(now.getTime()+61_000)
  fail=true
  await assert.rejects(reader(),/fixture/)
  await assert.rejects(reader(),/BUSY/)
  assert.equal(calls.length,3)
  now=new Date(now.getTime()+6000)
  fail=false
  gate=Promise.resolve()
  assert.equal((await reader()).dateKey,'2026-12-27')
  assert.equal(calls.length,4)
})
test('only authenticated stats GET is independent of the daily claim and check-in status',()=>{
  const route=readFileSync('app/api/entertainment/daily-draw/distribution/route.ts','utf8')
  assert.match(route,/await requireRequestUser\(request\)/)
  assert.match(route,/if\(!guard\.user\)return/)
  assert.match(route,/export async function GET/)
  assert.doesNotMatch(route,/export async function POST|issueEntertainmentDailyDraw|awardRegistrationFee/)
  const original=readFileSync('app/api/entertainment/daily-draw/route.ts','utf8')
  assert.doesNotMatch(original,/getDailyPrescriptionDistribution/)
  const screen=readFileSync('components/games/DailyPrescriptionDetail.tsx','utf8')
  assert.match(screen,/<DailyPrescriptionDistribution refreshKey=\{shelfVersion\}/)
})
test('small distribution displays true percentages, outside note, empty and unavailable independently', {skip:process.env.PRESCRIPTION_DISTRIBUTION_BROWSER_QA!=='1',timeout:60000},async()=>{
  const bundle=await buildFixtureBundle(`
    import {createRoot} from 'react-dom/client'
    import {DailyPrescriptionDistribution} from './components/games/DailyPrescriptionDistribution'
    createRoot(document.getElementById('root')).render(<DailyPrescriptionDistribution refreshKey={0}/>)
  `)
  const css=await productionCss()
  const data=summarizeDailyPrescriptionDistribution('2026-12-26',date,counts)
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
      for(const theme of ['day','midnight']){
        const context=await browser.newContext({viewport:{width:engine===chromium?1280:390,height:844}})
        try{
          await serveShell(context,css+bundle.css)
          let mode='paid'
          await context.route('**/api/entertainment/daily-draw/distribution',route=>mode==='error'?route.fulfill({status:503,json:{ok:false}}):route.fulfill({json:{ok:true,data:mode==='paid'?data:summarizeDailyPrescriptionDistribution('2026-12-26',date,{totalDraws:0,low:0,middle:0,high:0,outside:0})}}))
          const page=await context.newPage()
          async function mount(){await page.goto('http://post-qa.test/');await page.evaluate(t=>document.documentElement.dataset.theme=t,theme);await page.addScriptTag({content:'window.__name = fn => fn'});await page.addScriptTag({content:bundle.js})}
          await mount()
          await page.getByText('4 人已领取').waitFor()
          assert.equal(await page.locator('.rx-distribution-cell strong').allTextContents().then(a=>a.join(',')),'25.0%,25.0%,25.0%')
          await page.getByText(/常规区间外：1 人/).waitFor()
          await page.getByText(/另有 1 条领取记录未确认到账/).waitFor()
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
          mode='empty';await mount()
          await page.getByText('今日暂无确认到账记录').waitFor()
          assert.deepEqual(await page.locator('.rx-distribution-cell strong').allTextContents(),['—','—','—'])
          mode='error';await mount()
          await page.getByText('统计暂不可用，不影响领取处方').waitFor()
          console.info('PRESCRIPTION_DISTRIBUTION_REAL_BROWSER',engine.name(),theme)
        }finally{await context.close()}
      }
    }finally{await browser.close()}
  }
})
