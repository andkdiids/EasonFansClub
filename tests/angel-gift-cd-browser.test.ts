import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium, webkit, type BrowserType, type Page } from 'playwright'
import { DEFAULT_CD_THEME, DEFAULT_CD_SLEEVE, cdTiers, type CdPrize, type CdTier } from '../lib/angel-gift-cd'

const requireLocal = createRequire(join(process.cwd(), 'package.json'))
const enabled = process.env.ANGEL_GIFT_CD_BROWSER === '1'
const output = process.env.ANGEL_GIFT_CD_OUTPUT
const screenshotOnly = process.env.ANGEL_GIFT_CD_SCREENSHOT_ONLY === '1'
const deckOnly = process.env.ANGEL_GIFT_CD_INTEGRATED_DECK === '1'
const topOnly = process.env.ANGEL_GIFT_CD_CLEAN_TOP === '1'
const receiptDepthOnly = process.env.ANGEL_GIFT_CD_RECEIPT_DEPTH_ONLY === '1'
const motionOnly = process.env.ANGEL_GIFT_CD_MOTION_ONLY === '1'
const previewOnly = process.env.ANGEL_GIFT_CD_UPCOMING_ONLY === '1'
const voidRecoveryOnly = process.env.ANGEL_GIFT_CD_VOID_RECOVERY_ONLY === '1'
const actualArt = process.env.ANGEL_GIFT_CD_ACTUAL_ART === '1'
const origin = 'http://localhost:56328'
const now = '2026-12-21T09:00:00.000+08:00'
const longPreviewTitle = '晚间唱片收藏：冬日录音室与一份留给未来的音乐纪念'
const swatches = ['#e0bc76', '#e69f9f', '#86d7de', '#cabadf', '#a2cbb4', '#fab783']
const samples = actualArt ? ['抱拥这分钟', '不来也不去', '超错', '超人的主题曲', '一切还好', '隔离动态测试勋章'] : ['爱是一本书', '疯狂的朋友', '最后派对', '陀飞轮', '任我行', '葡萄成熟时']

const testPrizes: CdPrize[] = samples.map((title, i) => ({
  id:'p'+i, title, type:'BADGE', image:'/qa-badge-'+i+'.svg', badgeId:'badge'+i,
  probability:12.5, owned:i===0 || motionOnly && i===5, motion:(actualArt||motionOnly)&&i===5, series: i===0 ? 'Recording Sessions I' : undefined, sleeve:{...DEFAULT_CD_SLEEVE, order:i},
}))
testPrizes.push({ id:'fee',title:'挂号费 × 27',type:'POINTS',rewardAmount:27,probability:25,sleeve:{...DEFAULT_CD_SLEEVE,order:100} })
const extra: CdPrize = { id:'hidden',title:'隐藏验收样本',type:'BADGE',badgeId:'hidden-badge',image:'/hidden-must-not-read.svg' }
function makeRound(prizes: CdPrize[], id='round', title='Recording Sessions I') {
  return {
    id,title,description:'一间深夜营业的唱片药房。',status:'ACTIVE', startsAt:now, endsAt:'2030-01-01T12:00:00.000Z',drawCost:7,dailyDrawLimit:500,totalDrawLimit:null,
    duplicateRecycleEnabled:false,probabilityPublic:true,prizePoolValid:true,collection:{collectionComplete:false},
    cdShelf:{theme:DEFAULT_CD_THEME,prizes},
    cabinet:[...prizes,extra].filter(x=>x.badgeId).map(p=>({id:p.badgeId,name:p.title,imageUrl:p.image,locked:p.id===extra.id,rarity:'RARE',obtainedAt:p.owned?now:null})),
    prizes:prizes.map(p=>({id:p.id,name:p.title,type:p.type,probability:p.probability,rewardAmount:p.rewardAmount,badge:p.badgeId?{id:p.badgeId,name:p.title,imageUrl:p.image,rarity:'RARE',locked:false}:null})),
  }
}
function sampleArt(i: number) {
  const ink = swatches[i % swatches.length]
  const symbols = [
    '<path d="M32 48q18-8 32 9 14-17 32-9v37q-18-8-32 7-15-15-32-7zm32 9v35" stroke="#fef1bf" fill="none" stroke-width="2.7"/><path d="M38 57q14-4 21 3m-21 6q12-2 21 3m11-9q11-7 20-3m-20 12q11-7 20-3" stroke="#f9d7a5" fill="none" stroke-width="1.2"/>',
    '<path d="M64 28c4 19 14 28 31 34-17 5-27 15-31 36-4-21-14-31-31-36 17-6 27-15 31-34Z" fill="#f0d6a7" stroke="#fff1cb" stroke-width="1.5"/><circle cx="64" cy="63" r="12" fill="#473132" stroke="#fff4ce"/>',
    '<path d="M37 67c8 24 39 31 53 1-16 10-24-2-18-30-27 1-38 13-35 29Z" fill="#eed1a9" stroke="#fff3d1"/><path d="m90 40 2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="#fff7e5"/>',
  ]
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><defs><radialGradient id="metal" cy=".3"><stop stop-color="'+ink+'"/><stop offset=".54" stop-color="#885c49"/><stop offset="1" stop-color="#2c2231"/></radialGradient><linearGradient id="gold" x2="1" y2="1"><stop stop-color="#fde9b6"/><stop offset=".43" stop-color="#b8875e"/><stop offset=".7" stop-color="#ffdfb2"/><stop offset="1" stop-color="#a37750"/></linearGradient></defs><path d="M64 6 79 14 96 17 103 31 115 43 114 60 120 77 110 91 103 108 86 111 64 122 43 113 25 110 18 94 7 79 13 63 11 44 24 31 31 17 48 14Z" stroke="url(#gold)" stroke-width="3" fill="url(#metal)"/><circle cx="64" cy="64" r="49" fill="none" stroke="url(#gold)" stroke-width="1.3"/><circle cx="64" cy="64" r="43" fill="#201924" fill-opacity=".45" stroke="#f7ca98" stroke-dasharray="2 2"/>'+symbols[i % symbols.length]+'</svg>'
}

async function build(round: ReturnType<typeof makeRound>, other: ReturnType<typeof makeRound>) {
  const baseline = {
    moduleName:'天使的礼物', moduleSubtitle:'', campaign:round,upcomingCampaign:previewOnly?{id:'future',title:'Recording Sessions III',startsAt:'2030-01-01T12:00:00.000Z'}:null,
    campaignOptions:[{...round,availability:'AVAILABLE',remainingDraws:99},{...other,availability:'AVAILABLE',remainingDraws:99}],
    duplicate:{total:0,required:null,recyclableCount:0,recyclableReward:0,recyclableTypeCount:0,byBadge:[]},isAuthenticated:true,
    user:{id:'offline-recording-test',balance:2000,todayCount:0,totalCount:0},history:[],historyHasMore:false,
  }
  const esbuild = createRequire(requireLocal.resolve('tsx/package.json'))('esbuild') as { build(o: Record<string, unknown>): Promise<{ outputFiles: { path: string; text: string }[] }> }
  const adminRounds = [round, {...other, title:longPreviewTitle}].map((campaign, i) => ({
    campaignId:campaign.id, title:campaign.title, revision:now, probabilityPublic:true,
    cdVisual:{theme:{...DEFAULT_CD_THEME, label:'仅用于收藏架的自定铭牌', mysteryCover:i ? '/qa-custom-sleeve.svg' : ''}, sleeves:{}},
    prizes:campaign.prizes.map(prize=>({...prize, quantity:1, weight:1, enabled:true, isHidden:false, calculatedProbability:prize.probability,
      badge:prize.badge ? {...prize.badge, iconUrl:prize.badge.imageUrl, visibility:'PUBLIC', isActive:true, isEnabled:true} : null})),
  }))
  const adminEntry = `
    import React, { useState } from 'react'
    import { createRoot } from 'react-dom/client'
    import { AngelGiftCdAdmin } from './components/AngelGiftCdAdmin'
    const campaigns = ${JSON.stringify(adminRounds)}
    function AdminFixture() {
      const [active, setActive] = useState(0)
      return <><button onClick={()=>setActive(0)}>预览第一期</button><button onClick={()=>setActive(1)}>预览第二期</button>
        <AngelGiftCdAdmin key={campaigns[active].campaignId} {...campaigns[active]} /></>
    }
    createRoot(document.getElementById('root')).render(<AdminFixture />)
  `
  const bundled = await esbuild.build({
    stdin:{contents:"import React from 'react'; import { createRoot } from 'react-dom/client'; import { AngelGiftClient } from './components/AngelGiftClient'; createRoot(document.getElementById('root')).render(<AngelGiftClient initialData={"+JSON.stringify(baseline)+"} isolatedDeckPreview={"+JSON.stringify(deckOnly||previewOnly)+"} />);",resolveDir:process.cwd(),loader:'tsx'},
    write:false,bundle:true,platform:'browser',outdir:'fixture-out',jsx:'automatic',external:['/badge-foil/*','/fonts/*'],
    loader:{'.css':'local-css'},define:{'process.env.NODE_ENV':'"production"'},
    alias:{'@':process.cwd(),'next/link':'./tests/fixtures/memoir-browser-link.tsx','next/image':'./tests/fixtures/memoir-browser-image.tsx'},
    banner:{js:'var process = { env: {} };'},
  })
  const adminBundle = await esbuild.build({
    stdin:{contents:adminEntry,resolveDir:process.cwd(),loader:'tsx'}, write:false,bundle:true,platform:'browser',outdir:'fixture-admin-out',jsx:'automatic',
    loader:{'.css':'local-css'},define:{'process.env.NODE_ENV':'"production"'},
    alias:{'@':process.cwd(),'next/link':'./tests/fixtures/memoir-browser-link.tsx','next/image':'./tests/fixtures/memoir-browser-image.tsx'},
    banner:{js:'var process = { env: {} };'},external:['/badge-foil/*','/fonts/*'],
  })
  const postcss:typeof import('postcss').default=requireLocal('postcss')
  const tailwind=requireLocal('tailwindcss') as typeof import('tailwindcss')
  const stylesheet=(await postcss([tailwind({...requireLocal('./tailwind.config.ts').default,content:['./components/AngelGiftClient.tsx','./components/BadgeMuseumPreview.tsx','./components/AngelGiftCdStage.tsx']})])
    .process(await readFile('app/globals.css','utf8'),{from:'app/globals.css'})).css
  return { baseline, js:bundled.outputFiles.find(f=>f.path.endsWith('.js'))!.text, css:stylesheet+'\n'+(bundled.outputFiles.find(f=>f.path.endsWith('.css'))?.text??''),
    adminJs:adminBundle.outputFiles.find(f=>f.path.endsWith('.js'))!.text, adminCss:stylesheet+'\n'+(adminBundle.outputFiles.find(f=>f.path.endsWith('.css'))?.text??'') }
}

