import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Page } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const enabled = process.env.RX_SIDEBAR_BROWSER_QA === '1'
const baseline = process.env.RX_SIDEBAR_BASELINE === '1'
const evidence = process.env.RX_SIDEBAR_EVIDENCE_DIR
const entry = `
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { DailyPrescriptionDetail } from './components/games/DailyPrescriptionDetail'
createRoot(document.getElementById('root')).render(createElement('main', {
  className:'site-page-main flat-page daily-prescription-page mx-auto max-w-7xl px-4 py-5 sm:px-5'
}, createElement('div', {className:'daily-prescription-page-inner'},
  createElement('a', {className:'daily-prescription-back',href:'/checkin'},'返回每日挂号'),
  createElement(DailyPrescriptionDetail))))
`
const user = {nickname:'布局测试用户',uid:99123,avatarUrl:null}
const draw = {dateKey:'2026-12-27',points:18,totalPoints:123,user,prescriptionCode:'RX-SYNTHETIC-20261227',
  issuedAtBeijing:'2026-12-27 08:00:00',lyric:{text:'合成测试文字，非真实歌曲',songTitle:'测试曲目',albumTitle:null}}
const history = Array.from({length:12}, (_, i) => ({
  ...draw, id:'record-'+i,userId:'synthetic-user',dateKey:'2026-12-'+String(26-i).padStart(2,'0'),
  prescriptionCode:'RX-SYNTHETIC-'+i,points:7+i,rewarded:true,rewardFromLedger:true,
}))
const distribution = {
  dateKey:draw.dateKey, asOf:'2026-12-27T00:00:00Z',total:100,unverified:0,
  ranges:[{min:7,max:13,count:30,percentTenths:300},{min:14,max:20,count:50,percentTenths:500},{min:21,max:27,count:20,percentTenths:200}],
  outside:{count:0,percentTenths:0}
}

async function layout(page:Page) {
  return page.evaluate(() => {
    const element = (selector:string) => document.querySelector<HTMLElement>(selector)!
    const rect = (selector:string) => {
      const r = element(selector).getBoundingClientRect()
      return {x:r.x,y:r.y,right:r.right,bottom:r.bottom,width:r.width,height:r.height}
    }
    const shelf=element('.prescription-shelf')
    return {
      left:rect('.daily-prescription-main'),panel:rect('.daily-prescription-panel'),
      stats:rect('.rx-distribution'),shelf:rect('.prescription-shelf'),
      sidebar:document.querySelector('.daily-prescription-sidebar')?rect('.daily-prescription-sidebar'):null,
      statsRadius:getComputedStyle(element('.rx-distribution')).borderTopLeftRadius,
      shelfRadius:getComputedStyle(shelf).borderTopLeftRadius,
      scrollable:shelf.scrollHeight>shelf.clientHeight+1,
      overflow:document.documentElement.scrollWidth-document.documentElement.clientWidth,
      statsCount:document.querySelectorAll('.rx-distribution').length,
      shelfCount:document.querySelectorAll('.prescription-shelf').length,
      printerCount:document.querySelectorAll('.rx-printer').length,
    }
  })
}

