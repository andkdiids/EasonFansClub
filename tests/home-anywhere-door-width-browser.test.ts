import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, readFile, unlink, rmdir } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Page } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const enabled=process.env.HOME_DOOR_WIDTH_QA==='1'
const baseline=process.env.HOME_DOOR_WIDTH_BASELINE==='1'
const evidence=process.env.HOME_DOOR_WIDTH_EVIDENCE_DIR
const entry=`
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { HomeLayoutSurface } from './components/HomeLayoutSurface'
import { MusicPlayerProvider } from './components/music/MusicPlayerProvider'
import { mergeSiteAppearanceConfig } from './lib/site-config'
import { DecorationProvider } from './components/decorations/DecorationProvider'
createRoot(document.getElementById('root')).render(createElement(DecorationProvider,{initial:null,preview:true,sitewide:true,viewerId:null},createElement(MusicPlayerProvider,null,createElement(HomeLayoutSurface,{siteConfig:mergeSiteAppearanceConfig({}),slides:[],announcement:null,viewerScope:'synthetic-home-door'}))))
`
const media=(id:string,type:string,url:string,thumbnailUrl:string,width:number,height:number,sortOrder:number)=>({id,type,url,thumbnailUrl,width,height,durationMs:type==='VIDEO'?30000:null,sortOrder})
const doors=[
  {id:'door-images',title:'四张合成图片预览',media:[0,1,2,3].map((i)=>media('img-'+i,'IMAGE','/original-'+i+'.svg','/thumb-'+i+'.svg',i===1?240:320,i===1?320:160,i))},
  {id:'door-video',title:'合成视频预览',media:[media('video','VIDEO','/fixture.mp4','/poster.svg',320,180,0)]},
  {id:'door-single',title:'单张竖图预览',media:[media('single','IMAGE','/original-1.svg','/thumb-1.svg',240,320,0)]},
].map(item=>({...item,authorUsername:'synthetic',publishedAt:'2026-12-27T02:00:00Z',href:'/anywhere-door/'+item.id,mediaCount:item.media.length}))

async function geometry(page:Page) {
  return page.evaluate(()=>{
    const rect=(selector:string)=>{
      const r=document.querySelector(selector)!.getBoundingClientRect()
      return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right,bottom:r.bottom}
    }
    const root='.home-anywhere-door-section '
    return {
      carousel:rect(root+'.home-spotlight-carousel'),slide:rect(root+'.home-spotlight-slide'),
      article:rect(root+'.home-anywhere-door-item'),copy:rect(root+'.home-spotlight-copy'),
      media:rect(root+'.home-spotlight-media'),grid:rect(root+'.home-spotlight-media > div:first-child'),
      tiles:Array.from(document.querySelectorAll(root+'.home-anywhere-door-media-tile'),el=>{
        const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height}
      }),
      active:document.querySelector(root+'[data-active-slide]')!.getAttribute('data-active-slide'),
      activeCount:document.querySelectorAll(root+'[data-active-slide]').length,
      overflow:document.documentElement.scrollWidth-innerWidth
    }
  })
}

async function syntheticSwipe(page:Page,dx:number,dy:number){
  await page.locator('.home-anywhere-door-section .home-spotlight-copy').evaluate((target,delta)=>{
    const start={identifier:11,clientX:200,clientY:80}
    const end={identifier:11,clientX:200+delta.dx,clientY:80+delta.dy}
    function dispatch(name:string,touches:object[],changedTouches:object[]){
      const event=new Event(name,{bubbles:true,cancelable:true})
      Object.defineProperties(event,{touches:{value:touches},changedTouches:{value:changedTouches}})
      target.dispatchEvent(event)
    }
    dispatch('touchstart',[start],[start]);dispatch('touchmove',[end],[end]);dispatch('touchend',[],[end])
  },{dx,dy})
}