test('CD rack integrated browser: draw commit fence, tiers, browsing, all/skip, recovery and scope', {skip:!enabled, timeout:420000}, async () => {
  if (output) await mkdir(output,{recursive:true})
  const generatedGif = motionOnly ? await makeAnimatedFixture() : null
  const terminalPoster = generatedGif ? await (await import('sharp')).default(generatedGif,{page:2}).webp({lossless:true}).toBuffer() : null
  const lowPoster = terminalPoster ? await (await import('sharp')).default(terminalPoster).resize(192).webp({lossless:true}).toBuffer() : null
  const first=makeRound(testPrizes), second=makeRound([{id:'p-other',title:'独立第二期 · 74 挂号费',type:'POINTS',rewardAmount:74,probability:100}],'r2','Recording Sessions II')
  if (deckOnly) first.cdShelf.theme = { ...first.cdShelf.theme, idleInterval: 30000 }
  const bundle=await build(first, second)
  const evidence: Record<string, unknown>[] = []
  const targets: {name:string; engine:BrowserType; channel?:string; width:number; height:number; mobile:boolean; record:boolean}[] = [
    {name:'pc',engine:chromium,channel:process.env.ANGEL_GIFT_CHROMIUM_CHANNEL||undefined,width:1366,height:880,mobile:false,record:true},
    {name:'mobile',engine:chromium,channel:process.env.ANGEL_GIFT_CHROMIUM_CHANNEL||undefined,width:390,height:844,mobile:true,record:true},
  ]
  if (process.env.ANGEL_GIFT_CD_WEBKIT === '1') targets.push({name:'webkit',engine:webkit,width:390,height:844,mobile:true,record:false})

  const targetOnly=process.env.ANGEL_GIFT_CD_TARGET
  for (const {name,engine,channel,width,height,mobile,record} of targets.filter(target=>!targetOnly||target.name===targetOnly)) {
    const browser=await engine.launch({channel,...(deckOnly && engine===chromium ? {args:['--mute-audio']} : {})})
    try {
      const context=await browser.newContext({ viewport:{width,height}, isMobile:mobile, hasTouch:mobile,deviceScaleFactor:1, colorScheme:mobile?'light':'dark',
        ...(output && record && !screenshotOnly ? { recordVideo:{dir:output,size:{width,height}} } : {}) })
      if (deckOnly && engine===chromium) await context.addInitScript(() => {
        const probe = window as typeof window & { fixtureMechanicalStarts?: number }
        probe.fixtureMechanicalStarts=0
        const original=AudioBufferSourceNode.prototype.start
        AudioBufferSourceNode.prototype.start=function(this:AudioBufferSourceNode,...args:Parameters<AudioBufferSourceNode['start']>){
          if(this.buffer&&Math.abs(this.buffer.duration-2.05)<.002) probe.fixtureMechanicalStarts=(probe.fixtureMechanicalStarts||0)+1
          return original.apply(this,args)
        }
      })
      const page=await context.newPage()
      const errors:string[]=[]
      page.on('pageerror', (error) => errors.push(error.message))
      page.setDefaultTimeout(12000)
      let serverReady = true, skipFirst = false, posts = 0, reads = 0, active = first, tier:CdTier='white'
      const receipts = new Map()
      const requestedPaths: string[]=[]
      let futureOpened=false,delayFuture=false
      let receiptMode: 'normal' | 'hidden' | 'duplicate' = 'normal'
      let balance=2000
      let totalCount=0
      let voidConfirmed=false
      let portraitGifRequests=0
      if(generatedGif)await context.route('https://cd-test.invalid/**',async route=>{
        if(new URL(route.request().url()).pathname==='/qa-detail-poster.webp'&&terminalPoster)return route.fulfill({body:terminalPoster,contentType:'image/webp',headers:{'access-control-allow-origin':'*'}})
        portraitGifRequests++
        await new Promise(resolve=>setTimeout(resolve,1900))
        return route.fulfill({body:generatedGif,contentType:'image/gif',headers:{'access-control-allow-origin':'*'}})
      })
      else if(actualArt&&output)await context.route('https://cd-test.invalid/**',(route)=>route.fulfill({path:join(output,'qa-motion.gif'),contentType:'image/gif'}))
      await context.route(origin+'/**',async (route) => {
        const url = new URL(route.request().url())
        const p = url.pathname
        requestedPaths.push(p)
        if (p==='/app.js') return route.fulfill({contentType:'application/javascript',body:bundle.js})
        if (p==='/app.css') return route.fulfill({contentType:'text/css',body:bundle.css})
        if (/^\/qa-badge-\d+\.svg$/.test(p)) {
          const i = Number(p.match(/\d+/)?.[0] || 0)
          if(i===5&&lowPoster)return route.fulfill({body:lowPoster,contentType:'image/webp'})
          if (actualArt && output && i < 5) return route.fulfill({contentType:'image/png',path:join(output,'actual-badge-'+i+'.png')})
          return route.fulfill({contentType:'image/svg+xml',body:sampleArt(i)})
        }
        if (p==='/qa-detail-poster.webp' && terminalPoster) return route.fulfill({body:terminalPoster,contentType:'image/webp'})
        if (p==='/qa-hidden-protected.svg') return route.fulfill({contentType:'image/svg+xml',body:sampleArt(6)})
        if (p==='/api/badges/badge5/motion') return route.fulfill({json:{url:'https://cd-test.invalid/qa-motion.gif',...(terminalPoster && generatedGif?{detailPosterUrl:'https://cd-test.invalid/qa-detail-poster.webp',displayBytes:generatedGif.length}:{})}})
        if (p.startsWith('/badge-foil/') || p.startsWith('/fonts/')) {
          try { return route.fulfill({path:join('public',p)}) } catch { return route.fulfill({status:404}) }
        }
        if (p==='/api/angel-gift' && route.request().method()==='GET') {
          const requested=url.searchParams.get('campaignId')
          if(previewOnly&&requested==='future'){
            if(delayFuture){delayFuture=false;await new Promise(resolve=>setTimeout(resolve,850))}
            const future=makeRound([{...testPrizes[1], probability:undefined}], 'future','Recording Sessions III')
            const selected=futureOpened?future:{...future,status:'SCHEDULED',startsAt:'2030-01-01T12:00:00.000Z',prizePoolValid:false,drawCost:0,probabilityPublic:false,prizes:[],cabinet:[],cdCabinet:[]}
            const upcomingCampaign=futureOpened?null:bundle.baseline.upcomingCampaign
            const campaignOptions=futureOpened?[...bundle.baseline.campaignOptions,{...future,availability:'AVAILABLE',remainingDraws:99}]:bundle.baseline.campaignOptions
            return route.fulfill({json:{ok:true,data:{...bundle.baseline,campaign:selected,campaignOptions,upcomingCampaign}}})
          }
          active=requested==='r2'?second:first
          return route.fulfill({json:{ok:true,data:{...bundle.baseline,campaign:active,user:{...bundle.baseline.user,totalCount,balance,todayCount:totalCount}}}})
        }
        if (p==='/api/angel-gift/draw-result') {
          reads++
          const request=route.request().postDataJSON()
          if (voidRecoveryOnly && request.idempotencyKey === 'qa-voided-ten-draw') return route.fulfill({status:409,json:{ok:false,code:voidConfirmed?'DRAW_RESULT_VOIDED':'IDEMPOTENCY_KEY_INVALID',message:voidConfirmed?'该次执药已撤销并退款，请重新选择执药。':'请求标识不一致'}})
          const receipt=receipts.get(request.idempotencyKey)
          return receipt?route.fulfill({json:receipt}):route.fulfill({status:404,json:{ok:false,code:'DRAW_RESULT_PENDING'}})
        }
        if (p==='/api/angel-gift' && route.request().method()==='POST') {
          posts++
          const request=route.request().postDataJSON()
          assert.equal(request.campaignId,active.id)
          if (!receipts.has(request.idempotencyKey)) {
            const draws=Array.from({length:request.drawCount},(_,i)=>{
              const prize=active.cdShelf.prizes[(request.drawCount===1?cdTiers.indexOf(tier):i)%active.cdShelf.prizes.length]
              const protectedBadge=receiptMode!=='normal' && (request.drawCount===1 || i===1 || i===4)
              const actualTier=request.drawCount===1?tier:cdTiers[i%cdTiers.length]
              const result={ id:request.idempotencyKey+'-'+i, campaignId:active.id, drawCost:7, prizeType:prize.type,prizeName:protectedBadge?'隐藏唱片验收样本 '+(i+1):prize.title, rewardAmount:prize.rewardAmount ?? null,
                badge:prize.badgeId?{id:prize.badgeId,name:prize.title,imageUrl:protectedBadge?'/qa-hidden-protected.svg':prize.image,rarity:'RARE',motion:prize.motion,serial:actualTier==='gold'?'No.00027':null}:null,
                animationRarity:actualTier,drawAt:now,balanceAfter:balance-7*(i+1),isNewBadge:!!prize.badgeId && receiptMode!=='duplicate',isDuplicate:receiptMode==='duplicate',isHiddenBadge:protectedBadge,
              }
              return result
            })
            balance-=7*request.drawCount
            totalCount+=request.drawCount
            receipts.set(request.idempotencyKey,{ok:true,data:{draw:draws[0],draws,page:{...bundle.baseline,campaign:active,user:{...bundle.baseline.user,balance,todayCount:totalCount,totalCount}}}})
          }
          while (!serverReady) await new Promise((r)=>setTimeout(r,45))
          if (skipFirst) {skipFirst=false;return route.abort('failed')}
          return route.fulfill({json:receipts.get(request.idempotencyKey)})
        }
        return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN" data-theme="'+(mobile?'light':'midnight')+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div style="position:fixed;right:8px;bottom:8px;z-index:9999;background:#271929eb;color:#fff0df;border:1px solid #ca9a7280;border-radius:5px;padding:4px 8px;font:500 10px system-ui;pointer-events:none">隔离验收 · 不扣费</div><main class="angel-gift-page-shell"><div id="root"></div></main><script defer src="/app.js"></script></body></html>'})
      })
      await page.goto(origin)
      await page.bringToFront()
      if (voidRecoveryOnly) {
        const storageKey = 'angel-gift:pending-draw:offline-recording-test:'+first.id
        await page.evaluate(({storageKey})=>localStorage.setItem(storageKey,JSON.stringify({key:'qa-voided-ten-draw',drawCount:10})),{storageKey})
        await page.reload()
        const ten=page.locator('button[data-count="10"]')
        const one=page.locator('button[data-count="1"]')
        await ten.waitFor()
        await page.waitForFunction(()=>document.querySelector('button[data-count="1"]')?.hasAttribute('disabled'))
        await ten.click()
        await page.getByRole('alert').waitFor()
        assert.equal(posts,0);assert.equal(reads,1)
        assert.ok(await page.evaluate(key=>localStorage.getItem(key),storageKey),'generic conflict must retain key')
        voidConfirmed=true
        await page.reload()
        await page.waitForFunction(()=>document.querySelector('button[data-count="1"]')?.hasAttribute('disabled'))
        await ten.click()
        await page.waitForFunction(key=>!localStorage.getItem(key),storageKey)
        await page.waitForFunction(()=>!document.querySelector('button[data-count="1"]')?.hasAttribute('disabled'))
        assert.equal(posts,0);assert.equal(reads,2);assert.equal(balance,2000)
        await page.emulateMedia({reducedMotion:'reduce'})
        await one.click()
        await page.waitForFunction(()=>document.querySelector('[role="dialog"]'))
        assert.equal(posts,1);assert.equal(totalCount,1);assert.equal(balance,1993)
        assert.equal(receipts.has('qa-voided-ten-draw'),false)
        assert.deepEqual(errors,[])
        console.log('VOIDED_PENDING_BROWSER_RECOVERY=PASS',name)
        await context.close();continue
      }
      if (topOnly) {
        const firstCard=page.locator('.angel-gift-campaign-card').first()
        await firstCard.waitFor()
        assert.equal(await page.locator('.angel-gift-heading').count(),0,'no visual page title wrapper or divider')
        assert.equal(await page.locator('.angel-gift-campaign-selector-heading').count(),0,'no idle heading or reserved gap')
        for(const selector of ['#angel-gift-title','#angel-gift-campaign-selector-title']){
          const label=await page.locator(selector).boundingBox();assert.ok(label&&label.width<=1&&label.height<=1,'screen-reader label takes no flow space')
        }
        const start=await page.locator('.angel-gift-page').boundingBox(),card=await firstCard.boundingBox()
        assert.ok(start&&card&&Math.abs(card.y-start.y)<=3,'theme card begins immediately within page content')
        const radii=await page.locator('.angel-gift-campaign-card,.angel-gift-upcoming-card,.angel-gift-pharmacy-box,.angel-gift-panel').evaluateAll(nodes=>nodes.map(n=>getComputedStyle(n).borderTopLeftRadius))
        assert.ok(radii.length>=3&&radii.every(radius=>radius==='12px'),'all outer card corners are consistent: '+JSON.stringify(radii))
        assert.equal(posts,0)
        assert.deepEqual(errors,[])
        await context.close();continue
      }
      if (deckOnly) {
        await verifyIntegratedTransport(page, mobile, name)
        assert.equal(posts,1,'only the isolated receipt setup draws, never the transport')
        assert.deepEqual(errors,[])
        assert.ok(!requestedPaths.some(path=>/\/(?:music|audio)(?:\/|$)|\.(?:mp3|wav|m4a)$/.test(path)),'mechanical preview makes no audio requests')
        const video=page.video()
        await context.close()
        if(output && video) await video.saveAs(join(output,'cd-transport-'+name+'.webm'))
        continue
      }
      assert.equal(await page.locator('[data-cd-deck]').count(),previewOnly?1:0,'default site does not expose the isolated transport')
      if (receiptDepthOnly) {
        const drawOne = page.getByRole('button', { name:'执药 1 次', exact:true })
        const receipt = page.getByRole('dialog').filter({ has:page.getByRole('button',{name:'关闭结果'}) })
        for (const [sample, kind] of [['blue','normal'],['gold','hidden']] as const) {
          tier=sample
          receiptMode=kind
          const skipped=kind==='hidden'
          const skipSwitch=page.getByLabel('跳过动画',{exact:true})
          if(skipped) await skipSwitch.check()
          else await skipSwitch.uncheck()
          serverReady=skipped
          await drawOne.click()
          if(!skipped){
            const stage=page.getByRole('region',{name:'天使的礼物 CD 收藏架'})
            await stage.getByText('正在确认执药结果').waitFor()
            await stage.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
            serverReady=true
            await assertDrawCase(stage,first.title)
          }
          await receipt.waitFor()
          const expectedTier=kind==='hidden'?'hidden':sample
          assert.equal(await receipt.getAttribute('data-rarity'),expectedTier)
          if(!skipped){
            await receipt.locator('[data-shared-award]').waitFor()
            await verifyReceiptDepth(receipt)
            if(output) await page.screenshot({path:join(output,'receipt-'+name+'-'+expectedTier+'-handoff.png')})
          }
          await receipt.locator('[data-result-disc] [data-view="disc"]').waitFor()
          await verifyReceiptDepth(receipt)
          if(output) await page.screenshot({path:join(output,'receipt-'+name+'-'+expectedTier+'-round.png')})
          await page.evaluate(()=>{
            const root=document.documentElement, intervals:number[]=[], long:number[]=[]
            const start=performance.now()
            const observer=PerformanceObserver.supportedEntryTypes.includes('longtask')?new PerformanceObserver(list=>long.push(...list.getEntries().map(e=>e.duration))):null
            observer?.observe({type:'longtask'})
            const animation={
              previous:0,
              tick(t:number){
                if(this.previous)intervals.push(t-this.previous)
                this.previous=t
                if(t-start<2200) {requestAnimationFrame((next)=>this.tick(next));return}
                observer?.disconnect()
                intervals.sort((a,b)=>a-b)
                root.dataset.cdQaFrameProbe=JSON.stringify({sampleMs:t-start,samples:intervals.length,
                  p95:intervals[Math.ceil(intervals.length*.95)-1],p99:intervals[Math.ceil(intervals.length*.99)-1],
                  over33ms:intervals.filter(ms=>ms>33.5).length,longTasks:observer?long:null})
              }
            }
            delete root.dataset.cdQaFrameProbe
            requestAnimationFrame((first)=>animation.tick(first))
          })
          await receipt.getByRole('button',{name:'查看完整勋章',exact:true}).click()
          await receipt.locator('[data-result-disc] [data-view="to-badge"]').waitFor()
          await verifyReceiptDepth(receipt)
          await receipt.locator('[data-result-disc] [data-view="badge"]').waitFor()
          await verifyReceiptDepth(receipt)
          if(output) await page.screenshot({path:join(output,'receipt-'+name+'-'+expectedTier+'-raised.png')})
          await receipt.getByRole('button',{name:'恢复圆形唱片',exact:true}).click()
          await receipt.locator('[data-result-disc] [data-returning-disc]').waitFor()
          await verifyReceiptDepth(receipt)
          await receipt.locator('[data-result-disc] [data-view="disc"]').waitFor()
          await verifyReceiptDepth(receipt)
          await page.waitForFunction(()=>document.documentElement.dataset.cdQaFrameProbe)
          const metrics=await page.locator('html').getAttribute('data-cd-qa-frame-probe')
          evidence.push({name,tier:expectedTier,viewport:[width,height],geometry:'lid rear articulation; independent award stacking; round, outgoing, raised, retracting',rendererTiming:metrics?JSON.parse(metrics):null})
          await receipt.getByRole('button',{name:'收下唱片',exact:true}).click()
          await receipt.waitFor({state:'hidden'})
        }
        assert.equal(posts,2,'viewing and changing shape never sends an extra draw')
        assert.deepEqual(errors,[])
        const video=page.video()
        await context.close()
        if(output && video)await video.saveAs(join(output,'receipt-depth-'+name+'.webm'))
        continue
      }
      const stage=page.getByRole('region',{name:'天使的礼物 CD 收藏架'})
      await stage.waitFor()
      await stage.locator('[data-cd-index][data-active]').waitFor()
      const activePrint = stage.locator('[data-cd-index][data-active] [data-disc-art]')
      await activePrint.evaluate((el:HTMLImageElement) => el.decode())
      assert.equal(await activePrint.evaluate(el=>getComputedStyle(el).objectFit),'cover','the original artwork scales proportionately to the outer circle')
      assert.equal(await activePrint.evaluate(el=>getComputedStyle(el).filter),'none','the upper rack uses original badge colors')
      assert.deepEqual(await activePrint.evaluate(el => {
        const disc = el.closest('[data-cd-disc]') as HTMLElement
        const style = getComputedStyle(disc)
        const print = getComputedStyle(el)
        return { radius:style.borderRadius, hole:style.maskImage.includes('radial-gradient'), noWhiteRim:style.borderTopWidth==='0px', backing:(el.parentElement?.querySelectorAll('img').length ?? 0) === 2, bleed:print.transform!=='none' && Math.abs(disc.clientWidth - (el.parentElement?.clientWidth ?? 0)) <= 1 }
      }),{radius:'50%',hole:true,noWhiteRim:true,backing:true,bleed:true},'the upper print reaches the rim over a matching bleed layer, without a white border or blocked spindle')
      const caseFaces=await stage.locator('[data-cd-index][data-active]').evaluate(el=>{
        const faces=[...el.querySelectorAll('[class*="jewelEdges"] > i')]
        return faces.map(face=>({width:(face as HTMLElement).offsetWidth,height:(face as HTMLElement).offsetHeight,transform:getComputedStyle(face).transform}))
      })
      assert.equal(caseFaces.length,4,'jewel cases have four physical edge planes')
      assert.ok(await stage.locator('[data-cd-index][data-active] [data-cd-case-brand]').evaluate(el=>el.textContent==='ECFC' && [...el.querySelectorAll('tspan')].map(line=>line.getAttribute('x')).join(',')==='6,6,6,6'),'ECFC is on the front edge, printed vertically and separate from the disc')
      const spines = stage.locator('[data-cd-index] [data-cd-spine-title]')
      const initialSpines = await spines.allTextContents()
      assert.ok(initialSpines.length > 2 && initialSpines.every(label => label === 'Recording Sessions I'), 'both physical edges use the campaign name, never the prize name')
      const rackDepth=await stage.locator('[data-cd-index]').evaluateAll(cases=>cases.map(el=>{
        const style=getComputedStyle(el)
        const edge=el.querySelector('[class*="jewelEdges"] > i:nth-child(2)') as HTMLElement
        return {flat:style.filter!=='none' || Number(style.opacity)!==1 || style.transformStyle!=='preserve-3d', edgeWidth:edge.offsetWidth}
      }))
      assert.ok(rackDepth.every(item=>!item.flat && item.edgeWidth>=12),'moving edge cases retain 3D depth without flattening filters')
      assert.ok(caseFaces.every(face=>Math.min(face.width,face.height)>=5 && face.transform.startsWith('matrix3d')),'depth is modeled on each edge, not painted on the front')
      assert.equal(await stage.locator('[data-cd-index][data-active] [class*="opticalHub"]').count(),1,'the central optical hub is independent of the badge print')
      assert.ok(!requestedPaths.some(path=>path.endsWith('.gif')),'closed discs can load still posters, never the GIF')
      assert.doesNotMatch(await page.locator('.angel-gift-page').innerText(),/已收藏|PRIVATE PRESS|THE SEALED|RECORDING ARCHIVE/i)
      const publishedProbability=page.locator('[data-published-probabilities]')
      assert.equal(await publishedProbability.count(),1,'active campaign opted in to public probabilities')
      assert.equal(await publishedProbability.getAttribute('open'),null,'probabilities are collapsed by default')
      await publishedProbability.locator('summary').click()
      assert.equal(await publishedProbability.locator('li').count(),testPrizes.length,'only server-projected prizes are published')
      assert.equal(await publishedProbability.getByText('12.5%',{exact:true}).count(),6)
      assert.equal(await publishedProbability.getByText('25%',{exact:true}).count(),1)
      assert.doesNotMatch(await publishedProbability.innerText(),/隐藏验收样本|PRIVATE PRESS|THE SEALED|RECORDING ARCHIVE/i)
      await publishedProbability.locator('summary').click()
      await page.waitForTimeout(360)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width)
      assert.equal(requestedPaths.includes('/hidden-must-not-read.svg'), false)
      const options = await page.locator('.angel-gift-draw-option').evaluateAll(elements=>elements.map(el=> {
        const b=el.getBoundingClientRect()
        const contents=[...el.children].map(child=>child.getBoundingClientRect())
        const center=(Math.min(...contents.map(rect=>rect.left))+Math.max(...contents.map(rect=>rect.right)))/2
        const suffix=el.querySelector('small')
        const glyph=document.createRange()
        if (suffix) glyph.selectNodeContents(suffix)
        const suffixBox=suffix?glyph.getBoundingClientRect():null
        return {top:Math.round(b.top),width:Math.round(b.width),left:b.left,right:b.right,centerError:Math.abs(center-(b.left+b.right)/2),suffixTop:suffixBox?.top??-1,suffixBottom:suffixBox?.bottom??-1}
      }))
      assert.equal(options.length,3)
      assert.equal(new Set(options.map(option=>option.top)).size,1)
      assert.ok(Math.max(...options.map(option=>option.width))-Math.min(...options.map(option=>option.width))<=1)
      assert.ok(Math.abs((options[0].left+options[2].right)/2-width/2)<3)
      assert.ok(options.every(option=>option.centerError<3))
      for (const edge of ['suffixTop','suffixBottom'] as const) {
        const glyphs=options.map(option=>option[edge])
        assert.ok(glyphs.every(y=>y>=0) && Math.max(...glyphs)-Math.min(...glyphs)<=1,'all three 次 glyphs share a level baseline')
      }
      const textFonts = await page.locator('.angel-gift-page').evaluate(el => {
        const selectors = ['h1','.angel-gift-campaign-title','[class*="readout"] strong','#angel-gift-cabinet-title','.angel-gift-draw-option','.angel-gift-draw-option span','.angel-gift-draw-option small']
        return {pageFont:getComputedStyle(el).fontFamily, children:selectors.map(selector=>[...el.querySelectorAll(selector)].map(node=>getComputedStyle(node).fontFamily)), drawTracking:[...el.querySelectorAll('.angel-gift-draw-option,.angel-gift-draw-option span,.angel-gift-draw-option small')].map(node=>getComputedStyle(node).letterSpacing)}
      })
      assert.ok(textFonts.children.every(nodes=>nodes.length>0 && nodes.every(font=>font===textFonts.pageFont)))
      assert.ok(textFonts.drawTracking.every(spacing=>spacing==='normal'||spacing==='0px'))
      assert.ok(await stage.locator('[data-cd-index]').first().evaluate(el=>!['auto','scroll'].includes(getComputedStyle(el.parentElement!).overflowY)))
      assert.ok(await stage.evaluate(el=>!['auto','scroll'].includes(getComputedStyle(el).overflowY)))
      assert.doesNotMatch(await stage.innerText(),/音乐收藏室|私家.?E.?院档案/)
      const spread = await stage.locator('[data-cd-track]').evaluate(el=>parseFloat(getComputedStyle(el).getPropertyValue('--rack-spread')))
      assert.ok(spread > 1 && spread >= (mobile ? 1.08 : 1.5),'the upper CD fan gains intentional room without creating a page overflow')
      if (output) await page.screenshot({path:join(output,'cd-'+name+'-idle.png'),fullPage:false})
      if (previewOnly) {
        const upcoming=page.getByRole('button',{name:/Recording Sessions III/})
        await upcoming.click()
        const preview=page.getByRole('region',{name:'本期唱片池'})
        await preview.waitFor()
        assert.equal(await page.locator('[data-published-probabilities]').count(),0,'announced rounds never expose probabilities')
        assert.equal(await page.locator('.angel-gift-draw-actions,.angel-gift-limits,.angel-gift-duplicate-panel,.angel-gift-history-panel,[data-cabinet-cd]').count(),0)
        assert.equal(await preview.locator('[data-cd-index]').count(),1)
        const disc=preview.locator('[data-cd-index]')
        if(mobile) await tapProjectedAlbum(page,disc);else await disc.click()
        const details=page.locator('dialog[data-inspecting]')
        await details.waitFor()
        assert.ok(await details.locator('[data-cd-load-quick]').count(),'preview offers existing CD transport')
        await details.getByRole('button',{name:'查看完整勋章'}).click()
        await details.locator('[data-view="badge"]').waitFor()
        await details.getByRole('button',{name:'关闭奖品详情'}).click()
        await details.waitFor({state:'hidden'})
        assert.equal(posts,0,'preview never draws')
        await page.getByRole('button',{name:/Recording Sessions I/}).first().click()
        await page.locator('.angel-gift-draw-actions').waitFor()
        assert.ok(await page.locator('[data-cabinet-cd]').count())
        delayFuture=true
        await upcoming.click()
        await page.getByRole('button',{name:/Recording Sessions I/}).first().click()
        await page.waitForTimeout(1000)
        assert.equal(await preview.count(),0,'late future response cannot overwrite newer current-round selection')
        await page.locator('.angel-gift-draw-actions').waitFor()
        await upcoming.click()
        await preview.waitFor()
        futureOpened=true
        await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
        await page.locator('.angel-gift-draw-actions').waitFor()
        assert.equal(await preview.count(),0)
        assert.equal(posts,0,'only server-confirmed opening restores controls; no automatic draw')
        assert.deepEqual(errors,[])
        await context.close()
        continue
      }
      if (motionOnly) {
        for (let attempt=0;attempt<8&&!await stage.locator('[data-cd-index][data-active] [src*="qa-badge-5"]').count()&&!await stage.locator('[data-cd-index][data-active] [src*="qa-detail-poster"]').count();attempt++) {
          await stage.getByRole('button',{name:'下一张 CD'}).click()
          await page.waitForTimeout(380)
        }
        const centered=stage.locator('[data-cd-index][data-active] [data-disc-art]')
        await centered.evaluate(async(el:HTMLImageElement)=>{await el.decode()})
        await page.waitForFunction(()=>Array.from(document.querySelectorAll('[data-cd-index][data-active] [data-disc-art]')).some(img=>(img as HTMLImageElement).naturalWidth===576))
        assert.equal(await stage.locator('img[data-badge-museum-motion]').count(),0,'centered rack only requests static art')
        assert.equal(portraitGifRequests,0,'rack HD resolution does not download animation bytes')
        const source = page.locator('[data-cabinet-cd]').filter({has:page.locator('[data-disc-art][src*="qa-badge-5"]')}).first()
        await source.scrollIntoViewIfNeeded()
        if(mobile) await source.tap(); else await source.click()
        const details = page.locator('dialog[data-inspecting]')
        try { await verifyAnimatedDisc(page,details,name,()=>portraitGifRequests) } catch (error) {
          if(output) await page.screenshot({path:join(output,'v4-gif-'+name+'-failure.png')})
          assert.deepEqual(errors,[],'unexpected preview render error')
          throw error
        }
        assert.equal(posts,0,'GIF preview never invokes a draw')
        await context.close()
        continue
      }
      async function verifyCaseHandoff(source: ReturnType<typeof stage.locator>, projected: boolean) {
        if (!projected) await source.scrollIntoViewIfNeeded()
        await source.locator('[data-disc-art]').evaluate((node: HTMLImageElement) => node.decode())
        const look = await source.evaluate(el => {
          const front = el.querySelector<HTMLElement>('[data-cd-case-front]')!
          return {color: getComputedStyle(front).getPropertyValue('--sleeve').trim(),
            background: getComputedStyle(front).backgroundImage,
            ink: el.querySelector('[data-disc-art]')?.getAttribute('src')}
        })
        if (projected && mobile) await tapProjectedAlbum(page, source); else await source.click()
        const dialog = page.locator('dialog[data-inspecting][open]')
        await dialog.waitFor()
        const metric = await dialog.evaluate(el => {
          const tray = el.querySelector<HTMLElement>('[data-inspect-tray]')!
          const flight = tray.closest('[class*="inspectFlight"]') as HTMLElement
          const animation = flight.getAnimations()[0]
          if (!animation) throw Error('missing flight animation')
          const now = animation.currentTime
          const path = [0, 170, 340, 680].map(ms => {
            animation.currentTime = ms
            const box = flight.getBoundingClientRect()
            return [box.x + box.width / 2, box.y + box.height / 2, box.width]
          })
          animation.currentTime = now
          const opener = document.querySelector('[data-borrowed] [data-cd-case-front]')!.getBoundingClientRect()
          const startError = Math.hypot(path[0][0] - opener.x - opener.width / 2, path[0][1] - opener.y - opener.height / 2)
          return {startError, distances: path.map(point => Math.hypot(point[0] - path[3][0], point[1] - path[3][1], point[2] - path[3][2])), color: getComputedStyle(tray).getPropertyValue('--sleeve').trim(),
            background: getComputedStyle(tray).backgroundImage, ink: tray.querySelector('[data-disc-art]')?.getAttribute('src')}
        })
        assert.ok(metric.startError < 9, 'first frame must be at the actual case: '+JSON.stringify(metric))
        assert.ok(metric.distances[0] > 2 && metric.distances[0] > metric.distances[1] && metric.distances[1] > metric.distances[2], JSON.stringify(metric))
        assert.equal(metric.color, look.color)
        assert.equal(metric.background, look.background)
        assert.equal(metric.ink, look.ink)
        return dialog
      }
      async function verifyReturn(details: ReturnType<typeof page.locator>) {
        const recessOffset = await details.locator("[data-inspect-tray]").evaluate(el=>{
          const recess = getComputedStyle(el, "::before")
          const disc = getComputedStyle(el.querySelector("[data-printed]")!)
          return Math.hypot(parseFloat(recess.left)-parseFloat(disc.left),parseFloat(recess.top)-parseFloat(disc.top))
        })
        assert.ok(recessOffset < .5, "the tray recess stays centered under the disc")
        const lid = details.locator("[data-inspect-lid]")
        const shadow = await lid.evaluate(el=>getComputedStyle(el).boxShadow)
        assert.match(shadow, /inset/)
        assert.equal(shadow.split(/\),/).length, 1, "transparent lid has no detached cast shadow")
        // Force real slot reflow while the case is out; the outgoing case must not land at its old size.
        await page.locator('[data-borrowed] [data-cd-case-front]').evaluate((el:HTMLElement)=>{ el.style.width='87%';el.style.height='91%' })
        await details.locator("button[class*=detailClose]").click()
        const landing = details.locator("[data-inspect-landing] [data-disc-art]")
        await landing.waitFor({state:"attached"})
        const ink = await landing.evaluate(el=>{
          const source = document.querySelector("[data-borrowed] [data-disc-art]")!
          const sourceFace=source.closest('[data-cd-case-front]')!.getBoundingClientRect()
          const clone=el.closest('[data-inspect-landing]') as HTMLElement
          const flight=clone.parentElement!
          const fly=flight.getAnimations()[0]
          const reveal=clone.getAnimations()[0]
          if (!fly || !reveal) throw Error('missing return flight')
          const beforeFlight=fly.effect!.getTiming().delay
          const flightEnd=fly.effect!.getComputedTiming().endTime
          if (beforeFlight === undefined || flightEnd === undefined) throw Error("missing return flight timing")
          const originalFlyTime=fly.currentTime, originalRevealTime=reveal.currentTime
          reveal.currentTime=beforeFlight
          const opacityBeforeFlight=Number(getComputedStyle(clone).opacity)
          fly.currentTime=flightEnd
          const cloneFace=el.closest('[data-cd-case-front]')!.getBoundingClientRect()
          fly.currentTime=originalFlyTime;reveal.currentTime=originalRevealTime
          return {source:source.getAttribute("src"),returning:el.getAttribute("src"),
            scale:getComputedStyle(source).transform,landingScale:getComputedStyle(el).transform,opacityBeforeFlight,
            sizeError:Math.max(Math.abs(sourceFace.width-cloneFace.width),Math.abs(sourceFace.height-cloneFace.height)),
            positionError:Math.max(Math.abs(sourceFace.x-cloneFace.x),Math.abs(sourceFace.y-cloneFace.y))}
        })
        assert.equal(ink.returning, ink.source, "final frame uses the exact on-shelf print")
        assert.equal(ink.landingScale, ink.scale, "no new zoom at the shelf hand-off")
        assert.ok(ink.opacityBeforeFlight>.99, 'same print must already be settled before return movement')
        assert.ok(ink.sizeError<2 && ink.positionError<2,'single-pose landing matches live slot: '+JSON.stringify(ink))
        await details.waitFor({state:"hidden"})
      }
      if (screenshotOnly) {
        const textAlignment = await stage.evaluate(el => {
          const fronts=[...el.querySelectorAll<SVGTextElement>('[data-cd-case-brand]')];
          const sides=[...el.querySelectorAll<SVGTextElement>('[data-cd-spine-title]')];
          return {
            front:fronts.map(node=>{const b=node.getBBox();return Math.abs(b.x+b.width/2-6)}),
            side:sides.map(node=>{const b=node.getBBox();return [Math.abs(b.x+b.width/2-7),Math.abs(b.y+b.height/2-82),b.width]}),
          };
        });
        assert.ok(textAlignment.front.length && textAlignment.front.every(x=>x<.9),'ECFC horizontally centered on the front strip')
        assert.ok(textAlignment.side.length && textAlignment.side.every(([y,x,w])=>x<1.6&&y<1.1&&w<=156),'theme ink centered on both physical side planes')

        for(let i=0; i<2; i++) {
          const active=await stage.locator('[data-cd-index][data-active]').getAttribute('data-cd-index')
          await stage.getByRole('button',{name:'下一张 CD'}).click()
          await page.waitForFunction(old=>document.querySelector('[data-cd-index][data-active]')?.getAttribute('data-cd-index')!==old,active)
        }
        await page.waitForTimeout(350)
        const visibleDepth=await stage.locator('[data-cd-index]').evaluateAll(cases=>{
          const active=Number(cases.find(el=>el.hasAttribute('data-active'))?.getAttribute('data-cd-index'))
          return [-1,1].map(side=>{
            const el=cases.find(node=>Number(node.getAttribute('data-cd-index'))===active+side)
            if (!el) return null
            const m=new DOMMatrixReadOnly(getComputedStyle(el).transform)
            const edge=el.querySelector('[class*="jewelEdges"] > i:nth-child('+(side<0?1:2)+')') as HTMLElement
            return {turn:m.m13, thickness:edge.offsetWidth}
          })
        })
        assert.ok(visibleDepth.every(side=>side && Math.abs(side.turn)>.15 && side.thickness>=12),'both neighboring cases keep depth as the rack moves')
        if(output) await stage.screenshot({path:join(output,'cd-'+name+'-turned-rack.png')})
        const archive = page.getByRole('region',{name:'本期药柜'})
        await archive.scrollIntoViewIfNeeded()
        await archive.locator('[data-cabinet-cd]').first().locator('[data-disc-art]').evaluate((el:HTMLImageElement) => el.decode())
        if (actualArt) await assertPrintedRims(page,archive)
        if(output) {
          await page.screenshot({path:join(output,'cd-'+name+'-disc-collection.png')})
          await archive.locator('[data-cd-shelf-row]').first().screenshot({path:join(output,'cd-'+name+'-disc-edge-detail.png')})
        }
        await stage.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
        const cabinetSource = archive.locator('[data-cabinet-cd]').first()
        const cabinetInspect = await verifyCaseHandoff(cabinetSource, false)
        await cabinetInspect.locator('[data-view="disc"]').waitFor()
        await verifyReturn(cabinetInspect)
        await stage.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
        const firstCase = stage.locator('[data-cd-index][data-active]')
        await verifyCaseHandoff(firstCase, true)
        await page.waitForFunction(() => document.querySelector('dialog[data-inspecting]') !== null)
        await page.waitForTimeout(565)
        if(output) await page.screenshot({path:join(output,'cd-'+name+'-open-wip.png')})
        const detail = page.getByRole('dialog').filter({has:page.getByRole('button',{name:'关闭奖品详情'})})
        await detail.waitFor()
        assert.equal(await stage.locator('[data-borrowed]').count(),1)
        const slot=stage.locator('[data-borrowed]')
        assert.equal(await slot.evaluate(el=>getComputedStyle(el).visibility),'hidden')
        assert.ok(await slot.evaluate(el=>el.getBoundingClientRect().width>0),'the empty slot keeps its footprint')
        assert.equal(await detail.locator('[data-inspect-lid] [class*="coverRule"]').count(),0)
        assert.equal(await detail.getByText('点击唱片，查看完整勋章',{exact:true}).count(),0)
        const reel = detail.locator('[data-inspect-reel]')
        await reel.and(detail.locator('[data-view="disc"]')).waitFor()
        if (!mobile) await page.waitForTimeout(10_100)
        assert.equal(await reel.getAttribute('data-view'),'disc','opening never auto-reveals the badge')
        const lid = (await detail.locator('[data-inspect-lid]').boundingBox())!
        assert.ok(lid.x >= 0 && lid.x + lid.width <= width, 'opened cover outside viewport: '+ JSON.stringify(lid))
        if(output) await page.screenshot({path:join(output,'cd-'+name+'-art-wip.png')})
        const discFace = detail.locator('[data-inspect-tray] [data-cd-disc-ink]')
        const freezeFoil = {style:'[data-inspect-tray] :is([data-disc-foil],canvas,[data-badge-museum-motion-foil]) {visibility:hidden!important}'}
        await reel.locator('img:not([alt=""]):not([hidden])').first().evaluate((img:HTMLImageElement)=>img.decode())
        await page.waitForTimeout(260)
        const beforeBounds=await discFace.boundingBox()
        const beforeFace=await discFace.screenshot(freezeFoil)
        await verifyDiscMorph(detail, false)
        if(output) await page.screenshot({path:join(output,'cd-'+name+'-badge-wip.png')})
        const inAirTexture=await reel.locator('[data-native-print]').elementHandle()
        assert.ok(inAirTexture,'revealed badge has a live plate')
        await returnFromBadge(reel)
        await detail.locator('[data-view="disc"]').waitFor()
        const seated=await reel.locator('[data-native-print]').evaluate((element,original)=>{
          const backing=element.closest('[data-inspect-tray]')?.querySelector('[data-print-replaced]')
          return {same:element===original,opacity:Number(getComputedStyle(element).opacity),holdsBacking:Boolean(backing)}
        },inAirTexture)
        assert.deepEqual(seated,{same:true,opacity:.84,holdsBacking:true},'no second fade or poster swap when seated')
        const printFit=await reel.evaluate(el=>{
          const art=el.querySelector<HTMLImageElement>('img:not([alt=""]):not([hidden])')!
          const poster=el.closest('[data-inspect-tray]')!.querySelector<HTMLImageElement>('[data-disc-art]')!
          const a=art.getBoundingClientRect(), b=poster.getBoundingClientRect()
          return {ratio:a.width/b.width, dx:a.x+a.width/2-b.x-b.width/2, dy:a.y+a.height/2-b.y-b.height/2}
        })
        assert.ok(Math.abs(printFit.ratio-1)<.065 && Math.abs(printFit.dx)<3 && Math.abs(printFit.dy)<(width<=600?5:3),
          'the still badge returns to the full-bleed imprint with the intentional mobile offset: '+JSON.stringify(printFit))
        assert.deepEqual(await discFace.boundingBox(),beforeBounds,'the disc returns to the exact same position')
        const afterFace=await discFace.screenshot(freezeFoil)
        if(output){await writeFile(join(output,'disc-'+name+'-before.png'),beforeFace);await writeFile(join(output,'disc-'+name+'-after.png'),afterFace)}
        const sharp=(await import('sharp')).default
        const frames=await Promise.all([beforeFace,afterFace].map(png=>sharp(png).removeAlpha().raw().toBuffer({resolveWithObject:true})))
        const [beforeRaster,afterRaster]=frames
        assert.deepEqual(afterRaster.info,beforeRaster.info,'seating never changes the physical disc bounds')
        const {width:discWidth,height:discHeight,channels}=beforeRaster.info
        const lowerEdge=Math.floor(discHeight*.81)*discWidth*channels
        // Browser subpixel compositing may vary by a few values on desktop.
        // A badge outline emerging below the disc changes a band of pixels.
        const bottomDelta=afterRaster.data.subarray(lowerEdge).reduce((sum,value,i)=>sum+Math.abs(value-beforeRaster.data[lowerEdge+i]),0)
        assert.ok(bottomDelta/(afterRaster.data.length-lowerEdge)<.45,'no visible badge outline appears at the bottom after seating')
        const delta=afterRaster.data.reduce((sum,value,i)=>sum+Math.abs(value-beforeRaster.data[i]),0)
        assert.ok(delta/afterRaster.data.length<1,'the rest of the disc stays visually aligned, allowing live reflections')
        await inAirTexture.dispose()
        if(output) await page.screenshot({path:join(output,'cd-'+name+'-disc-return.png')})
        await verifyDiscMorph(detail, false)
        const closePlate=await reel.locator('[data-native-print]').elementHandle()
        assert.ok(closePlate)
        await page.keyboard.press('Escape')
        await detail.locator('[data-inspect-landing]').waitFor({state:'attached'})
        await page.waitForTimeout(1020)
        assert.ok(await reel.locator('[data-native-print]').evaluate((element,original)=>element===original,closePlate),
          'direct close must keep the same plate as the lid starts closing')
        await closePlate.dispose()
        await detail.waitFor({state:'hidden'})
        assert.equal(await stage.locator('[data-borrowed]').count(),0)
        await page.getByRole('button',{name:/Recording Sessions II/}).click()
        await stage.locator('[data-cd-index] [data-cd-spine-title]').first().filter({hasText:'Recording Sessions II'}).waitFor({state:'attached'})
        const nextTitle = await stage.locator('[data-cd-spine-title]').allTextContents()
        assert.deepEqual(nextTitle,[second.title,second.title],'the next campaign owns both sides with no previous title')
        assert.equal(posts,0,'browsing and switching do not draw')
        await context.close(); continue
      }

      const checkCabinet = await verifyCaseHandoff(page.locator("[data-cabinet-cd]").first(), false)
      await checkCabinet.locator("[data-view=disc]").waitFor()
      await verifyReturn(checkCabinet)
      await stage.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}))
      const checkRack = await verifyCaseHandoff(stage.locator("[data-cd-index][data-active]"), true)
      await checkRack.locator("[data-view=disc]").waitFor()
      await verifyReturn(checkRack)
      assert.equal(posts, 0, "both inspections are read-only")
      await stage.scrollIntoViewIfNeeded()
      const startIndex=await stage.locator('[data-cd-index][data-active]').getAttribute('data-cd-index')
      // No wheel, swipe or button action: a visible rack must actually turn itself.
      await page.waitForFunction((i)=>document.querySelector('[data-cd-index][data-active]')?.getAttribute('data-cd-index')!==i,startIndex,{timeout:9000})
      await page.waitForTimeout(520)
      if(output)await page.screenshot({path:join(output,'cd-'+name+'-auto-browse.png')})
      await captureIdleAndBrowse(page,stage,mobile,name,output)
      assert.equal(posts,0,'opening and closing a sleeve does not use the draw API')
      if(mobile && name !== 'webkit') {
        const active=stage.locator('[data-cd-index][data-active]')
        const caseBox=(await active.boundingBox())!
        const originalY=await page.evaluate(()=>scrollY)
        const originalIndex=await active.getAttribute('data-cd-index')
        const touch=await page.context().newCDPSession(page)
        const x=caseBox.x+caseBox.width/2, y=caseBox.y+caseBox.height*.7
        await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
        for(let i=1;i<=10;i++) {
          await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-i*9}]})
          await page.waitForTimeout(14)
        }
        await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
        await touch.detach()
        await page.waitForFunction(start=>scrollY>start+15,originalY)
        assert.equal(await active.getAttribute('data-cd-index'),originalIndex,'vertical touch scrolls the document, not the disc rack')
        await stage.scrollIntoViewIfNeeded()
      }
      if (actualArt) {
        for (let attempt=0; attempt<7 && ((await stage.locator('[data-cd-index][data-active]').getAttribute('aria-label')) !== `查看奖品 ${samples[5]}`); attempt++) {
          await stage.getByRole('button',{name:'下一张 CD'}).click()
          await page.waitForTimeout(340)
        }
        const dynamic = stage.getByRole('button',{name:`查看奖品 ${samples[5]}`,exact:true})
        const beforePeek = posts
        if (mobile) await tapProjectedAlbum(page,dynamic); else await dynamic.click()
        await page.locator('dialog[data-inspecting]').waitFor()
        const details = page.getByRole('dialog').filter({has:page.getByRole('button',{name:'关闭奖品详情'})})
        await details.getByRole('button',{name:'查看完整勋章'}).click()
        await details.locator('img[data-badge-museum-motion]').evaluate((el:HTMLImageElement) => el.decode())
        await details.locator('[data-badge-museum-motion-foil]').waitFor({state:'visible'})
        await page.waitForTimeout(1250)
        if(output)await page.screenshot({path:join(output,'cd-'+name+'-gif-foil.png')})
        await details.getByRole('button',{name:'关闭奖品详情'}).click()
        await details.waitFor({state:'hidden'})
        assert.equal(posts,beforePeek,'opening a CD is only a preview, never a draw')
      }
      const archive=page.getByRole('region',{name:'本期药柜'})
      await archive.scrollIntoViewIfNeeded()
      const slots=archive.locator('[data-cabinet-cd]')
      assert.equal(await slots.count(),testPrizes.length,'authorized cabinet titles and the fee sleeve are kept without lock placeholders')
      const archiveRows=archive.locator('[data-cd-shelf-row]')
      const firstRow=await archiveRows.first().locator('[data-cabinet-cd]').count()
      assert.ok(mobile ? firstRow===3 : firstRow>=4 && firstRow<=8)
      assert.equal(await archive.getByRole('heading',{name:'本期药柜',exact:true}).count(),1)
      assert.doesNotMatch(await archive.innerText(),/已收藏|概率|\d\s*\/\s*\d/)
      const inkStyles = async (i:number) => archive.getByRole('button',{name:new RegExp(samples[i])}).locator('[data-disc-art]').evaluate(async (el:HTMLImageElement) => {
        await el.decode()
        const css=getComputedStyle(el)
        const disc = el.closest('[data-cd-disc]') as HTMLElement
        return {opacity:Number(css.opacity), filter:css.filter, fit:css.objectFit, hole:getComputedStyle(disc).maskImage.includes('radial-gradient'), bleed:Math.abs(disc.clientWidth - (el.parentElement?.clientWidth ?? 0)) <= 1}
      })
      const [colored, gray]=await Promise.all([inkStyles(0),inkStyles(1)])
      assert.deepEqual(colored,{opacity:.84,filter:'none',fit:'cover',hole:true,bleed:true})
      assert.deepEqual(gray,{opacity:.84,filter:'grayscale(1)',fit:'cover',hole:true,bleed:true})
      if (actualArt) await assertPrintedRims(page,archive)
      assert.equal(await archive.getByRole('button',{name:/隐藏验收样本/}).count(),0)
      assert.equal(await archive.evaluate(el=>el.scrollWidth>el.clientWidth),false)
      if(output)await page.screenshot({path:join(output,'cd-'+name+'-cabinet.png')})
      const archivePrizes = actualArt ? [samples[0],samples[1],samples[5]] : [samples[0],samples[1]]
      for (const title of archivePrizes) {
        const source=archive.getByRole('button',{name:new RegExp(title)})
        await source.scrollIntoViewIfNeeded()
        const offset=await page.evaluate(()=>scrollY)
        if(mobile)await source.tap();else await source.click()
        const open=page.getByRole('dialog',{name:title+'勋章收藏卡',exact:true})
        await open.waitFor()
        const trayPrint = open.locator('[class*="inspectFlight"] [data-printed]')
        await open.locator('[data-inspect-reel] img').first().waitFor({state:'attached'})
        assert.ok(await trayPrint.evaluate(el=>getComputedStyle(el).maskImage.includes('radial-gradient')),'the raised physical disc keeps the same actual hole')
        await page.waitForTimeout(1050)
        assert.doesNotMatch(await open.innerText(),/概率|已收藏/)
        await verifyDiscMorph(open, false)
        if (actualArt && title===samples[5]) {
          const animatedFoil = open.locator('[data-badge-museum-motion-foil]')
          await animatedFoil.waitFor({state:'visible'})
          await page.waitForTimeout(350)
          const foilBounds = await animatedFoil.boundingBox()
          assert.ok(foilBounds)
          const region = { left:Math.floor(foilBounds.x + 1), top:Math.floor(foilBounds.y + 1), width:Math.floor(foilBounds.width - 2), height:Math.floor(foilBounds.height - 2) }
          const sharp = (await import('sharp')).default
          // Crop captured full frames in memory. Browser-side element cropping
          // changes compositor viewports and would interrupt the live recording.
          const frame = async () => sharp(await page.screenshot()).extract(region).raw().toBuffer()
          const firstFrame = await frame()
          await page.waitForTimeout(180)
          assert.notDeepEqual(await frame(),firstFrame,'the launched GIF/foil area changes on screen, not just its markup')
          if(output)await page.screenshot({path:join(output,'cd-'+name+'-cabinet-gif.png')})
        } else if(output)await page.screenshot({path:join(output,'cd-'+name+'-cabinet-art.png')})
        if(mobile) await page.goBack()
        else await page.keyboard.press('Escape')
        await open.waitFor({state:'hidden'})
        assert.ok(Math.abs((await page.evaluate(()=>scrollY))-offset)<3)
        assert.ok(await source.evaluate(el=>document.activeElement===el))
        assert.equal(posts,0,'cabinet browsing does not call the debit endpoint')
      }
      await stage.scrollIntoViewIfNeeded()
      for(const nextTier of cdTiers) {
        tier=nextTier
        await stage.evaluate(element => {
          element.removeAttribute('data-qa-rarity')
          const trace = new Set<string>()
          const phases = new MutationObserver(() => {
            trace.add(element.getAttribute('data-stage') || '-')
            element.setAttribute('data-qa-observed', [...trace].join(','))
            if (element.getAttribute('data-stage') === 'RARITY_REVEAL' && element.getBoundingClientRect().height > 0) {
              element.setAttribute('data-qa-rarity', 'seen')
              phases.disconnect()
            }
          })
          phases.observe(element,{attributes:true,attributeFilter:['data-stage']})
        })
        serverReady=false
        await page.getByRole('button',{name:'执药 1 次',exact:true}).click()
        await stage.getByText('正在确认执药结果').waitFor()
        assert.equal(await stage.getAttribute('data-drawing'),null)
        // The real mobile scroll can leave only a small edge of the stage
        // visible after tapping transport. Settle the camera's actual viewport
        // before releasing the server response to test the animated branch.
        await stage.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}))
        await page.waitForFunction(() => {
          const box = document.querySelector('[data-stage]')?.getBoundingClientRect()
          return box && box.top >= 0 && box.bottom <= innerHeight
        })
        serverReady=true
        const final=page.getByRole('dialog').filter({has:page.getByRole('button',{name:'关闭结果'})})
        await assertDrawCase(stage,first.title)
        if (output && nextTier==='gold') {
          await page.waitForFunction(()=>document.querySelector('[data-stage="CHARGING"] [data-draw-case-title]'))
          await page.screenshot({path:join(output,'cd-'+name+'-mystery-first.png')})
        }
        await page.waitForFunction(()=>document.querySelector('[data-qa-rarity="seen"]'),undefined,{timeout:22000}).catch(async error => {
          const state = await stage.evaluate(el => ({ history:el.getAttribute('data-qa-observed'), visible:el.getAttribute('data-animate'), drawing:el.getAttribute('data-drawing'), phase:el.getAttribute('data-stage'), bounds:el.getBoundingClientRect().toJSON(), docHidden:document.hidden }))
          throw new Error(`No visible ${nextTier} rarity animation in ${name}: ${JSON.stringify(state)}`,{cause:error})
        })
        if (output) await page.screenshot({path:join(output,'cd-'+name+'-'+nextTier+'-charge.png')})
        const awardNode=await stage.locator('[data-shared-award] [data-cd-prize-type]').elementHandle()
        await awardNode?.evaluate(node=>{
          const host=node.parentElement!
          let prior:DOMRect|undefined
          const frame=setInterval(()=>{
            if(host.closest('[data-collection-receipt]')){
              const result=host.getBoundingClientRect()
              if(prior) host.dataset.qaHandoffDelta=String(Math.hypot(result.x+result.width/2-prior.x-prior.width/2,result.y+result.height/2-prior.y-prior.height/2))
              clearInterval(frame)
              return
            }
            prior=host.getBoundingClientRect()
          },16)
          setTimeout(()=>clearInterval(frame),2400)
        })
        await final.waitFor()
        const finalArt=final.locator('.angel-gift-result-entry [data-cd-prize-type="BADGE"]')
        await finalArt.waitFor()
        assert.ok(awardNode && await finalArt.evaluate((node,before)=>node===before,awardNode),'the reveal and receipt retain the same live artwork node')
        await awardNode?.dispose()
        const flightDelta=await final.locator('[data-shared-award]').getAttribute('data-qa-handoff-delta')
        if(flightDelta) assert.ok(Number(flightDelta)<90,'the first receipt frame starts near the exact reveal position rather than jumping across the page')
        assert.equal(await final.locator('[data-shared-award] [data-cd-prize-type]').count(),1)
        assert.ok((await final.innerText()).includes(testPrizes[cdTiers.indexOf(nextTier)].title),'receipt names the actual awarded badge')
        await final.getByText('已收入你的唱片收藏柜',{exact:true}).waitFor()
        await final.getByRole('button',{name:'查看完整勋章'}).waitFor()
        await final.locator('[data-result-disc] [data-view="disc"]').waitFor()
        if(output)await page.screenshot({path:join(output,'cd-'+name+'-receipt-'+nextTier+'.png')})
        if (nextTier==='gold') {
          await final.getByText('No.00027',{exact:true}).waitFor()
          const dialogFonts=await final.evaluate(el=>[el.querySelector('h2'),...el.querySelectorAll('button,[class*="resultMeta"] span')].filter(Boolean).map(node=>getComputedStyle(node!).fontFamily))
          assert.ok(dialogFonts.length>2 && dialogFonts.every(font=>font===textFonts.pageFont),'the receipt uses the same site font')
          const heads = await final.evaluate(el=> {
            const b=el.getBoundingClientRect(), h=el.querySelector('h2')!.getBoundingClientRect()
            return { width:b.width,height:b.height,cx:(b.left+b.right)/2,heading:(h.left+h.right)/2 }
          })
          assert.ok(heads.width<=471&&heads.height<545)
          assert.ok(Math.abs(heads.cx-heads.heading)<2)
          if(output)await page.screenshot({path:join(output,'cd-'+name+'-new-medal.png')})
        }
        await page.waitForTimeout(650)
        await final.getByRole('button',{name:'关闭结果'}).click()
        await page.waitForFunction(()=>document.querySelector('[data-stage="IDLE"]'))
        await page.waitForTimeout(300)
      }
      assert.ok(!requestedPaths.includes('/qa-hidden-protected.svg'),'locked cover never loads before a confirmed award')
      for (const count of [5,10]) {
        receiptMode='hidden'
        const before: number = posts
        await page.getByRole('button',{name:`执药 ${count} 次`,exact:true}).click()
        await page.getByRole('button',{name:'继续抽取',exact:true}).click()
        await stage.scrollIntoViewIfNeeded()
        const batch=stage.getByRole('region',{name:'逐盘揭晓实际抽奖结果'})
        await batch.waitFor({timeout:20000}).catch(async (error) => {
          const state = await stage.evaluate((element) => ({ stage: element.getAttribute('data-stage'), animate: element.getAttribute('data-animate'), drawing: element.getAttribute('data-drawing'), y: element.getBoundingClientRect().y }))
          throw new Error(`Batch ${count} did not reveal in ${name}: ${JSON.stringify(state)}`, {cause:error})
        })
        assert.equal(await stage.getAttribute('data-hidden-draw'),'true','a mixed confirmed draw uses hidden scene priority')
        assert.equal(await batch.getByRole('button',{name:/揭晓唱片/}).count(),count)
        await batch.getByRole('button',{name:'揭晓唱片 4'}).click()
        await page.waitForTimeout(690)
        await batch.getByRole('button',{name:'全部揭晓'}).click()
        await page.waitForTimeout(820)
        if(output)await page.screenshot({path:join(output,'cd-'+name+'-batch'+count+'.png')})
        await batch.getByRole('button',{name:'查看执药结果'}).click()
        const result=page.getByRole('dialog').filter({has:page.getByRole('button',{name:'关闭结果'})})
        assert.equal(await result.locator('.angel-gift-result-entry').count(),count)
        assert.equal(await result.locator('.angel-gift-result-entry[data-rarity="hidden"]').count(),2)
        await result.getByRole('button',{name:'隐藏唱片验收样本 2',exact:true}).click()
        assert.equal(await result.getAttribute('data-rarity'),'hidden')
        await result.getByRole('button',{name:'查看完整勋章'}).click()
        await result.getByRole('button',{name:'恢复圆形唱片'}).waitFor()
        await result.getByRole('button',{name:'恢复圆形唱片'}).click({timeout:3000})
        assert.match(await result.innerText(),new RegExp('−'+7*count+' 挂号费'))
        if(output)await page.screenshot({path:join(output,'cd-'+name+'-receipt-batch'+count+'.png')})
        await page.waitForTimeout(500)
        await result.getByRole('button',{name:'关闭结果'}).click()
        assert.equal(posts-before,1)
      }

      receiptMode='hidden'
      tier='white'
      await page.getByLabel('跳过动画',{exact:true}).check()
      await page.getByRole('button',{name:'执药 1 次',exact:true}).click()
      const hiddenSingle=page.getByRole('dialog').filter({has:page.getByRole('button',{name:'关闭结果'})})
      await hiddenSingle.getByRole('heading',{name:'隐藏唱片入柜',exact:true}).waitFor()
      await hiddenSingle.getByText('你发现了一张隐藏唱片',{exact:true}).waitFor()
      assert.doesNotMatch(await hiddenSingle.innerText(),/普通/)
      if(output)await page.screenshot({path:join(output,'cd-'+name+'-receipt-hidden.png')})
      await hiddenSingle.getByRole('button',{name:'返回唱片柜'}).click()
      await hiddenSingle.waitFor({state:'hidden'})
      await page.getByLabel('跳过动画',{exact:true}).uncheck()
      receiptMode='duplicate'
      tier='white'
      await page.getByRole('button',{name:'执药 1 次',exact:true}).click()
      await page.getByRole('button',{name:'直接查看结果'}).click()
      const duplicate=page.getByRole('dialog').filter({has:page.getByRole('button',{name:'关闭结果'})})
      await duplicate.getByText('隐藏款',{exact:true}).waitFor()
      assert.match(await duplicate.innerText(),/余药 \+1/)
      assert.doesNotMatch(await duplicate.innerText(),/已收入|隐藏唱片入柜/)
      if(output)await page.screenshot({path:join(output,'cd-'+name+'-receipt-hidden-duplicate.png')})
      await duplicate.getByRole('button',{name:'收下唱片',exact:true}).click()
      await duplicate.waitFor({state:'hidden'})
      receiptMode='normal'
      await page.getByLabel('跳过动画',{exact:true}).check()
      await page.getByRole('button',{name:'执药 1 次',exact:true}).click()
      await page.getByRole('button',{name:'关闭结果'}).waitFor()
      assert.equal(await stage.getAttribute('data-drawing'),null)
      await page.getByRole('button',{name:'关闭结果'}).click()
      await page.getByLabel('跳过动画',{exact:true}).uncheck()
      await page.emulateMedia({reducedMotion:'reduce'})
      skipFirst=true
      await page.getByRole('button',{name:'执药 1 次',exact:true}).click()
      await page.getByRole('alert').getByText(/尚未确认/).waitFor()
      const settledPosts=posts
      await page.getByRole('button',{name:'恢复上次结果',exact:true}).click()
      await page.getByRole('button',{name:'关闭结果'}).click()
      assert.equal(reads,1)
      assert.equal(posts,settledPosts)
      await page.getByRole('button',{name:/Recording Sessions II/}).click()
      await stage.getByRole('button',{name:'查看奖品 独立第二期 · 74 挂号费'}).waitFor()
      assert.equal(await stage.getByRole('button',{name:new RegExp(samples[0])}).count(),0)
      await page.emulateMedia({reducedMotion:'no-preference'})
      await stage.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      await page.waitForFunction(()=>document.querySelector('[data-stage][data-animate="true"]'))
      await page.getByLabel('跳过动画',{exact:true}).uncheck()
      serverReady=false
      await page.getByRole('button',{name:'执药 1 次',exact:true}).click()
      await stage.getByText('正在确认执药结果').waitFor()
      await stage.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
      serverReady=true
      await assertDrawCase(stage,second.title)
      assert.equal(await stage.getByText(first.title,{exact:true}).count(),0)
      if (output) {
        await page.waitForFunction(()=>document.querySelector('[data-stage="CHARGING"] [data-draw-case-title]'))
        await page.screenshot({path:join(output,'cd-'+name+'-mystery-second.png')})
      }
      await page.getByRole('button',{name:'关闭结果'}).click()
      assert.deepEqual(errors,[])
      assert.ok(!requestedPaths.some(path=>/museum-signature|\.woff2\?.*cd/i.test(path)),'art-only previews do not fetch a separate presentation font')
      const video=page.video()
      await context.close()
      if (output && video) await video.saveAs(join(output,'angel-gift-cd-'+name+'.webm'))
      assert.equal(posts,11)
      assert.equal(receipts.size,11)
      assert.equal(totalCount,24)
      assert.equal(balance,1832)
      evidence.push({name,posts,reads,receiptCount:receipts.size,balance,totalCount,fixture:true,errors})
      const adminContext = await browser.newContext({viewport:{width,height},isMobile:mobile,hasTouch:mobile})
      try {
        const admin = await adminContext.newPage()
        const adminRequests:string[] = []
        await adminContext.route(origin+'/**', async route => {
          const path=new URL(route.request().url()).pathname
          if (path==='/admin.js') return route.fulfill({body:bundle.adminJs,contentType:'application/javascript'})
          if (path==='/admin.css') return route.fulfill({body:bundle.adminCss,contentType:'text/css'})
          if (path==='/qa-custom-sleeve.svg' || path.startsWith('/qa-badge-')) return route.fulfill({body:sampleArt(0),contentType:'image/svg+xml'})
          if (path.startsWith('/api/')) { adminRequests.push(route.request().method()+' '+path); return route.fulfill({status:404}) }
          return route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/admin.css"><body><div id="root"></div><script defer src="/admin.js"></script></body></html>'})
        })
        await admin.goto(origin+'/admin-cd-preview')
        await admin.bringToFront()
        for (const [index,title] of [first.title,longPreviewTitle].entries()) {
          await admin.getByRole('button',{name:index===0?'预览第一期':'预览第二期',exact:true}).click()
          await admin.locator('summary').filter({hasText:'CD 收藏架视觉配置'}).click()
          const adminStage=admin.getByRole('region',{name:'天使的礼物 CD 收藏架'})
          await admin.locator('[data-preview-tier="white"]').click()
          await adminStage.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
          await assertDrawCase(adminStage,title)
          if (index===1) {
            assert.equal(await adminStage.getByText(first.title,{exact:true}).count(),0)
            assert.equal(await adminStage.locator('[class*="mysteryBackdrop"]').count(),1)
            await admin.waitForFunction(()=>document.querySelector('[data-stage="CHARGING"] [data-draw-case-title]'))
            if (output) await admin.screenshot({path:join(output,'cd-'+name+'-admin-long-mystery.png')})
          }
          await admin.getByRole('region',{name:'模拟揭晓结果'}).waitFor()
        }
        assert.deepEqual(adminRequests,[],'admin playback never touches a production draw/write endpoint')
      } finally { await adminContext.close() }
    } finally { await browser.close() }
  }
  if (output && !(screenshotOnly || motionOnly || deckOnly || topOnly)) await writeFile(join(output,'cd-browser-verification.json'),JSON.stringify(evidence,null,2))
})