test('real daily prescription sidebar is compact on desktop and remains a single mobile flow', {skip:!enabled,timeout:240_000}, async()=>{
  if (evidence) await mkdir(evidence,{recursive:true})
  const [bundle,css] = await Promise.all([buildFixtureBundle(entry),productionCss()])
  for (const engine of [chromium,webkit]) {
    const browser=await engine.launch()
    try {
      for (const theme of ['day','midnight']) {
        const context=await browser.newContext({viewport:{width:1280,height:800},deviceScaleFactor:1,reducedMotion:'reduce'})
        try {
          await context.addInitScript({content: 'globalThis.__name = target => target;'})
          await context.route('**/*',route=>route.abort())
          await serveShell(context,css+bundle.css)
          const calls={draw:0,distribution:0,history:0,post:0}
          await context.route('http://post-qa.test/api/**',route=>{
            const url=new URL(route.request().url())
            if (route.request().method()!=='GET') {calls.post++;return route.fulfill({status:500,json:{ok:false}})}
            if (url.pathname==='/api/entertainment/daily-draw') {
              calls.draw++
              return route.fulfill({json:{ok:true,data:{hasDrawn:true,remainingCount:0,totalPoints:draw.totalPoints,draw}}})
            }
            if (url.pathname==='/api/profile/prescription-theme') return route.fulfill({json:{theme:'CLASSIC'}})
            if (url.pathname==='/api/entertainment/daily-draw/distribution') {
              calls.distribution++
              return route.fulfill({json:{ok:true,data:distribution}})
            }
            if (url.pathname==='/api/entertainment/daily-draw/history') {
              calls.history++
              const page=Number(url.searchParams.get('page')||1)
              return route.fulfill({json:{ok:true,data:{records:history.slice((page-1)*6,page*6),pagination:{page,pageSize:6,total:12,totalPages:2,hasPrevious:page>1,hasNext:page<2}}}})
            }
            return route.fulfill({status:404,json:{ok:false}})
          })
          const page=await context.newPage()
          await page.goto('http://post-qa.test/')
          await page.evaluate(value=>{document.documentElement.dataset.theme=value},theme)
          assert.equal(await page.locator('html').getAttribute('data-theme'),theme)
          await page.addScriptTag({content:bundle.js})
          await page.locator('.rx-printer[data-printer-phase=completed]').waitFor()
          await page.getByText('50.0%',{exact:true}).waitFor()
          await page.locator('[data-prescription-shelf-item]').first().waitFor()
          await page.locator('.prescription-shelf .prescription-artwork-canvas.is-ready').first().waitFor()
          assert.equal(calls.draw,1)
          assert.equal(calls.distribution,1)
          assert.equal(calls.history,1)
          for (const width of [1024,1280,1920,320,390]) {
            await page.setViewportSize({width,height:width<768?844:800})
            await page.evaluate(()=>window.scrollTo(0,0))
            await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
            const g=await layout(page)
            assert.equal(g.statsCount,1);assert.equal(g.shelfCount,1);assert.equal(g.printerCount,1)
            assert.equal(g.overflow,0,engine.name()+' '+theme+' '+width)
            if (evidence) await page.screenshot({path:join(evidence,`${baseline?'before':'after'}-${engine.name()}-${theme}-${width}.png`)})
            if (baseline) continue
            if (width>=1024) {
              assert.ok(g.sidebar)
              assert.ok(g.stats.x>=g.left.right-1,'distribution belongs to right column')
              assert.ok(Math.abs(g.stats.x-g.shelf.x)<=1)
              assert.ok(Math.abs(g.stats.width-g.shelf.width)<=1)
              assert.ok(Math.abs(g.stats.y-g.left.y)<=1)
              assert.ok(g.shelf.y-g.stats.bottom>=8 && g.shelf.y-g.stats.bottom<=18)
              assert.equal(g.statsRadius,'0px');assert.equal(g.shelfRadius,'0px')
              assert.ok(g.sidebar.height<=768+2,'bounded sidebar owns its scroll')
              assert.ok(g.left.height<=g.panel.height+1,'history may not stretch printer')
            } else {
              assert.ok(g.stats.y>=g.panel.bottom-1,'mobile stats below printer')
              assert.ok(g.shelf.y>=g.stats.bottom-1,'mobile shelf below stats')
              assert.equal(await page.locator('.prescription-shelf').evaluate(el=>getComputedStyle(el).overflowY),'visible')
              assert.equal(g.statsRadius,'2px','keep mobile stats original flat-page appearance')
            }
          }
          if (baseline) continue
          await page.setViewportSize({width:1280,height:640})
          await page.evaluate(()=>window.scrollTo(0,0))
          const initial=await layout(page)
          await page.locator('[data-prescription-shelf-more]').click()
          await page.waitForFunction(()=>document.querySelectorAll('[data-prescription-shelf-item]').length===12)
          assert.equal(calls.history,2)
          const shelf=page.locator('.prescription-shelf')
          await shelf.evaluate(el=>{el.scrollTop=el.scrollHeight})
          assert.ok(await shelf.evaluate(el=>el.scrollTop>0),'history scrolls independently after loading more')
          const extended=await layout(page)
          assert.ok(Math.abs(initial.panel.height-extended.panel.height)<=1,'long history does not stretch left column')
          assert.ok(Math.abs(extended.stats.width-extended.shelf.width)<=1)
          await page.locator('[data-prescription-shelf-item]').first().click()
          await page.locator('[data-prescription-shelf-detail]').waitFor()
          await page.getByRole('button',{name:'关闭历史处方'}).click()
          await page.locator('[data-prescription-shelf-detail]').waitFor({state:'detached'})
          const before=await layout(page)
          await page.getByRole('button',{name:'重新打印'}).click()
          await page.locator('.rx-printer[data-printer-phase=completed]').waitFor()
          const after=await layout(page)
          assert.ok(Math.abs(before.stats.x-after.stats.x)<=1)
          assert.ok(Math.abs(before.stats.width-after.stats.width)<=1)
          assert.equal(calls.post,0)
          assert.equal(calls.distribution,1)
          assert.equal(calls.history,2)
        }finally{await context.close()}
      }
    }finally{await browser.close()}
  }
})