test('real home single-slide media fills the card, keeps sources intact and switches one story per touch', {skip:!enabled,timeout:240_000},async()=>{
  if(evidence)await mkdir(evidence,{recursive:true})
  const scratch=await mkdtemp(join(tmpdir(),'ecfc-home-door-width-'))
  const clip=join(scratch,'fixture.mp4')
  let server:Server|undefined
  try{
    const ffmpeg=createRequire(import.meta.url)('@ffmpeg-installer/ffmpeg') as {path:string}
    execFileSync(ffmpeg.path,['-f','lavfi','-i','testsrc2=size=320x180:rate=24','-t','30','-pix_fmt','yuv420p','-c:v','libx264','-preset','ultrafast','-crf','16','-movflags','+faststart','-y',clip],{stdio:'ignore'})
    const [bundle,css,mp4]=await Promise.all([buildFixtureBundle(entry),productionCss(),readFile(clip)])
    let videoReads=0,rangeReads=0,homeReads=0,writes=0
    server=createServer((req,res)=>{
      const path=new URL(req.url||'/','http://127.0.0.1').pathname
      const send=(status:number,contentType:string,body:string|Buffer,headers:Record<string,string>={})=>{
        res.writeHead(status,{'content-type':contentType,'content-length':String(Buffer.byteLength(body)),...headers})
        res.end(req.method==='HEAD'?undefined:body)
      }
      if(req.method!=='GET'&&req.method!=='HEAD'){writes++;return send(405,'text/plain','')}
      if(path==='/')return send(200,'text/html','<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+css+bundle.css+'</style></head><body><div id="root"></div><script>globalThis.__name=target=>target</script><script src="/fixture.js"></script></body></html>')
      if(path==='/fixture.js')return send(200,'application/javascript',bundle.js)
      if(path==='/api/home'){
        homeReads++
        return send(200,'application/json',JSON.stringify({activities:[],albums:[],stats:null,dailyMusic:null,siteStats:{memberCount:826,todayBirthdays:3,todayCheckIns:30},checkedInToday:false,todayCheckInCount:30,todayEvents:[],dailyPrescriptionReward:null,anywhereDoor:doors[0],anywhereDoorItems:doors,salonPosts:[]}))
      }
      if(path.startsWith('/api/'))return send(200,'application/json','{}')
      if(path.endsWith('.svg')){
        const n=Number(path.match(/(\d+)\.svg/)?.[1]||0)
        const [w,h]=n===1?[240,320]:path==='/poster.svg'?[320,180]:[320,160]
        return send(200,'image/svg+xml',`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="hsl(${40+n*65},45%,76%)"/><circle cx="${w/2}" cy="${h/2}" r="${Math.min(w,h)/3}" fill="hsl(${70+n*65},55%,42%)"/><path d="M0 ${h} L${w/2} ${h*.4} L${w} ${h}Z" fill="#263d53"/></svg>`)
      }
      if(path==='/fixture.mp4'){
        videoReads++
        const range=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range||'')
        const header={'accept-ranges':'bytes','cache-control':'no-store'}
        if(!range){
          if(req.method==='HEAD')return send(200,'video/mp4',mp4,header)
          // A progressively loaded source makes native seek/range behavior
          // observable rather than fully buffering a tiny fixture.
          res.writeHead(200,{'content-type':'video/mp4','content-length':String(mp4.length),...header})
          let offset=0
          const writeChunk=()=>{
            if(res.destroyed||res.writableEnded)return
            const end=Math.min(offset+16384,mp4.length)
            res.write(mp4.subarray(offset,end));offset=end
            if(offset===mp4.length)res.end()
          }
          const timer=setInterval(writeChunk,50)
          res.on('close',()=>clearInterval(timer));writeChunk();return
        }
        rangeReads++
        const start=range[1]?Number(range[1]):Math.max(0,mp4.length-Number(range[2]))
        const end=range[1]&&range[2]?Math.min(Number(range[2]),mp4.length-1):mp4.length-1
        if(start>end||start>=mp4.length)return send(416,'text/plain','',{...header,'content-range':`bytes */${mp4.length}`})
        return send(206,'video/mp4',mp4.subarray(start,end+1),{...header,'content-range':`bytes ${start}-${end}/${mp4.length}`})
      }
      return send(404,'text/plain','')
    })
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    const address=server.address()
    assert.ok(address&&typeof address!=='string')
    const origin='http://127.0.0.1:'+address.port
    for(const engine of [chromium,webkit]){
      const browser=await engine.launch()
      try{
        for(const theme of ['day','midnight']){
          const context=await browser.newContext({viewport:{width:390,height:1000},hasTouch:true,deviceScaleFactor:1,reducedMotion:'reduce'})
          try{
            await context.route('**/*',route=>route.request().url().startsWith(origin+'/')?route.continue():route.abort())
            const page=await context.newPage()
            await page.goto(origin+'/')
            await page.evaluate(t=>{document.documentElement.dataset.theme=t},theme)
            const section=page.locator('.home-anywhere-door-section')
            await section.locator('[data-active-slide=door-images]').waitFor()
            const readsAtStart=homeReads
            const videoAtStart=videoReads
            const rangeAtStart=rangeReads
            for(const width of [320,390,1280,1920]){
              await page.setViewportSize({width,height:1000})
              for(const [index,id] of ['door-images','door-video','door-single'].entries()){
                await section.getByRole('button',{name:'随意门第'+(index+1)+'项',exact:true}).click()
                await section.locator('[data-active-slide='+id+']').waitFor()
                await section.locator('.home-spotlight-media img').first().evaluate(async el=>{await (el as HTMLImageElement).decode()})
                await section.scrollIntoViewIfNeeded()
                const g=await geometry(page)
                if(evidence)await page.screenshot({path:join(evidence,`${baseline?'before':'after'}-${engine.name()}-${theme}-${width}-${id}.png`)})
                assert.equal(g.activeCount,1)
                assert.equal(g.overflow,0)
                assert.equal(videoReads,videoAtStart)
                if(baseline)continue
                for(const b of [g.slide,g.article,g.copy,g.media,g.grid]){
                  assert.ok(Math.abs(b.width-g.carousel.width)<=1,`full width ${engine.name()} ${theme} ${width} ${id}: ${JSON.stringify(g)}`)
                  assert.ok(Math.abs(b.x-g.carousel.x)<=1)
                }
                if(id==='door-images'){
                  assert.equal(g.tiles.length,4)
                  assert.ok(Math.abs(g.tiles[0].width+g.tiles[1].width+6-g.grid.width)<=2)
                  assert.ok(Math.abs(g.tiles[0].y-g.tiles[1].y)<=1)
                }else assert.equal(g.tiles.length,1)
                const fit=await section.locator('.home-spotlight-media img').first().evaluate(el=>getComputedStyle(el).objectFit)
                assert.equal(fit,'contain')
                assert.ok(g.media.height<=330,`bounded media height: ${g.media.height}`)
              }
            }
            if(baseline)continue
            await page.setViewportSize({width:390,height:1000})
            await section.getByRole('button',{name:'随意门第1项',exact:true}).click()
            await section.locator('[data-active-slide=door-images]').waitFor()
            if(engine.name()==='chromium'){
              const target=section.locator('.home-spotlight-copy')
              await target.scrollIntoViewIfNeeded()
              const box=await target.boundingBox()
              assert.ok(box)
              const x=Math.round(box.x+box.width*.8),y=Math.round(box.y+box.height/2)
              const cdp=await context.newCDPSession(page)
              try{
                await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]})
                for(let step=1;step<=4;step++){
                  await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-30*step,y:y+step,id:1}]})
                }
                await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
              }finally{await cdp.detach()}
            }else await syntheticSwipe(page,-110,8)
            await section.locator('[data-active-slide=door-video]').waitFor()
            const target=section.locator('.home-spotlight-copy')
            await target.dispatchEvent('click',{detail:1})
            assert.equal(page.url(),origin+'/','gesture must not follow the new story link')
            await syntheticSwipe(page,-6,120)
            assert.equal(await section.locator('[data-active-slide=door-video]').count(),1,'vertical page scroll is not a slide change')
            await syntheticSwipe(page,120,0)
            await section.locator('[data-active-slide=door-images]').waitFor()
            await page.waitForTimeout(550)
            await section.getByRole('button',{name:'放大 图片 1'}).click()
            await section.getByRole('dialog').waitFor()
            await section.getByRole('button',{name:'关闭大图'}).click()
            await section.getByRole('dialog').waitFor({state:'detached'})
            assert.equal(await section.getByRole('button',{name:'放大 图片 1'}).evaluate(el=>document.activeElement===el),true)
            await section.getByRole('button',{name:'随意门第2项',exact:true}).click()
            await section.getByRole('button',{name:'播放 视频 1'}).click()
            await page.waitForFunction(()=>{const v=document.querySelector<HTMLVideoElement>('.home-anywhere-door-section video');return v&&v.currentTime>0.1&&!v.paused})
            assert.equal(await section.locator('video:not([hidden])').count(),1)
            await syntheticSwipe(page,-100,0)
            assert.equal(await section.locator('[data-active-slide=door-video]').count(),1,'active playback is never swiped away')
            assert.ok(videoReads>videoAtStart)
            if(rangeReads===rangeAtStart){
              const seekTarget=await section.locator('video').evaluate((video:HTMLVideoElement)=>{const target=video.duration*.75;video.currentTime=target;return target})
              const deadline=Date.now()+8000
              while(rangeReads===rangeAtStart&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,50))
              await page.waitForFunction(target=>{const v=document.querySelector<HTMLVideoElement>('.home-anywhere-door-section video');return Boolean(v&&!v.seeking&&v.currentTime>=target-1)},seekTarget)
            }
            assert.ok(rangeReads>rangeAtStart,'real range playback requests from this browser context '+engine.name()+' '+theme)
            if(evidence)await page.screenshot({path:join(evidence,`playback-${engine.name()}-${theme}.png`)})
            await section.getByRole('button',{name:'随意门第3项',exact:true}).click()
            assert.equal(await section.locator('video').count(),0)
            assert.equal(homeReads,readsAtStart)
            assert.equal(writes,0)
          }finally{await context.close()}
        }
      }finally{await browser.close()}
    }
  }finally{
    if(server){server.closeAllConnections();await new Promise<void>(resolve=>server!.close(()=>resolve()))}
    await unlink(clip).catch(()=>{});await rmdir(scratch)
  }
})