async function assertDrawCase(stage: ReturnType<Page['locator']>, title: string) {
  const caption = stage.locator('[data-draw-case-title]')
  await caption.waitFor({state:'attached'})
  assert.equal(await caption.textContent(),title,'the sealed case displays the selected campaign title, not the site title, shelf label or the prize')
  const emblem = await caption.evaluate(el => {
    const disc = el.parentElement?.querySelector('[data-draw-disc-mark]')
    if (!disc) return null
    const ink = getComputedStyle(disc), words = getComputedStyle(el)
    return {round:ink.borderRadius, rings:ink.backgroundImage.includes('repeating-radial-gradient'), diffraction:ink.backgroundImage.includes('conic-gradient'),
      openSpindle:ink.maskImage.includes('radial-gradient'), lines:words.webkitLineClamp, textAlign:words.textAlign, wrap:words.overflowWrap,
      clipped:el.scrollHeight-el.clientHeight>1}
  })
  assert.deepEqual(emblem,{round:'50%',rings:true,diffraction:true,openSpindle:true,lines:title.length>22?'3':'2',textAlign:'center',wrap:'anywhere',clipped:false},
    'the actual case cover renders a circular etched CD mark, clear spindle and compact responsive campaign-name layout')
}

async function assertPrintedRims(page: Page, archive: ReturnType<Page['locator']>) {
  // Sample the shipped renderer with the real color/gray badge fixtures.
  // A continuous white or silver halo would exceed the ring threshold;
  // real highlights in the original artwork are not forbidden.
  const firstRow = archive.locator('[data-cd-shelf-row]').first()
  const sites = [0, 1].map(i=>firstRow.locator('[data-cd-disc]').nth(i))
  for (const site of sites) {
    await site.scrollIntoViewIfNeeded()
    assert.equal(await site.evaluate(el=>getComputedStyle(el).borderTopWidth),'0px')
  }
  const boxes = await Promise.all(sites.map(site=>site.boundingBox()))
  const sharp = (await import('sharp')).default
  const {data,info}=await sharp(await page.screenshot()).ensureAlpha().raw().toBuffer({resolveWithObject:true})
  for (const b of boxes) {
    assert.ok(b && b.x>=0 && b.y>=0 && b.x+b.width<=info.width && b.y+b.height<=info.height)
    let pale=0, sampled=0
    for(const radius of [.91,.96]) for(let i=0;i<48;i++) {
      const angle=i*Math.PI/24
      const x=Math.floor(b.x+b.width*(.5+.5*radius*Math.cos(angle)))
      const y=Math.floor(b.y+b.height*(.5+.5*radius*Math.sin(angle)))
      const off=(y*info.width+x)*info.channels
      const rgb=[data[off],data[off+1],data[off+2]]
      if (Math.min(...rgb)>195 && Math.max(...rgb)-Math.min(...rgb)<45) pale++
      sampled++
    }
    assert.ok(pale/sampled<=.12,`continuous pale outer disc rim: ${pale}/${sampled}`)
  }
}

