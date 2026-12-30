import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Page } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle,productionCss,serveShell } from './fixtures/post-detail-harness'

const enabled=process.env.HOME_MARKET_LAYOUT_QA==='1'
const output=process.env.HOME_MARKET_LAYOUT_EVIDENCE
const entry=`
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { HomeLayoutSurface } from './components/HomeLayoutSurface'
import { MusicPlayerProvider } from './components/music/MusicPlayerProvider'
import { mergeSiteAppearanceConfig } from './lib/site-config'
import { DecorationProvider } from './components/decorations/DecorationProvider'
createRoot(document.getElementById('root')).render(createElement(DecorationProvider,{initial:null,preview:true,sitewide:true,viewerId:null},createElement(MusicPlayerProvider,null,createElement(HomeLayoutSurface,{siteConfig:mergeSiteAppearanceConfig({}),slides:[],announcement:null,viewerScope:'home-market-fixture'}))))
`
const date='2026-12-27T04:00:00Z'
const items=Array.from({length:4},(_,i)=>({id:'market-'+i,name:'合成原创头像框 '+i,creatorName:'测试创作者',frame:{frameId:'frame-'+i,name:'合成框 '+i,imageUrl:'/frame-'+i+'.gif',avatarScale:1,avatarOffsetX:0,avatarOffsetY:0,frameScale:1,effects:null}}))
const ring='<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><circle cx="64" cy="64" r="58" fill="none" stroke="#ecae43" stroke-width="10"/><path d="M64 2 L70 18 L86 24 L70 30 L64 46 L58 30 L42 24 L58 18 Z" fill="#7e70ed"/></svg>'
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360"><rect width="360" height="360" fill="#6c7ba1"/></svg>'
const portrait='<svg xmlns="http://www.w3.org/2000/svg" width="360" height="1080"><rect width="360" height="1080" fill="#6c7ba1"/></svg>'
const landscape='<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="240"><rect width="1080" height="240" fill="#6c7ba1"/></svg>'

async function geometry(page:Page){
  return page.evaluate(()=>{
    const read=(sel:string)=>{const r=document.querySelector(sel)!.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y+scrollY),width:Math.round(r.width),height:Math.round(r.height)}}
    return {stats:read('.home-first-row-data'),today:read('.home-today-panel'),activity:read('.home-activities-section'),door:read('.home-anywhere-door-section'),salon:read('.home-salon-panel'),music:read('.home-daily-music-panel'),entertainment:read('.home-entertainment-panel'),market:read('.home-market-recommendations'),overflow:document.documentElement.scrollWidth-innerWidth}
  })
}

