import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Browser } from 'playwright'

const requireLocal = createRequire(join(process.cwd(), 'package.json'))
const qa = process.env.ANGEL_GIFT_BROWSER_QA === '1'
const evidence = process.env.ANGEL_GIFT_QA_OUTPUT
const origin = 'http://localhost:56327'
const publicBadge = { id:'public', name:'测试勋章', imageUrl:'/badge.svg', rarity:'RARE', obtainedAt:null, locked:false }
const campaign = {
  id:'round', title:'隔离环境 · 星夜药柜', subtitle:'暖光礼盒', description:'真实浏览器测试，不涉及生产资产。', status:'ACTIVE',
  drawCost:7, dailyDrawLimit:12, totalDrawLimit:30, prizePoolValid:true, startsAt:null, endsAt:'2030-12-30T12:00:00.000Z',
  duplicateRecycleEnabled:false, probabilityPublic:true,
  collection:{collectionComplete:false},
  cabinet:[publicBadge,{...publicBadge,id:'hidden',name:'未公开的勋章',imageUrl:'/must-not-load.svg',locked:true}],
  prizes:[{id:'prize',name:'测试勋章',probability:50,badge:publicBadge},{id:'points',name:'挂号费',probability:50}],
}
const upcomingCampaign={...campaign,id:'scheduled-round',title:'Recording Sessions II',startsAt:'2027-01-01T04:00:00.000Z',description:'不应显示的预告简介',visualUrl:'/upcoming-must-not-load.svg',status:'SCHEDULED'}
const baseline = {campaign,upcomingCampaign,campaignOptions:[{...campaign,availability:'AVAILABLE',remainingDraws:12}],isAuthenticated:true,
  user:{id:'test-account',balance:100,todayCount:0,totalCount:0},history:[],historyHasMore:true,
  duplicate:{total:0,required:null,byBadge:[],recyclableCount:0,recyclableTypeCount:0,recyclableReward:0}}