async function tapProjectedAlbum(page: Page, album: ReturnType<Page['locator']>) {
  // A real tap targets the projected center during tilt/momentum. WebKit's
  // locator.tap requires a static box, which is not a real UI requirement.
  const readPoint = () => album.evaluate(el => {
    let b = el.getBoundingClientRect()
    if (b.top < 0 || b.bottom > innerHeight) {
      el.scrollIntoView({block:'center',behavior:'instant'})
      b = el.getBoundingClientRect()
    }
    const x = b.x + b.width / 2, y = b.y + b.height / 2
    const hit = document.elementFromPoint(x,y)
    return {x,y, matches: hit?.closest('[data-cd-index]') === el, selected: el.getAttribute('data-cd-index'), hit: hit?.outerHTML.slice(0,220), dimensions: [innerWidth,innerHeight]}
  })
  let point = await readPoint()
  const deadline = Date.now() + 2000
  while (!point.matches && Date.now() < deadline) {
    await page.waitForTimeout(45)
    point = await readPoint()
  }
  assert.ok(point.matches,`the selected CD’s projected center must really receive a tap: ${JSON.stringify(point)}`)
  await page.touchscreen.tap(point.x,point.y)
  return point.selected
}

async function captureIdleAndBrowse(page: Page, stage: ReturnType<Page['getByRole']>, mobile: boolean, name: string, out: string|undefined) {
  await stage.scrollIntoViewIfNeeded()
  await page.waitForTimeout(520)
  const album = stage.locator('[data-cd-index][data-active]')
  const initialPosition=await album.getAttribute('data-cd-index')
  const box = (await album.boundingBox())!
  const x = box.x+box.width*.61, y=box.y+box.height*.49
  if (mobile && name !== 'webkit') {
    const cdp = await page.context().newCDPSession(page)
    const point=(x:number,y:number)=>({x,y})
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point(x,y)]})
    for(let i=1;i<=12;i++) { await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point(x-i*9,y)]});await page.waitForTimeout(12) }
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await cdp.detach()
  } else if(!mobile) {
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x-150,y,{steps:12})
    await page.mouse.up()
  } else await stage.getByRole('button',{name:'下一张 CD'}).click()
  await page.waitForTimeout(550)
  assert.notEqual(await album.getAttribute('data-cd-index'),initialPosition,'drag or touch flips into next cover')
  const current = mobile ? await tapProjectedAlbum(page,album) : await album.getAttribute('data-cd-index')
  if (!mobile) await album.click()
  await page.waitForFunction(() => document.querySelector('dialog[data-inspecting]') !== null)
  if(out)await page.screenshot({path:join(out,'cd-'+name+'-opened-case.png')})
  const details = page.getByRole('dialog').filter({has:page.getByRole('button',{name:'关闭奖品详情'})})
  await details.waitFor()
  assert.doesNotMatch(await details.innerText(),/概率|已收藏/)
  await details.locator('[data-inspect-reel] img').first().waitFor({state:'attached'})
  // Staying inside a modal for longer than an idle turnover must not move the rack.
  await page.waitForTimeout(DEFAULT_CD_THEME.idleInterval + 180)
  assert.equal(await album.getAttribute('data-cd-index'),current)
  await verifyDiscMorph(details)
  if(out)await page.screenshot({path:join(out,'cd-'+name+'-details.png')})
  await page.keyboard.press('Escape')
  await details.waitFor({state:'hidden'})
  assert.equal(await album.getAttribute('data-cd-index'),current)
}