test('claim refreshes the single distribution and history only after the real printer completes', {skip:!enabled||baseline,timeout:100_000}, async()=>{
  const [bundle,css] = await Promise.all([buildFixtureBundle(entry),productionCss()])
  for (const engine of [chromium,webkit]) {
    const browser=await engine.launch()
    try {
      const context=await browser.newContext({viewport:{width:1280,height:840},deviceScaleFactor:1,reducedMotion:'no-preference'})
      try {
        await context.addInitScript({content:'globalThis.__name = target => target;'})
        await context.route('**/*',route=>route.abort())
        await serveShell(context,css+bundle.css)
        let claimed=false
        const calls={claim:0,distribution:0,history:0}
        await context.route('http://post-qa.test/api/**',route=>{
          const path=new URL(route.request().url()).pathname
          if(path==='/api/entertainment/daily-draw'){
            if(route.request().method()==='POST'){
              calls.claim++;claimed=true
              return route.fulfill({json:{ok:true,data:{created:true,draw,hasDrawn:true,remainingCount:0}}})
            }
            return route.fulfill({json:{ok:true,data:{hasDrawn:false,remainingCount:1,totalPoints:105,draw:null}}})
          }
          if(path==='/api/profile/prescription-theme') return route.fulfill({json:{theme:'CLASSIC'}})
          if(path==='/api/entertainment/daily-draw/distribution'){
            calls.distribution++
            return route.fulfill({json:{ok:true,data:claimed?{...distribution,total:101}:distribution}})
          }
          if(path==='/api/entertainment/daily-draw/history'){
            calls.history++
            const records=claimed?[{...draw,id:'today',userId:'synthetic-user',rewarded:true,rewardFromLedger:true},...history.slice(0,5)]:history.slice(0,6)
            return route.fulfill({json:{ok:true,data:{records,pagination:{page:1,pageSize:6,total:claimed?13:12,totalPages:3,hasPrevious:false,hasNext:true}}}})
          }
          return route.fulfill({status:404,json:{ok:false}})
        })
        const page=await context.newPage()
        await page.goto('http://post-qa.test/')
        await page.evaluate(()=>{document.documentElement.dataset.theme='midnight'})
        await page.addScriptTag({content:bundle.js})
        await page.getByText('50.0%',{exact:true}).waitFor()
        await page.locator('[data-prescription-shelf-item]').first().waitFor()
        const initial=await layout(page)
        assert.deepEqual(calls,{claim:0,distribution:1,history:1})
        await page.getByRole('button',{name:'领取今日处方',exact:true}).click()
        await page.locator('.rx-printer[data-printer-phase=printing]').waitFor()
        const printing=await layout(page)
        assert.equal(printing.statsCount,1)
        assert.equal(printing.shelfCount,1)
        assert.ok(Math.abs(initial.stats.x-printing.stats.x)<=1)
        assert.ok(Math.abs(initial.stats.width-printing.stats.width)<=1)
        assert.deepEqual(calls,{claim:1,distribution:1,history:1})
        assert.equal(await page.locator('[data-prescription-shelf-item="2026-12-27"]').count(),0)
        await page.locator('.rx-printer[data-printer-phase=completed]').waitFor()
        await page.locator('[data-prescription-shelf-item="2026-12-27"]').waitFor()
        await page.getByText('101 人已领取').waitFor()
        const completed=await layout(page)
        assert.equal(completed.statsCount,1)
        assert.equal(completed.shelfCount,1)
        assert.ok(Math.abs(initial.stats.x-completed.stats.x)<=1)
        assert.ok(Math.abs(initial.stats.width-completed.stats.width)<=1)
        assert.deepEqual(calls,{claim:1,distribution:2,history:2})
      }finally{await context.close()}
    }finally{await browser.close()}
  }
})