const archiveFixture={...baseline,campaign:{...campaign,duplicateRecycleEnabled:true,collection:{collectionComplete:true,visibleBadges:[
  {id:'public',isOwned:true,isHidden:false,visibility:'PUBLIC'},
  {id:'public-two',isOwned:false,isHidden:false,visibility:'PUBLIC'},
  {id:'hidden-earned',isOwned:true,isHidden:true,visibility:'SECRET'},
  {id:'collection-reward',isOwned:true,isHidden:true,isReward:true,visibility:'PUBLIC'},
]}},duplicate:{total:1,required:3,recyclableCount:0,recyclableTypeCount:0,recyclableReward:0,byBadge:[{badgeId:'public',badgeName:'本期勋章',quantity:1,imageUrl:null}]},duplicateArchive:[
  {campaignId:'old-round',title:'历期药柜',total:5,required:2,recycleEnabled:true,unavailableReason:null,recyclableCount:4,recyclableReward:26,recyclableTypeCount:1,byBadge:[{badgeId:'old-badge',badgeName:'历期勋章',quantity:5,imageUrl:null}]},
  {campaignId:'closed-round',title:'回收已结束期',total:3,required:null,recycleEnabled:false,unavailableReason:'主题结束后不再回收余药',recyclableCount:0,recyclableReward:0,recyclableTypeCount:0,byBadge:[{badgeId:'closed-badge',badgeName:'已截止勋章',quantity:3,imageUrl:null}]},
]}
const cabinetFixture = (owned:number, hidden:boolean) => ({...baseline,campaign:{...campaign,collection:{collectionComplete:owned===9&&hidden,visibleBadges:[
  ...Array.from({length:9},(_,i)=>({id:'public-'+i,isOwned:i<owned,isHidden:false,visibility:'PUBLIC'})),
  ...(hidden?[{id:'hidden-earned-private',isOwned:true,isHidden:true,visibility:'SECRET'}]:[]),
  ...(owned===9&&hidden?[{id:'collection-reward',isOwned:true,isHidden:true,isReward:true,visibility:'SECRET'}]:[]),
]}}})
const cabinetFixtures = { empty:cabinetFixture(0,false), 'public-complete':cabinetFixture(9,false), 'hidden-partial':cabinetFixture(5,true), 'hidden-complete':cabinetFixture(9,true) }
const secondRound={...campaign,id:'round-two',title:'隔离环境 · 第二主题'}
const thirdRound={...campaign,id:'round-three',title:'隔离环境 · 第三主题'}
const altOptions=[...baseline.campaignOptions,{...secondRound,availability:'AVAILABLE'},{...thirdRound,availability:'AVAILABLE'}]
const when = '2026-12-05T04:00:00.000Z'
type Bundle = { js:string; css:string }
async function loadBundle(base?:string):Promise<Bundle>{
  const old = base ? execFileSync('git',['show',base+':components/AngelGiftClient.tsx'],{encoding:'utf8'}) : null
  const oldStage = old?.includes("@/components/AngelGiftStage'") && base ? execFileSync('git',['show',base+':components/AngelGiftStage.tsx'],{encoding:'utf8'}) : null
  const esbuild = createRequire(requireLocal.resolve('tsx/package.json'))('esbuild') as {
    build(options:Record<string,unknown>):Promise<{outputFiles:{path:string;text:string}[]}>
  }
  const crowded={...baseline,campaign:{...campaign,cabinet:[...campaign.cabinet,...Array.from({length:16},(_,i)=>({...publicBadge,id:'extra-'+i,name:'测试款 '+(i+1)}))]}}
  const target=resolve('components/AngelGiftClient.tsx')
  const result=await esbuild.build({
    stdin:{contents:"import React from 'react'; import { createRoot } from 'react-dom/client'; import { AngelGiftClient } from './components/AngelGiftClient'; createRoot(document.getElementById('root')).render(<AngelGiftClient initialData={location.search.includes('cabinet=')?("+JSON.stringify(cabinetFixtures)+")[new URLSearchParams(location.search).get('cabinet')]:location.search.includes('archive')?"+JSON.stringify(archiveFixture)+":location.search.includes('crowded')?"+JSON.stringify(crowded)+":location.search.includes('multi')?"+JSON.stringify({...baseline,campaignOptions:altOptions})+":"+JSON.stringify(baseline)+"} />);",resolveDir:process.cwd(),loader:'tsx'},
    write:false,bundle:true,platform:'browser',outdir:'fixture-out',jsx:'automatic',external:['/badge-foil/*','/fonts/*'],
    loader:{'.css':'local-css'},define:{'process.env.NODE_ENV':'"production"'},
    alias:{'@':process.cwd(),'next/link':'./tests/fixtures/memoir-browser-link.tsx','next/image':'./tests/fixtures/memoir-browser-image.tsx'},
    banner:{js:'var process = { env: {} };'},
    plugins:old?[{name:'before',setup(b:{
      onLoad(options:{filter:RegExp;namespace?:string},handler:(args:{path:string})=>unknown):void
      onResolve(options:{filter:RegExp},handler:(args:{path:string})=>unknown):void
    }){
      b.onLoad({filter:/AngelGiftClient\.tsx$/},args=>args.path===target?{contents:old,loader:'tsx',resolveDir:join(process.cwd(),'components')}:null)
      if (oldStage) {
        b.onResolve({filter:/^@\/components\/AngelGiftStage$/},()=>({path:'AngelGiftStage.tsx',namespace:'old-stage'}))
        b.onLoad({filter:/.*/,namespace:'old-stage'},()=>({contents:oldStage,loader:'tsx',resolveDir:join(process.cwd(),'components')}))
      }
    }}]:[],
  })
  return {js:result.outputFiles.find(x=>x.path.endsWith('.js'))!.text,css:result.outputFiles.find(x=>x.path.endsWith('.css'))?.text??''}
}
async function loadCss(){
  const postcss:typeof import('postcss').default=requireLocal('postcss')
  const tailwind=requireLocal('tailwindcss') as typeof import('tailwindcss')
  return (await postcss([tailwind({...requireLocal('./tailwind.config.ts').default,content:['./components/AngelGiftClient.tsx','./components/BadgeMuseumPreview.tsx']})])
    .process(await readFile('app/globals.css','utf8'),{from:'app/globals.css'})).css
}
test('Angel Gift real browser: geometry, server gated reveal, explicit replay and protected cabinet',{skip:!qa,timeout:480000},async()=>{
  const current=await loadBundle(), css=await loadCss()
  const sha=process.env.ANGEL_GIFT_BASE_SHA
  if(sha)assert.match(sha,/^[0-9a-f]{40}$/)
  const before=sha?await loadBundle(sha):null
  if(evidence)await mkdir(evidence,{recursive:true})
  const measurements:unknown[]=[]
  const setup=async (browser:Browser,width:number,dark:boolean,config:{bundle?:Bundle; reduced?:boolean; record?:boolean; dropFirst?:boolean; prizeType?:'POINTS'|'BADGE'}={})=>{
    const bundle=config.bundle??current
    const context=await browser.newContext({viewport:{width,height:820},reducedMotion:config.reduced?'reduce':'no-preference',
       colorScheme:dark?'dark':'light',...(evidence&&config.record?{recordVideo:{dir:evidence,size:{width,height:820}}}:{})})
    const requests:string[]=[], page=await context.newPage()
    page.setDefaultTimeout(9500)
    let posted=0, release=()=>{}
    const wait=new Promise<void>(r=>{release=r})
    await context.route(origin+'/**',async route=>{
      const path=new URL(route.request().url()).pathname
      if(path==='/app.js')return route.fulfill({contentType:'application/javascript',body:bundle.js})
      if(path==='/app.css')return route.fulfill({contentType:'text/css',body:css+'\n'+bundle.css})
      if(path.endsWith('.svg')){
        requests.push(path)
        return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"><path fill="#dcaa6b" d="M45 4 78 17 85 59 45 85 11 63 6 21Z"/><circle fill="#574834" cx="45" cy="45" r="23"/><text fill="#f1e4c3" x="38" y="51">E</text></svg>'})
      }
      if(path==='/api/angel-gift/draw-result')return route.fulfill({status:404,json:{ok:false,code:'DRAW_RESULT_PENDING'}})
      if(path==='/api/angel-gift/history')return route.fulfill({json:{ok:true,data:{items:[{kind:'DRAW',id:'paging-fixture',createdAt:when,drawCost:7,result:'较早的验收记录'}],hasMore:false}}})
      if(path==='/api/angel-gift'&&route.request().method()==='GET')return route.fulfill({json:{ok:true,data:{...baseline,campaign:secondRound,campaignOptions:altOptions}}})
      if(path==='/api/angel-gift'&&route.request().method()==='POST'){
        posted++
        const request=route.request().postDataJSON()
        requests.push(request.idempotencyKey)
        await wait
        if(config.dropFirst&&posted===1)return route.abort('failed')
        const points=config.prizeType!=='BADGE'
        const result={id:'draw-1',campaignId:campaign.id,drawCost:7,prizeType:points?'POINTS':'BADGE',prizeName:points?'挂号费':'测试勋章',rewardAmount:points?13:null,drawAt:when,balanceAfter:points?106:93,badge:points?null:publicBadge,isNewBadge:!points}
        return route.fulfill({json:{ok:true,data:{draw:result,draws:[result],page:{...baseline,user:{...baseline.user,balance:result.balanceAfter,todayCount:1,totalCount:1},history:[{kind:'DRAW',id:result.id,createdAt:when,drawCost:7,result:result.prizeName}]}}}})
      }
      return route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="'+(dark?'midnight':'light')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main class="angel-gift-page-shell"><div id="root"></div></main><script defer src="/app.js"></script></body></html>'})
    })
    await page.goto(origin)
    await page.getByRole('heading',{name:'天使的礼物',exact:true}).waitFor()
    return {page,context,requests,release,postCount:()=>posted}
  }
  for(const [name, engine] of [['chromium',chromium],['webkit',webkit]] as const){
    const browser=await engine.launch()
    try{
      for(const width of name==='chromium'?[360,390,414,768,1024,1280,1366,1440,1920]:[390,1280])for(const dark of [false,true]){
        const view=await setup(browser,width,dark)
        assert.equal(await view.page.evaluate(()=>document.documentElement.scrollWidth),width)
        const themeCard = view.page.locator('.angel-gift-campaign-card').first()
        assert.doesNotMatch(await themeCard.innerText(), /可参与|最多可抽|每次|当前主题/)
        const descriptionBox = await themeCard.locator('.angel-gift-campaign-description').boundingBox()
        const dateBox = await themeCard.locator('.angel-gift-campaign-card-topline time').boundingBox()
        const statusBox = await themeCard.locator('.angel-gift-campaign-status').boundingBox()
        assert.ok(descriptionBox && dateBox && statusBox && dateBox.x > statusBox.x + statusBox.width && dateBox.y < descriptionBox.y)
        const upcoming = view.page.getByRole('region',{name:'Recording Sessions II'})
        const upcomingBox=await upcoming.boundingBox()
        const cardBox=await themeCard.boundingBox()
        assert.ok(upcomingBox && cardBox && upcomingBox.y >= cardBox.y + cardBox.height && upcomingBox.height <= 62)
        assert.equal(await upcoming.locator('time').getAttribute('datetime'),upcomingCampaign.startsAt)
        assert.equal(await upcoming.locator('img, p, button, a').count(),0)
        assert.equal(view.requests.includes('/upcoming-must-not-load.svg'),false)
        assert.equal(await themeCard.getAttribute('aria-pressed'),'true')
        const visible = await view.page.locator('.angel-gift-page').innerText()
        assert.doesNotMatch(visible, /\b(?:Rx|Current prescriptions|Prescription Index|Angel's Gift)\b/i)
        const titleBox = await view.page.getByRole('heading',{name:'天使的礼物',exact:true}).evaluate(el => {
          const range=document.createRange()
          range.selectNodeContents(el)
          const {x,width}=range.getBoundingClientRect()
          return {x,width}
        })
        const container = await view.page.locator('.angel-gift-page').boundingBox()
        assert.ok(titleBox && container && Math.abs(titleBox.x + titleBox.width/2 - container.x - container.width/2)<2)
        assert.equal(await view.page.locator('.angel-gift-heading').getByText('当前挂号费').count(),0)
        assert.equal(await view.page.locator('.angel-gift-panel-heading .angel-gift-label').count(),0)
        assert.doesNotMatch(visible, /暖光礼盒|有些药，不写在处方上|本期参与规则/)
        assert.equal(await view.page.getByRole('list',{name:'公开概率'}).count(),0,'the player page no longer shows odds, even when admin marks them public')
        assert.doesNotMatch(visible,/概率|已收藏|本期处方索引/)
        assert.ok(await view.page.locator('[data-cd-disc]').count()>0,'the rack and cabinet render genuine disc surfaces')
        assert.ok((await view.page.getByRole('button',{name:'执药 1 次'}).boundingBox())!.width>40)
        const stage=await view.page.locator('[data-stage]').boundingBox()
        assert.ok(stage && stage.height>=240 && stage.height<=350)
        const giftBox = view.page.getByRole('region',{name:'E院药房'})
        const skipBox = await giftBox.getByText('跳过动画',{exact:true}).boundingBox()
        const feeBox = await giftBox.getByText(/每次消耗/).boundingBox()
        assert.ok(skipBox && feeBox && skipBox.x < feeBox.x && Math.abs(skipBox.y+skipBox.height/2-feeBox.y-feeBox.height/2)<2)
        const giftBounds=await giftBox.boundingBox()
        const actions=await giftBox.locator('.angel-gift-draw-actions').boundingBox()
        const balance=await giftBox.getByText(/当前挂号费/).boundingBox()
        assert.ok(giftBounds && actions && skipBox && balance && actions.x-giftBounds.x>=20 && skipBox.x-giftBounds.x>=20 && giftBounds.x+giftBounds.width-balance.x-balance.width>=20)
        measurements.push({name,width,dark,stage,overflow:false})
        if(evidence)await view.page.screenshot({path:join(evidence,'after-'+name+'-'+width+'-'+Number(dark)+'.png'),fullPage:true})
        await view.context.close()
        if(before&&evidence&&name==='chromium'&&[390,1280].includes(width)){
          const old=await setup(browser,width,dark,{bundle:before})
          await old.page.screenshot({path:join(evidence,'before-'+width+'-'+Number(dark)+'.png'),fullPage:true})
          await old.context.close()
        }
      }
      const multi=await setup(browser,name==='webkit'?390:1280,false)
      await multi.page.goto(origin+'/?multi')
      const cards=multi.page.locator('.angel-gift-campaign-card')
      await cards.nth(2).waitFor()
      const [left,right]=await Promise.all([cards.nth(0).boundingBox(),cards.nth(1).boundingBox()])
      assert.ok(left && right && Math.abs(left.y-right.y)<2 && right.x>=left.x+left.width && right.x+right.width<=(name==='webkit'?390:1280))
      assert.equal(await multi.page.evaluate(()=>document.documentElement.scrollWidth),name==='webkit'?390:1280)
      await cards.nth(1).click()
      await multi.page.waitForFunction(()=>document.querySelectorAll('.angel-gift-campaign-card')[1]?.getAttribute('aria-pressed')==='true')
      if(evidence)await multi.page.screenshot({path:join(evidence,'multi-'+name+'.png')})
      await multi.context.close()

      const crowded = await setup(browser, name==='webkit' ? 390 : 1280, false)
      await crowded.page.goto(origin+'/?crowded')
      const stageBox = await crowded.page.getByRole('region',{name:'E院药房'}).boundingBox()
      const cabinetBox = await crowded.page.getByRole('region',{name:'本期药柜'}).boundingBox()
      assert.ok(stageBox && cabinetBox && Math.abs(stageBox.x-cabinetBox.x)<2 && Math.abs(stageBox.width-cabinetBox.width)<2 && cabinetBox.y>=stageBox.y+stageBox.height)
      const cabinet = crowded.page.getByRole('region',{name:'本期药柜'})
      const firstRowCount = await cabinet.locator('[data-cd-shelf-row]').first().locator('[data-cabinet-cd]').count()
      assert.equal(await cabinet.locator('[data-cabinet-cd]').count(),18)
      assert.ok(name==='webkit'?firstRowCount===3:firstRowCount>=4&&firstRowCount<=8)
      if(evidence)await crowded.page.screenshot({path:join(evidence,'crowded-'+name+'.png'),fullPage:true})
      await crowded.context.close()

      const view=await setup(browser,name==='webkit'?390:1280,name==='webkit',{record:true,prizeType:name==='webkit'?'BADGE':'POINTS'})
      const {page}=view
      await page.getByRole('button',{name:'加载更多记录'}).click()
      await page.getByText('较早的验收记录').waitFor()
      await page.getByRole('button',{name:'查看测试勋章勋章卡',exact:true}).click()
      const floating = page.getByRole('dialog',{name:'测试勋章勋章收藏卡'})
      await floating.locator('canvas').first().waitFor({state:'attached'})
      assert.equal(await floating.getByRole('heading').count(),0)
      assert.deepEqual(await floating.evaluate(el => {
        const css=getComputedStyle(el)
        return [css.backgroundColor,css.borderTopWidth,css.boxShadow]
      }),['rgba(0, 0, 0, 0)','0px','none'])
      if(evidence)await page.screenshot({path:join(evidence,'floating-card-'+name+'.png')})
      assert.ok(!view.requests.includes('/must-not-load.svg'))
      await page.keyboard.press('Escape')
      await page.getByRole('dialog').waitFor({state:'hidden'})
      await page.getByRole('button',{name:'执药 1 次'}).dblclick()
      await page.getByText('正在确认执药结果',{exact:true}).waitFor()
      assert.equal(view.postCount(),1)
      assert.equal(await page.getByRole('alert').count(),0)
      assert.equal(await page.getByRole('dialog').count(),0)
      assert.equal(await page.locator('[data-stage=REWARD_EJECTING]').count(),0)
      const discStage = page.getByRole('region',{name:'天使的礼物 CD 收藏架'})
      await discStage.scrollIntoViewIfNeeded()
      await discStage.evaluate((element) => {
        const phases = new Set<string>()
        new MutationObserver(() => {
          const phase = element.getAttribute('data-stage')
          const bounds = element.getBoundingClientRect()
          if (phase && bounds.height > 0 && bounds.bottom > 0 && bounds.top < window.innerHeight) {
            phases.add(phase)
            element.setAttribute('data-qa-phases', [...phases].join(' '))
          }
        }).observe(element,{attributes:true,attributeFilter:['data-stage']})
      })
      view.release()
      // The short stages can pass between WebKit locator actionability polls.
      // Verify real, visible stage transitions with a native observer installed before the receipt.
      await page.waitForFunction(() => document.querySelector('[data-qa-phases~="OPENING"]') !== null)
      if(evidence)await page.screenshot({path:join(evidence,'opening-'+name+'.png')})
      await page.waitForFunction(() => document.querySelector('[data-qa-phases~="REWARD_EJECTING"]') !== null)
      if(evidence)await page.screenshot({path:join(evidence,'reveal-'+name+'.png')})
      await page.getByRole('dialog').waitFor()
      await page.getByRole('button',{name:'关闭结果'}).click()
      await page.getByRole('dialog').waitFor({state:'hidden'})
      assert.equal(view.postCount(),1)
      const video=page.video()
      await view.context.close()
      if(evidence&&video)await video.saveAs(join(evidence,'full-'+name+'.webm'))

      const lost=await setup(browser,390,false,{dropFirst:true,reduced:true,record:name==='chromium'})
      await lost.page.getByRole('button',{name:'执药 1 次'}).click()
      lost.release()
      await lost.page.getByRole('alert').getByText(/抽奖结果尚未确认/).waitFor()
      if(evidence)await lost.page.screenshot({path:join(evidence,'uncertain-'+name+'.png')})
      await lost.page.reload()
      await lost.page.getByRole('button',{name:'恢复上次结果'}).click()
      await lost.page.getByRole('dialog').waitFor()
      const ids=lost.requests.filter(x=>x.startsWith('draw-'))
      assert.equal(ids.length,2)
      assert.equal(ids[0],ids[1])
      assert.equal(await lost.page.locator('[data-stage=OPENING]').count(),0)
      const lostVideo=lost.page.video()
      await lost.context.close()
      if(evidence&&lostVideo)await lostVideo.saveAs(join(evidence,'recovery-'+name+'.webm'))

      if(name==='chromium'){
        const race=await setup(browser,390,false)
        const second=await race.context.newPage()
        await second.goto(origin)
        await race.page.getByRole('button',{name:'执药 1 次'}).click()
        await race.page.getByText('正在确认执药结果',{exact:true}).waitFor()
        await second.getByRole('button',{name:'恢复上次结果'}).click()
        await second.getByRole('alert').getByText(/另一个窗口/).waitFor()
        assert.equal(race.postCount(),1)
        race.release()
        await race.page.getByRole('dialog').waitFor()
        await second.getByRole('button',{name:'恢复上次结果'}).click()
        await second.getByRole('dialog').waitFor()
        const keys=race.requests.filter(x=>x.startsWith('draw-'))
        assert.equal(keys.length,2)
        assert.equal(keys[0],keys[1])
        await race.context.close()
      }

      const skip=await setup(browser,390,false)
      await skip.page.getByRole('button',{name:'执药 1 次'}).click()
      skip.release()
      await skip.page.getByRole('button',{name:'直接查看结果'}).click()
      await skip.page.getByRole('dialog').waitFor()
      assert.equal(skip.postCount(),1)
      await skip.context.close()
    }finally{await browser.close()}
  }
  if(evidence)await writeFile(join(evidence,'layout.json'),JSON.stringify(measurements,null,2))
})

test('revealed cabinet count and all outstanding rounds use original round-bound recycle', {skip:!qa,timeout:120000}, async()=>{
  const bundle=await loadBundle(), css=await loadCss()
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try {
      for(const width of [390,1280]){
        const context=await browser.newContext({viewport:{width,height:900},reducedMotion:'reduce'})
        const page=await context.newPage()
        let posted=0
        const refreshed={...archiveFixture,user:{...archiveFixture.user,balance:126},duplicateArchive:[{...archiveFixture.duplicateArchive[0],total:1,recyclableCount:0,recyclableReward:0,recyclableTypeCount:0,byBadge:[{...archiveFixture.duplicateArchive[0].byBadge[0],quantity:1}]},archiveFixture.duplicateArchive[1]]}
        await context.route(origin+'/**',async r=>{
          const path=new URL(r.request().url()).pathname
          if(path==='/app.js')return r.fulfill({contentType:'application/javascript',body:bundle.js})
          if(path==='/app.css')return r.fulfill({contentType:'text/css',body:css+'\n'+bundle.css})
          if(path==='/api/angel-gift/recycle/all'){
            posted++
            assert.equal(r.request().postDataJSON().campaignId,'old-round')
            assert.ok(r.request().postDataJSON().idempotencyKey)
            return r.fulfill({json:{ok:true,data:{recycledCount:4,rewardAmount:26,page:null}}})
          }
          if(path==='/api/angel-gift/history')return r.fulfill({json:{ok:true,data:{items:[{kind:'DRAW',id:'history-keep',createdAt:when,drawCost:7,result:'旧页验收记录'}],hasMore:false}}})
          if(path==='/api/angel-gift'&&r.request().method()==='GET'){
            assert.equal(new URL(r.request().url()).searchParams.get('campaignId'),'round')
            return r.fulfill({json:{ok:true,data:refreshed}})
          }
          if(path.endsWith('.svg'))return r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="90" height="90"><circle cx="45" cy="45" r="40" fill="#bb9455"/></svg>'})
          if(path.startsWith('/api/'))return r.fulfill({status:404,json:{}})
          return r.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><main id="root"></main><script src="/app.js"></script></body></html>'})
        })
        await page.goto(origin+'/?archive')
        const cabinet=page.locator('[aria-label="勋章收集进度"]')
        await cabinet.waitFor()
        assert.match(await cabinet.innerText(),/2\s*\/\s*3/)
        const total=page.locator('[aria-label="全部未回收余药"]')
        assert.match(await total.innerText(),/9/)
        const history=page.locator('.angel-gift-duplicate-round').filter({hasText:'历期药柜'})
        const closed=page.locator('.angel-gift-duplicate-round').filter({hasText:'回收已结束期'})
        assert.match(await history.innerText(),/5 枚/)
        assert.match(await closed.innerText(),/主题结束后不再回收余药/)
        assert.equal(await closed.getByRole('button').count(),0)
        assert.equal(await page.locator('.angel-gift-recycle-all').first().getByRole('button').isDisabled(),true)
        await page.getByRole('button',{name:'加载更多记录'}).click()
        await page.getByText('旧页验收记录',{exact:true}).waitFor()
        await history.getByRole('button',{name:'一键回收'}).click()
        assert.match(await page.getByRole('dialog').innerText(),/历期药柜[\s\S]*4 枚余药[\s\S]*26 挂号费/)
        await page.getByRole('button',{name:'暂不回收'}).click()
        assert.equal(posted,0)
        await history.getByRole('button',{name:'一键回收'}).click()
        await page.getByRole('button',{name:'确认全部回收'}).click()
        await page.getByText('已回收 4 枚余药，共获得 26 挂号费').waitFor()
        assert.match(await total.innerText(),/5/)
        assert.equal(posted,1)
        assert.equal(await page.getByText('旧页验收记录',{exact:true}).count(),1)
        assert.equal(await history.getByRole('button').isDisabled(),true)
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
        assert.ok(overflow<=1)
        if(evidence){await mkdir(evidence,{recursive:true});await page.locator('.angel-gift-duplicate-panel').screenshot({path:join(evidence,'archive-'+engine.name()+'-'+width+'.png')})}
        for(const [state,expected] of [['empty','0/9'],['public-complete','9/9'],['hidden-partial','6/10'],['hidden-complete','10/10']]){
          await page.goto(origin+'/?cabinet='+state)
          await cabinet.waitFor()
          assert.equal((await cabinet.innerText()).replace(/\s/g,''),expected,engine.name()+' '+width+' '+state)
        }
        await context.close()
      }
    }finally{await browser.close()}
  }
})