async function verifyDiscMorph(dialog: import('playwright').Locator, reverse = true) {
  const reel = dialog.locator('[data-inspect-reel]')
  await reel.and(dialog.locator('[data-view="disc"]')).waitFor()
  const button = reel.getByRole('button')
  assert.equal(await button.evaluate(el=>getComputedStyle(el).backgroundColor),'rgba(0, 0, 0, 0)','click target must not cover disc print')
  const activeGif = reel.locator('img[data-badge-museum-motion][aria-hidden="false"]')
  const artwork = await activeGif.count() ? activeGif : reel.locator('img:not([aria-hidden="true"]):not([hidden])').first()
  await artwork.evaluate((el:HTMLImageElement)=>el.decode())
  const image = await artwork.elementHandle()
  assert.ok(image)
  await button.click()
  await reel.and(dialog.locator('[data-view="badge"]')).waitFor()
  const style = await reel.evaluate(el => {
    const texture = el.firstElementChild!
    const computed = getComputedStyle(texture)
    return { outer:computed.getPropertyValue('--ecfc-inspect-outer').trim(), hole:computed.getPropertyValue('--ecfc-inspect-hole').trim(), filter:computed.filter, mask:computed.maskImage }
  })
  assert.deepEqual(style,{outer:'148%',hole:'-2%',filter:'none',mask:'none'})
  assert.ok(await artwork.evaluate((element, previous)=>element === previous,image),'the same texture element survives the reveal')
  assert.ok(await artwork.evaluate(el=>!(el as HTMLImageElement).currentSrc.includes('thumb-sm')),'expanded badge never uses the printed CD thumbnail')
  if(reverse) {
    await returnFromBadge(reel)
    await reel.and(dialog.locator('[data-view="disc"]')).waitFor()
    assert.ok(await artwork.evaluate((element, previous)=>element === previous,image),'the same texture element survives the return')
  }
  await image.dispose()
}