test('actual home columns stay compact with independent salon height and original market preview links', {skip:!enabled,timeout:180_000},async()=>{
  if(output)await mkdir(output,{recursive:true})
  const [bundle,css,gif]=await Promise.all([buildFixtureBundle(entry),productionCss(),sharp(Buffer.from(ring)).gif().toBuffer()])
  for(const engine of [chromium,webkit]){
    const browser=await engine.launch()
    try{
     for(const width of [320,390,1024,1280,1440,1920])for(const theme of ['day','midnight']){
      const ctx=await browser.newContext({viewport:{width,height:1000},hasTouch:width<768,reducedMotion:'reduce'})
      await ctx.addInitScript({content:'globalThis.__name = target => target;'})
      await serveShell(ctx,css+'\n'+bundle.css)
      let writes=0,marketReads=0
      await ctx.route('**/api/**',route=>{
        if(route.request().method()!=='GET')writes++
        const path=new URL(route.request().url()).pathname
        if(path==='/api/home/market-recommendations'){marketReads++;return route.fulfill({json:{items}})}
        if(path==='/api/home/entertainment-ranking')return route.fulfill({json:{entertainmentRanking:{status:'ready',periodType:'THIS_WEEK',timezone:'Asia/Shanghai',rangeKey:'this-week',periodKey:'fixture',modes:['想听','粤语残片','防不胜防','听听 · 简单','听听 · 进阶','听听 · 困难','听听 · 专家'].map((name,i)=>({key:'mode-'+i,gameKey:'game-'+i,gameName:name,mode:null,modeLabel:null,status:'ready',score:2700+i*700,user:{uid:8000+i,username:'fixture-'+i,nickname:'测试玩家'+i,displayName:'测试玩家'+i,avatarUrl:null}}))}}})
        if(path==='/api/home')return route.fulfill({json:{
          activities:[{id:'activity-1',title:'合成活动报名',coverUrl:null,bannerUrl:null,locationName:'合成地点',startsAt:date,endsAt:null,statusLabel:'报名中'}],
          anywhereDoor:{id:'door-1',title:'随意门合成图片',authorUsername:'fixture',href:'/anywhere-door/door-1',publishedAt:date,media:[{id:'door-media',type:'IMAGE',url:'/photo.svg',thumbnailUrl:'/photo.svg',width:360,height:360,sortOrder:0}],mediaCount:1},
          salonPosts:[{id:'long-salon',category:'PHOTO',title:'高图作品',approvedAt:date,thumbnailUrl:'/portrait.svg'},{id:'wide-salon',category:'PHOTO',title:'宽图作品',approvedAt:date,thumbnailUrl:'/landscape.svg'},{id:'short-salon',category:'PHOTO',title:'简短文本作品',approvedAt:date,thumbnailUrl:null}],
          albums:[],dailyMusic:{id:'fixture-song',title:'合成歌曲标题',artist:'测试演唱者',releaseYear:2026,lyrics:null,coverUrl:null,previewUrl:'/fixture-preview',previewDuration:60,isFullPlayback:false,likedByMe:false,likeCount:4,album:{id:'fixture-album',name:'合成专辑',coverUrl:null}},stats:null,siteStats:{memberCount:127456,todayCheckIns:4273,todayBirthdays:18},checkedInToday:true,todayCheckInCount:4273,dailyPrescriptionReward:74,
          todayEvents:[{id:'today-1',date,year:2006,month:12,day:27,type:'CUSTOM',title:'合成历史事件',content:'真实空白对照',href:'/today',status:'APPROVED'},{id:'today-2',date,year:2005,month:12,day:27,type:'CUSTOM',title:'需要稳定两行的较长的合成历史事件标题用于回归对照测试',content:'较长记录的描述',href:'/today',status:'APPROVED'},{id:'today-3',date,year:2004,month:12,day:27,type:'CUSTOM',title:'末页单条记录',content:'末页单条记录对照',href:'/today',status:'APPROVED'}]
        }})
        return route.fulfill({json:{}})
      })
      await ctx.route('**/photo.svg',r=>r.fulfill({contentType:'image/svg+xml',body:svg}))
      await ctx.route('**/portrait.svg',r=>r.fulfill({contentType:'image/svg+xml',body:portrait}))
      await ctx.route('**/landscape.svg',r=>r.fulfill({contentType:'image/svg+xml',body:landscape}))
      await ctx.route('**/frame-*.gif',r=>r.fulfill({contentType:'image/gif',body:gif}))
      const page=await ctx.newPage()
      await page.goto('http://post-qa.test/')
      await page.evaluate(t=>document.documentElement.dataset.theme=t,theme)
      await page.addScriptTag({content:bundle.js})
      await page.getByText('合成历史事件',{exact:true}).waitFor()
      await page.locator('.home-market-product-link').nth(3).waitFor()
      await page.locator('.home-entertainment-mode-score').nth(6).waitFor()
      assert.equal(await page.locator('.home-activities-section').count(),1)
      assert.equal(await page.locator('.home-today-panel').count(),1)
      const before=await geometry(page)
      const todayLast=page.getByRole("button",{name:width>=768?"查看第 2 页":"查看第 3 条",exact:true})
      await todayLast.click()
      await page.getByText("末页单条记录",{exact:true}).waitFor()
      assert.deepEqual(await geometry(page),before,"Today pagination must not move the panel or another module")
      await page.getByRole("button",{name:width>=768?"查看第 1 页":"查看第 1 条",exact:true}).click()
      await page.getByText("合成历史事件",{exact:true}).waitFor()
      assert.equal(before.overflow,0)
      assert.equal(before.activity.x,before.door.x)
      assert.equal(before.activity.width,before.door.width)
      assert.ok(before.activity.y>=before.door.y+before.door.height&&before.activity.y-before.door.y-before.door.height<=20)
      if(width>=340){
        assert.equal(before.music.y,before.entertainment.y)
        assert.ok(before.music.x>before.entertainment.x)
        assert.ok(Math.abs(before.music.width-before.entertainment.width)<=1)
        assert.ok(before.market.y>=Math.max(before.music.y+before.music.height,before.entertainment.y+before.entertainment.height))
      }else{
        assert.equal(before.music.x,before.entertainment.x)
        assert.ok(before.music.y>=before.entertainment.y+before.entertainment.height)
      }
      if(width>=768){
        assert.equal(before.stats.x,before.today.x)
        assert.equal(before.stats.width,before.today.width)
        assert.ok(before.today.y>before.stats.y&&before.today.y-before.stats.y-before.stats.height<=20)
        assert.ok(before.stats.height<=86)
        const cells=await page.locator('.home-first-row-data > :is(div,a)').evaluateAll(els=>els.map(el=>({y:el.getBoundingClientRect().y,x:el.getBoundingClientRect().x,height:el.getBoundingClientRect().height,overflow:el.scrollWidth>el.clientWidth+1})))
        assert.equal(cells.length,4)
        assert.ok(cells.every((cell,i)=>Math.abs(cell.y-cells[0].y)<1&&!cell.overflow&&cell.height<=before.stats.height&&(i===0||cell.x>cells[i-1].x)))
        if(width>=1000){
          assert.equal(before.door.y,before.stats.y); assert.equal(before.salon.y,before.stats.y)
          assert.ok(before.stats.x<before.door.x&&before.door.x<before.salon.x)
          assert.equal(before.today.y+before.today.height,before.door.y+before.door.height)
          assert.equal(before.salon.y+before.salon.height,before.door.y+before.door.height)
          assert.equal(before.entertainment.y,before.activity.y); assert.equal(before.music.y,before.activity.y)
          assert.equal(before.entertainment.x,before.stats.x); assert.equal(before.music.x,before.salon.x)
          assert.ok(before.entertainment.x<before.activity.x&&before.activity.x<before.music.x)
        }
        const thumb=page.locator('.home-salon-panel .home-salon-thumb')
        const thumbBefore=await thumb.boundingBox()
        assert.ok(thumbBefore&&thumbBefore.height<=209)
        await page.waitForFunction(()=>{const img=document.querySelector<HTMLImageElement>('.home-salon-panel .home-salon-thumb img');return img?.complete&&img.naturalHeight===1080})
        assert.equal(await thumb.locator('img').evaluate(el=>getComputedStyle(el).objectFit),'contain')
        await page.getByRole('button',{name:'沙龙第2项'}).click()
        await page.locator('.home-salon-panel [data-active-slide="wide-salon"]').waitFor()
        await page.waitForFunction(()=>{const img=document.querySelector<HTMLImageElement>('.home-salon-panel .home-salon-thumb img');return img?.complete&&img.naturalWidth===1080})
        assert.equal(await thumb.locator('img').evaluate(el=>getComputedStyle(el).objectFit),'contain')
        const thumbWide=await thumb.boundingBox()
        assert.ok(thumbWide&&Math.abs(thumbWide.height-thumbBefore.height)<1)
        assert.deepEqual(await geometry(page),before)
        await page.getByRole('button',{name:'沙龙第3项'}).click()
        await page.locator('.home-salon-panel [data-active-slide="short-salon"]').waitFor()
        const after=await geometry(page)
        assert.deepEqual(after,before)
      }else{
        assert.equal(before.stats.height,98)
        assert.equal(before.door.x,before.stats.x)
        assert.ok(before.salon.y>=before.activity.y+before.activity.height)
      }
      assert.equal(await page.locator('.home-market-product-link').count(),4)
      assert.deepEqual(await page.locator('.home-market-product-link').evaluateAll(els=>els.map(el=>el.getAttribute('href'))),items.map(item=>'/market/avatar-frames/'+item.id))
      assert.equal(await page.locator('.home-market-recommendations header a').getAttribute('href'),'/market?type=avatar-frames')
      await page.locator('.home-market-recommendations').scrollIntoViewIfNeeded()
      await page.locator('.home-market-product-link img[src*=".gif"]').nth(3).waitFor()
      await page.waitForFunction(()=>Array.from(document.querySelectorAll<HTMLImageElement>('.home-market-product-link img[src*=".gif"]').values()).every(img=>img.complete&&img.naturalWidth===128))
      assert.equal(await page.locator('.home-market-product-link img[src*=".gif"]').count(),4)
      assert.equal(await page.locator('.home-market-product-link button').count(),0)
      assert.equal(writes,0)
      assert.ok(marketReads>=1&&marketReads<=2)
      if(output)await page.screenshot({path:join(output,engine.name()+'-'+width+'-'+theme+'.png'),fullPage:true})
      await ctx.close()
     }
    }finally{await browser.close()}
  }
})