async function verifyReceiptDepth(receipt:import('playwright').Locator) {
  const opticalDepth=await receipt.locator('[data-result-disc]').evaluate(root=>{
    const lid=root.querySelector('[data-inspect-lid]')!
    const shell=lid.parentElement!
    const plane=root.querySelector('[data-result-reel-plane]')!
    const reel=plane.firstElementChild!
    const lidMatrix = new DOMMatrixReadOnly(getComputedStyle(lid).transform)
    const freeEdge = lidMatrix.transformPoint(new DOMPoint((lid as HTMLElement).offsetWidth, 0))
    const layer = getComputedStyle(plane), caseLayer = getComputedStyle(shell)
    return {sameParent: plane.parentElement === shell.parentElement, reelInPlane: reel.parentElement === plane,
      depth: freeEdge.z, awardZ:Number(layer.zIndex), caseZ:Number(caseLayer.zIndex), shellPose:caseLayer.transform,
      awardPose:layer.transform}
  })
  assert.ok(opticalDepth.sameParent && opticalDepth.reelInPlane)
  assert.ok(opticalDepth.depth < -40,'opened glass rotates away from the reward, not toward it')
  assert.ok(opticalDepth.awardZ>opticalDepth.caseZ,'case and lid are always painted below the reward, including its overlap')
  assert.equal(opticalDepth.awardPose,opticalDepth.shellPose,'independent surfaces retain the same tray pose')
}

async function makeAnimatedFixture() {
  const sharp=(await import('sharp')).default
  const width=576,pageHeight=366,pages=3,height=pageHeight*pages
  const rgba=new Uint8Array(width*height*4)
  for(let frame=0;frame<pages;frame++) for(let y=0;y<pageHeight;y++) for(let x=0;x<width;x++) {
    if ((x/6-47)**2/2050+(y/6-29)**2/785>1 || (x/6<19&&y/6<17+frame*4)) continue
    const p=(width*(frame*pageHeight+y)+x)*4
    rgba.set([frame===0?245:18,frame===1?245:18,frame===2?245:18,255],p)
  }
  return sharp(rgba,{raw:{width,height,channels:4,pageHeight}}).gif({delay:[180,220,160],loop:0}).toBuffer()
}

async function verifyAnimatedDisc(page:Page, details:import('playwright').Locator,name:string,gifRequests:()=>number) {
  const reel=details.locator('[data-inspect-reel]')
  const gif=reel.locator('img[data-badge-museum-motion][aria-hidden="false"]')
  await reel.and(details.locator('[data-view="disc"]')).waitFor()
  const toggle=reel.locator('button')
  assert.equal(await toggle.isEnabled(),true,'static disc is immediately interactive; no GIF loading gate')
  const still=reel.locator('img:not([aria-hidden="true"]):not([hidden])').first()
  await still.evaluate(async(el:HTMLImageElement)=>{await el.decode()})
  await page.waitForFunction(()=>Array.from(document.querySelectorAll('dialog[data-inspecting] [data-inspect-reel] img')).some(img=>(img as HTMLImageElement).naturalWidth===576))
  assert.equal(await gif.count(),0,'opened CD stays static')
  await page.waitForTimeout(1600)
  assert.equal(await gif.count(),0,'remaining on the round CD never auto-starts GIF')
  assert.equal(gifRequests(),0,'opening and waiting for HD poster does not request GIF bytes')
  await details.locator('[data-inspect-lid]').dispatchEvent('click')
  assert.equal(await reel.getAttribute('data-view'),'disc','the lid does not reveal a badge')
  await toggle.click()
  await reel.and(details.locator('[data-view="badge"]')).waitFor()
  await gif.waitFor()
  await details.locator('[data-badge-museum-motion-foil]').waitFor()
  const node=await gif.elementHandle()
  assert.ok(node)
  const initial=await gif.evaluate((el:HTMLImageElement)=>({src:el.currentSrc,w:el.naturalWidth,h:el.naturalHeight}))
  assert.deepEqual([initial.w,initial.h],[576,366])
  assert.equal(gifRequests(),1,'only the expanded badge requests its immutable original GIF')
  const sharp=(await import('sharp')).default
  async function visiblePalette() {
    const bounds=(await reel.boundingBox())!
    const region={left:Math.round(bounds.x+bounds.width*.68),top:Math.round(bounds.y+bounds.height*.46),width:Math.round(bounds.width*.08),height:Math.round(bounds.height*.09)}
    const seen=new Set<number>()
    for(let i=0;i<8;i++){
      const {data,info}=await sharp(await page.screenshot()).extract(region).removeAlpha().raw().toBuffer({resolveWithObject:true})
      const colors=[0,0,0]
      for(let i=0;i<data.length;i+=info.channels) for(let c=0;c<3;c++) if(data[i+c]>100&&data[i+c]>data[i+(c+1)%3]+32&&data[i+c]>data[i+(c+2)%3]+32) colors[c]++
      const c=colors.findIndex(n=>n>12)
      if(c>=0)seen.add(c)
      if(seen.size>=2)break
      await page.waitForTimeout(128)
    }
    assert.ok(seen.size>=2,'the browser composites distinct GIF frames in this shape, not a thumbnail')
  }
  await visiblePalette()
  if(output) await page.screenshot({path:join(output,'v4-gif-'+name+'-badge.png')})
  await verifyManualTurn(page,reel,name==='mobile')
  const raised = await reel.evaluate(el=>Array.from(new DOMMatrixReadOnly(getComputedStyle(el).transform).toFloat64Array()))
  await returnFromBadge(reel)
  const returning = reel.and(details.locator('[data-returning-disc]'))
  await returning.waitFor()
  const inAir=await returning.evaluate(el=>{
    const plate=el.querySelector('[data-native-print]')!
    const art=plate.querySelector('figure,.art')!
    // Sample the actual CSS transition timeline, independent of software-rendered
    // screenshot/Playwright timing on a slow worker.
    const transitions=el.getAnimations({subtree:true}).filter(a=>a instanceof CSSTransition)
    const times=transitions.map(a=>a.currentTime)
    transitions.forEach(a=>{a.currentTime=230})
    const result={transform:Array.from(new DOMMatrixReadOnly(getComputedStyle(el).transform).toFloat64Array()),hole:getComputedStyle(plate).getPropertyValue('--ecfc-inspect-hole').trim(),artScale:new DOMMatrixReadOnly(getComputedStyle(art).transform).a}
    transitions.forEach((a,i)=>{a.currentTime=times[i]})
    return result
  })
  assert.ok(inAir.transform.every((value,index)=>Math.abs(value-raised[index])<.01),'the badge stays at the viewing position while its center hole forms')
  assert.ok(parseFloat(inAir.hole)>0,'the disc aperture starts forming before the reward moves toward the tray')
  assert.ok(Math.abs(inAir.artScale-1)<.02,'the disc art must not enlarge in the air: '+inAir.artScale)
  const scalePath=await returning.evaluate(el=>{
    const art=el.querySelector('[data-native-print] > :is(figure,.art)')!
    const animations=el.getAnimations()
    const previous=animations.map(animation=>animation.currentTime)
    const result=[0,120,230,460,535,595,675,755,880].map(ms=>{
      for(const animation of animations)animation.currentTime=ms
      const parent=new DOMMatrixReadOnly(getComputedStyle(el).transform)
      const child=new DOMMatrixReadOnly(getComputedStyle(art).transform)
      return Math.hypot(parent.m11,parent.m12,parent.m13)*child.a
    })
    animations.forEach((animation,index)=>{animation.currentTime=previous[index]})
    return result
  })
  assert.ok(Math.max(...scalePath)<=Math.max(scalePath[0],scalePath.at(-1)!)+.015,'no transient zoom above the two intended poses: '+JSON.stringify(scalePath))
  await reel.and(details.locator('[data-view="disc"]')).waitFor()
  assert.equal(await gif.count(),0,'returning to disc stops GIF and restores the same HD poster')
  assert.ok(await still.evaluate((el:HTMLImageElement)=>el.currentSrc.endsWith('/qa-detail-poster.webp')))
  const beforeClose=await page.evaluate(()=>scrollY)
  await toggle.click()
  await page.keyboard.press('Escape')
  await details.waitFor({state:'hidden'})
  assert.ok(Math.abs((await page.evaluate(()=>scrollY))-beforeClose)<3,'closing mid-morph restores page position')
  await node.dispose()
}

async function returnFromBadge(reel:import('playwright').Locator) {
  const manual=reel.locator('[data-badge-turnable]')
  if(await manual.count()) await manual.click()
  else await reel.getByRole('button').click()
}

async function verifyManualTurn(page:Page,reel:import('playwright').Locator,mobile:boolean) {
  const surface=reel.locator('[data-badge-turnable]')
  const art=surface.locator('[class*="artArea"]')
  const b=(await surface.boundingBox())!
  const x=Math.round(b.x+b.width/2),y=Math.round(b.y+b.height/2)
  const touch=mobile ? await page.context().newCDPSession(page) : null
  if(touch) {
    await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
    await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+46,y:y-14}]})
  } else {
    await page.mouse.move(x,y)
    await page.mouse.down()
    await page.mouse.move(x+46,y-14,{steps:6})
  }
  await page.waitForFunction(selector=>Math.abs(parseFloat((document.querySelector(selector) as HTMLElement)?.style.getPropertyValue('--badge-yaw')))>2,'[data-badge-turnable] [class*="artArea"]')
  assert.ok(Math.abs(await art.evaluate(el=>parseFloat((el as HTMLElement).style.getPropertyValue('--badge-yaw'))))>2,'drag reaches the original medal renderer without using gyro')
  if(touch) {
    await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    await touch.detach()
  } else await page.mouse.up()
  assert.equal(await reel.getAttribute('data-view'),'badge','dragging does not collapse the medal')
}

async function verifyIntegratedTransport(page:Page,mobile:boolean,name:string) {
  const deck=page.locator('[data-cd-deck]')
  const tray=deck.locator('[data-cd-drop-target]')
  const latch=deck.getByRole('button',{name:'收起唱片机',exact:true})
  const stage=page.getByRole('region',{name:'天使的礼物 CD 收藏架'})
  const dialog=page.locator('dialog[open][data-inspecting]')
  const cabinet=page.locator('[data-cabinet-cd]:not([data-disc-in-player])').first()
  const touch=mobile?await page.context().newCDPSession(page):undefined
  const cueCount=()=>page.evaluate(()=>(window as typeof window & { fixtureMechanicalStarts?:number }).fixtureMechanicalStarts || 0)
  async function take(source:import('playwright').Locator,complete=true) {
    await source.scrollIntoViewIfNeeded()
    const box=(await source.boundingBox())!
    const x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2)
    if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
    else {await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+10,y)}
    await tray.and(page.locator('[data-drop-state="armed"]')).waitFor()
    await page.locator('[data-deck-ghost]').waitFor()
    if(!complete) {
      if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]})
      else {await page.keyboard.press('Escape');await page.mouse.up()}
      await page.locator('[data-deck-ghost]').waitFor({state:'hidden'})
      return
    }
    const m=(await tray.boundingBox())!
    const mx=Math.round(m.x+m.width*.48),my=Math.round(m.y+m.height*.5)
    if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:mx,y:my}]})
    else await page.mouse.move(mx,my,{steps:7})
    await tray.and(page.locator('[data-drop-state="over"]')).waitFor()
    if(touch)await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
    else await page.mouse.up()
    await tray.and(page.locator('[data-transport="loading"]')).waitFor()
    await tray.and(page.locator('[data-transport="seated"]')).waitFor()
    await page.locator('[data-deck-ghost]').waitFor({state:'hidden'})
  }
  try {
    await deck.waitFor()
    if(name!=='webkit') await page.getByLabel('音效',{exact:true}).check()
    assert.equal(await deck.getAttribute('data-compact'),'empty')
    await stage.scrollIntoViewIfNeeded()
    await take(stage.locator('[data-cd-rack-grip]'),false)
    await deck.and(page.locator('[data-compact="empty"]')).waitFor()
    assert.equal(await dialog.count(),0,'cancelling does not open the source')
    assert.equal(await cueCount(),0,'cancelling a lift is silent')
    await take(stage.locator('[data-cd-rack-grip]'))
    assert.equal(await dialog.count(),0,'rack drag never clicks the case')
    if(name!=='webkit') assert.equal(await cueCount(),1,'trusted valid drop starts exactly one mechanical cue')
    if(output)await page.screenshot({path:join(output,'cd-transport-'+name+'-seated.png')})
    await latch.click()
    await deck.and(page.locator('[data-compact="mini"]')).waitFor()
    if(name!=='webkit') assert.equal(await cueCount(),1,'collapse does not repeat the load cue')
    await cabinet.scrollIntoViewIfNeeded()
    if(touch){
      const box=(await cabinet.boundingBox())!
      const x=Math.round(box.x+box.width/2),y=Math.round(box.y+box.height/2)
      await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]})
      await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y-98}]})
      await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      assert.equal(await page.locator('[data-deck-ghost]').count(),0,'ordinary vertical motion does not start a long hold')
    }
    await take(cabinet)
    assert.equal(await dialog.count(),0,'cabinet drag never clicks through')
    assert.equal(await page.locator('[data-cabinet-cd][data-disc-in-player] [data-cd-empty-tray]').count(),1)
    assert.equal(await page.locator('[data-cabinet-cd][data-disc-in-player] [data-cd-disc]').count(),0)
    const emptyCase=page.locator('[data-cabinet-cd][data-disc-in-player]')
    const slot=await emptyCase.getAttribute('data-cabinet-cd')
    await deck.getByRole('button',{name:'退出唱片',exact:true}).click()
    await tray.and(page.locator('[data-transport="empty"]')).waitFor()
    const restored=page.locator('[data-cabinet-cd="'+slot+'"]')
    await restored.locator('[data-cd-disc]').waitFor()
    await restored.click()
    await dialog.waitFor()
    const reel=dialog.locator('[data-inspect-reel]')
    await reel.and(dialog.locator('[data-view="disc"]')).waitFor()
    await take(reel.getByRole('button'))
    assert.equal(await dialog.locator('[data-inspect-tray][data-empty-disc]').count(),1,'open case is empty while its physical disc is loaded')
    assert.equal(await dialog.locator('[data-inspect-tray] [data-printed], [data-inspect-reel]').count(),0,'neither base print nor preview reel duplicates the loaded disc')
    assert.equal(await dialog.locator('[data-cd-load-quick]').count(),0)
    assert.equal(await dialog.locator('[data-cd-deck]').count(),1,'deck remains on native dialog top layer')
    await deck.getByRole('button',{name:'退出唱片',exact:true}).click()
    await tray.and(page.locator('[data-transport="empty"]')).waitFor()
    await reel.and(dialog.locator('[data-view="disc"]')).waitFor()
    await dialog.getByRole('button',{name:'装入唱片机',exact:true}).click()
    await tray.and(page.locator('[data-transport="seated"]')).waitFor()
    await dialog.locator('[data-inspect-tray][data-empty-disc]').waitFor()
    assert.equal(await dialog.locator('[data-inspect-reel]').count(),0,'quick load also removes the physical disc from the opened case')
    await deck.getByRole('button',{name:'退出唱片',exact:true}).click()
    await tray.and(page.locator('[data-transport="empty"]')).waitFor()
    await reel.and(dialog.locator('[data-view="disc"]')).waitFor()
    await reel.getByRole('button').click()
    await reel.and(dialog.locator('[data-view="badge"]')).waitFor()
    const detailQuick=dialog.getByRole('button',{name:'装入唱片机',exact:true})
    await take(detailQuick,false)
    await reel.and(dialog.locator('[data-view="badge"]')).waitFor()
    await take(touch ? reel.locator('[data-turnable="true"]') : detailQuick)
    await dialog.locator('[data-inspect-tray][data-empty-disc]').waitFor()
    assert.equal(await dialog.locator('[data-inspect-reel]').count(),0,'expanded medal also leaves an empty case when loaded')
    await dialog.getByRole('button',{name:'关闭奖品详情'}).click()
    await dialog.waitFor({state:'hidden'})
    if (await latch.isVisible()) await latch.click()
    await page.getByLabel('跳过动画',{exact:true}).check()
    await page.getByRole('button',{name:'执药 1 次',exact:true}).click()
    const receipt=page.locator('[data-collection-receipt]')
    await receipt.waitFor()
    const beforeQuick=await cueCount()
    await receipt.locator('[data-cd-load-quick]').dispatchEvent('click')
    await tray.and(page.locator('[data-transport="seated"]')).waitFor()
    assert.equal(await cueCount(),beforeQuick,'untrusted synthetic click never plays sound')
    await receipt.getByRole('button',{name:'装入唱片机',exact:true}).press('Enter')
    if(name!=='webkit') assert.equal(await cueCount(),beforeQuick+1,'trusted keyboard insertion plays one cue')
    await tray.and(page.locator('[data-transport="seated"]')).waitFor()
    assert.equal(await receipt.locator('[data-cd-deck]').count(),1,'receipt is a read-only source and keeps controls in its focus context')
    const footer=(await receipt.getByRole('button',{name:'返回唱片柜',exact:true}).boundingBox())!
    const drawer=(await deck.getByRole('region',{name:'唱片机托盘'}).boundingBox())!
    assert.ok(footer.x+footer.width<=drawer.x||footer.y+footer.height<=drawer.y, 'transport does not cover the receipt action')
    if(output)await page.screenshot({path:join(output,'cd-transport-'+name+'-receipt.png')})
    await receipt.getByRole('button',{name:'关闭结果',exact:true}).click()
    await receipt.waitFor({state:'hidden'})
    if (!(await tray.isVisible())) await deck.getByRole('button',{name:'展开唱片机',exact:true}).click()
    await tray.and(page.locator('[data-transport="seated"]')).waitFor()
    await deck.getByRole('button',{name:'退出唱片',exact:true}).click()
    await tray.and(page.locator('[data-transport="ejecting"]')).waitFor()
    await tray.and(page.locator('[data-transport="empty"]')).waitFor()
    await latch.click()
    await deck.and(page.locator('[data-compact="empty"]')).waitFor()
    assert.equal(await page.locator('audio,video').count(),0)
  } finally {
    await touch?.detach()
  }
}
