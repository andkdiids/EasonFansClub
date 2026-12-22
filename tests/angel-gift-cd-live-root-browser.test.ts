import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { chromium } from 'playwright'
import { readWebAccountMediaReadView, stripWebAccountMediaReadView } from '../lib/web-account-media-view'
import { cdDeliveryFixture,syntheticWave } from './fixtures/angel-gift-cd-loopback'
const require=createRequire(import.meta.url)
const entry=`
import React,{useEffect,useState} from 'react'
import {createRoot} from 'react-dom/client'
import {CdMusicRoot,useCdMusicHost} from './components/CdMusicRoot'
import {useMusicPlayer} from './components/music/MusicPlayerProvider'
import {AngelGiftCdCabinet,AngelGiftCdStage} from './components/AngelGiftCdStage'
import {DEFAULT_CD_THEME} from './lib/angel-gift-cd'
import {createCdAudio} from './components/angel-gift-cd-audio'
import {usePathname} from 'next/navigation'
const prize={id:'prize-fixture',badgeId:'fixture-badge',type:'BADGE',title:'Synthetic disc',image:'/fixture.svg'}
const legacy={id:'fixture-legacy',title:'Synthetic legacy',artist:'Fixture',previewDuration:8,previewUrl:'/fixture-legacy.wav',canAnalyzeAudio:true}
const privateLegacy={...legacy,id:'fixture-private',previewUrl:'/api/music/songs/fixture/playback/audio'}
function Test(){
 const cd=useCdMusicHost(),music=useMusicPlayer(),path=usePathname()
 const [audio]=useState(createCdAudio)
 window.cdRootProof=()=>({source:music.audioRef.current?.currentSrc,hasSource:music.audioRef.current?.hasAttribute('src'),networkState:music.audioRef.current?.networkState,paused:music.audioRef.current?.paused,time:music.audioRef.current?.currentTime,volume:music.audioRef.current?.volume,muted:music.muted,
   same:window.firstAudio===music.audioRef.current, tray:cd.transport.tray?.phase,disc:cd.transport.tray?.disc.badgeId,pending:cd.loadingAudio,state:cd.playback?.state, legacy:music.playing})
 useEffect(()=>{requestAnimationFrame(()=>{window.firstAudio=music.audioRef.current})},[])
 return <><button id="legacy" onClick={()=>void music.playTrack(legacy)}>Play legacy</button>
 <button id="private-legacy" onClick={()=>void music.playTrack(privateLegacy)}>Play protected legacy</button>
 <button id="insert" onClick={()=>{cd.setExpanded(true);void cd.requestLoad('campaign-fixture',prize,true)}}>Insert</button>
 <button id="replace" onClick={()=>{cd.setExpanded(true);void cd.requestLoad('campaign-fixture',{...prize,id:'replacement',playbackPrizeId:'prize-fixture',badgeId:'replacement-badge',title:'Replacement disc'},true)}}>Replace disc</button>
 <button id="invalid" onClick={()=>void cd.requestLoad('campaign-fixture',{...prize,id:'missing',badgeId:'missing-badge',title:'Unavailable disc'},false)}>Unavailable disc</button>
 <button id="nav" onClick={()=>{history.pushState({},'', path==='/another'?'/':'/another');window.dispatchEvent(new Event('fixture-route'))}}>Navigate</button>
 {path==='/'&&<><AngelGiftCdStage title="fixture" theme={DEFAULT_CD_THEME} prizes={[prize]} draw={null} audio={audio} sound={false} onComplete={()=>{}} />
 <AngelGiftCdCabinet prizes={[prize]} title="fixture" theme={DEFAULT_CD_THEME} onDetails={()=>{}} loadedBadgeId={cd.transport.tray?.disc.badgeId}/></>}
 </>
}
function FixtureApp(){
 const [scope,setScope]=useState('fixture-session')
 return <><button id="identity" onClick={()=>{window.departedAudio=window.firstAudio;setScope('other-generation')}}>Account change</button>
  <CdMusicRoot key={scope} viewerId="viewer-a" scope={scope}><Test/></CdMusicRoot></>
}
createRoot(document.getElementById('root')).render(<FixtureApp/>)
`
type Proof={source:string;hasSource:boolean;networkState:number;paused:boolean;time:number;same:boolean;tray:string;disc?:string;pending:boolean;volume:number;muted:boolean;state:string;legacy:boolean}
type Setup={onResolve(options:{filter:RegExp},fn:(args:{path:string})=>{path:string;namespace:string}):void;onLoad(options:{filter:RegExp;namespace:string},fn:(args:{path:string})=>{contents:string;loader:string;resolveDir:string}):void}
test('Production CD root: authentic playback, unavailable disc isolation, route persistence and legacy takeover',{skip:process.env.ANGEL_GIFT_CD_LIVE_ROOT_BROWSER!=='1',timeout:60000},async t=>{
 const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{path:string;text:string}[]}>}
 const built=await esbuild.build({stdin:{contents:entry,loader:'tsx',resolveDir:process.cwd()},outdir:'fixture-live-root',write:false,bundle:true,jsx:'automatic',platform:'browser',
    loader:{'.css':'local-css'},define:{'process.env.NODE_ENV':'"production"'},external:['/badge-foil/*','/fonts/*'],
    alias:{'@':process.cwd()},banner:{js:'var process = { env: {} };'},
    plugins:[{name:'fixture-next-runtime',setup(build:Setup){
      build.onResolve({filter:/^next\/(image|navigation|link)$/},args=>({path:args.path,namespace:'next-fixture'}))
      build.onLoad({filter:/.*/,namespace:'next-fixture'},args=>({contents:args.path==='next/navigation'?
        'import {useSyncExternalStore} from "react"; const sub=change=>{window.addEventListener("fixture-route",change);return ()=>window.removeEventListener("fixture-route",change)}; export const usePathname=()=>useSyncExternalStore(sub,()=>location.pathname); export const useRouter=()=>({refresh(){},push(){}}); export const useSearchParams=()=>new URLSearchParams();'
        :'export default function Stub(){return null}',loader:'js',resolveDir:process.cwd()}))
    }}]})
 const fixture=await cdDeliveryFixture(t,{durationMs:9000,initialNow:Date.now(),validMs:120000,canonicalizeRequest(req){
  const url=new URL(req.url);const raw=url.pathname+url.search;const media=readWebAccountMediaReadView(raw)
  if(!media.present)return req
  assert.deepEqual(media.view,{containerId:'group-fixture',generation:'7'})
  return new Request(new URL(stripWebAccountMediaReadView(raw),url.origin),{method:req.method,headers:req.headers,signal:req.signal})
 },staticResponse(req){
  const path=new URL(req.url).pathname
  if(path==='/fixture.svg')return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="45" fill="#c89866"/></svg>',{headers:{'Content-Type':'image/svg+xml'}})
  if(path==='/fixture-legacy.wav'||path==='/api/music/songs/fixture/playback/audio')return new Response(new Uint8Array(syntheticWave(8000,440)),{headers:{'Content-Type':'audio/wav'}})
  if(path==='/api/auth/me')return Response.json({user:null})
  const asset=built.outputFiles.find(a=>'/'+a.path.split(/[\\/]/).at(-1)===path)
  if(asset)return new Response(asset.text,{headers:{'Content-Type':path.endsWith('.css')?'text/css':'application/javascript'}})
  if(path!=='/')return undefined
  const js=built.outputFiles.find(a=>a.path.endsWith('.js'))!.path.split(/[\\/]/).at(-1)
  const css=built.outputFiles.find(a=>a.path.endsWith('.css'))!.path.split(/[\\/]/).at(-1)
  return new Response('<!doctype html><html'+(process.env.WEB_ACCOUNT_CD_MEDIA_QA==='1'?' data-ecfc-account-scope="group-fixture:7"':'')+'><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/'+css+'"><main id="root"></main><script src="/'+js+'"></script>',{headers:{'Content-Type':'text/html'}})
 }})
 const address=fixture.url('/')
 const browser=await chromium.launch({args:['--mute-audio']})
 try{
  const phone=process.env.ANGEL_GIFT_CD_ROOT_PHONE==='1'
  const ctx=await browser.newContext(phone?{viewport:{width:390,height:844},hasTouch:true,isMobile:true}:{viewport:{width:1280,height:800}})
  await ctx.addCookies([{name:'fixture-user',value:'viewer-a',url:address}])
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===new URL(address).origin?r.continue():r.abort())
  let releaseFirst:()=>void=()=>{}
  let gate:Promise<void>|null=new Promise<void>(resolve=>{releaseFirst=resolve})
  await ctx.route('**/api/angel-gift/cd-preview',async route=>{
    if(gate&&route.request().method()==='POST'){const held=gate;gate=null;await held}
    await route.continue()
  })
  const page=await ctx.newPage();page.setDefaultTimeout(10000)
  await page.addInitScript(()=>{
    const trace:number[]=[]
    const meterFrames:number[]=[]
    Object.assign(window,{cdMechanicalStarts:trace,cdMeterFrames:meterFrames})
    const meter=Object.getOwnPropertyDescriptor(HTMLMeterElement.prototype,'value')!
    Object.defineProperty(HTMLMeterElement.prototype,'value',{...meter,set(value:number){if(this===document.querySelector('[data-cd-levels] meter'))meterFrames.push(performance.now());meter.set!.call(this,value)}})
    const start=AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start=function(...args:Parameters<typeof start>){
      if(this.buffer&&Math.abs(this.buffer.duration-2.05)<.02)trace.push(performance.now())
      return start.apply(this,args)
    }
  })
  const errors:string[]=[];page.on('pageerror',err=>errors.push(err.message))
  const proof=()=>page.evaluate(()=>(window as unknown as {cdRootProof:()=>Proof}).cdRootProof())
  await page.goto(address)
  await page.locator('#legacy').click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.legacy&&p.time>.1})
  await page.locator('#insert').click()
  try{
    await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.tray==='seated'&&p.pending&&p.disc==='fixture-badge'},undefined,{timeout:2000})
    const loading=await proof();assert.ok(loading.source.endsWith('/fixture-legacy.wav')&&!loading.paused,'prior song remains authorized while the new physical disc is seated')
    await page.waitForFunction(()=>((window as unknown as {cdMechanicalStarts:number[]}).cdMechanicalStarts).length===1,undefined,{timeout:1000})
    assert.equal((await proof()).pending,true,'mechanical click starts before preflight resolves')
  }finally{releaseFirst()}
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.state==='playing'&&p.time>.1})
  const before=await proof();assert.equal(before.same,true);assert.equal(before.tray,'seated');assert.match(before.source,/cd-preview/);assert.equal(before.legacy,false)
  if(process.env.WEB_ACCOUNT_CD_MEDIA_QA==='1'){const params=new URL(before.source).searchParams;assert.equal(params.get('ecfcAccountView'),'group-fixture');assert.equal(params.get('ecfcAccountGeneration'),'7')}
  const deck=page.locator('[data-cd-deck]')
  if(await deck.getAttribute('data-expanded')!=='true')await deck.getByRole('button',{name:'展开唱片机'}).click()
  const rail=deck.locator('[data-cd-volume-rail]')
  const slider=rail.getByRole('slider',{name:'唱片音量'})
  await slider.waitFor()
  const geometry=await Promise.all([rail.boundingBox(),slider.boundingBox(),deck.locator('[data-cd-levels]').boundingBox(),deck.locator('[data-cd-well]').boundingBox()])
  const [railBox,sliderBox,meterBox,wellBox]=geometry
  assert.ok(railBox&&sliderBox&&meterBox&&wellBox&&sliderBox.height>sliderBox.width&&railBox.x>=meterBox.x+meterBox.width&&meterBox.x>wellBox.x+wellBox.width,'vertical rail, waveform and disc cannot overlap: '+JSON.stringify(geometry))
  assert.equal(await deck.getByRole('button',{name:'停止唱片'}).count(),0)
  await slider.fill('0.55')
  assert.ok(Math.abs((await proof()).volume-.55)<.01)
  await rail.getByRole('button',{name:'静音',exact:true}).click()
  assert.equal((await proof()).muted,true)
  await rail.getByRole('button',{name:'取消静音'}).click()
  assert.equal((await proof()).muted,false)
  const meterProof=await page.evaluate(async()=>{
    const samples=(window as unknown as {cdMeterFrames:number[]}).cdMeterFrames
    const baseline=samples.length
    await new Promise(resolve=>setTimeout(resolve,650))
    const fresh=samples.slice(baseline),intervals=fresh.slice(1).map((time,i)=>time-fresh[i]).sort((a,b)=>a-b)
    return {updates:fresh.length,p95:intervals[Math.floor(intervals.length*.95)]??Infinity,nonzero:[...document.querySelectorAll<HTMLMeterElement>('[data-cd-levels] meter')].some(m=>m.value>0)}
  })
  assert.ok(meterProof.updates>=20&&meterProof.nonzero,'real analyser updated the meter at display cadence: '+JSON.stringify(meterProof))
  console.log('[CD meter actual browser updates over 650ms]',JSON.stringify(meterProof))
  const cabinet=page.locator('[data-cabinet-cd]')
  assert.equal(await cabinet.locator('[data-cd-empty-tray]').count(),1)
  assert.equal(await cabinet.locator('[data-cd-disc]').count(),0)
  assert.equal(await page.locator('[data-cd-index] [data-cd-disc]').count(),1)
  await page.locator('#invalid').click()
  await deck.getByRole('button',{name:'暂停唱片'}).click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.paused&&p.state==='paused'})
  assert.equal(await deck.getAttribute('data-compact'),'mini')
  const meterAtPause=await page.evaluate(()=>(window as unknown as {cdMeterFrames:number[]}).cdMeterFrames.length)
  await page.waitForTimeout(180)
  assert.equal(await page.evaluate(()=>(window as unknown as {cdMeterFrames:number[]}).cdMeterFrames.length),meterAtPause,'hidden paused meter does not run a frame loop')
  await deck.getByRole('button',{name:'播放唱片'}).click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return !p.paused&&p.state==='playing'})
  assert.equal(await deck.getAttribute('data-compact'),'mini')
  await page.locator('#invalid').click()
  await page.waitForTimeout(300)
  const invalid=await proof();assert.equal(invalid.source,before.source);assert.equal(invalid.paused,false);assert.equal(invalid.disc,'fixture-badge');assert.equal(invalid.pending,false)
  await page.locator('#nav').click()
  await page.waitForTimeout(200)
  const after=await proof();assert.equal(after.same,true);assert.equal(after.paused,false);assert.ok(after.time>before.time)
  await page.locator('#nav').click()
  await cabinet.locator('[data-cd-empty-tray]').waitFor()
  assert.equal(await page.locator('[data-cd-index] [data-cd-disc]').count(),1)
  const oldCd=await proof()
  let releaseReplacement:()=>void=()=>{}
  gate=new Promise<void>(resolve=>{releaseReplacement=resolve})
  await page.locator('#replace').click()
  try{
    await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.pending&&p.tray==='seated'&&p.disc==='replacement-badge'},undefined,{timeout:2000})
    const provisional=await proof();assert.equal(provisional.source,oldCd.source);assert.ok(provisional.time>oldCd.time&&!provisional.paused)
  }finally{releaseReplacement()}
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return !p.pending&&p.disc==='replacement-badge'&&p.state==='playing'&&p.time>.05})
  await cabinet.locator('[data-cd-disc]').waitFor()
  await page.locator('#insert').click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return !p.pending&&p.disc==='fixture-badge'&&p.state==='playing'})
  await cabinet.locator('[data-cd-empty-tray]').waitFor()
  await page.waitForFunction(()=>!(window as unknown as {cdRootProof:()=>Proof}).cdRootProof().tray,{},{timeout:15000})
  await cabinet.locator('[data-cd-disc]').waitFor()
  assert.equal(await cabinet.locator('[data-cd-empty-tray]').count(),0)
  await page.locator('#legacy').click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.legacy&&!p.paused&&p.source.endsWith('/fixture-legacy.wav')}).catch(async err=>{throw new Error(JSON.stringify({proof:await proof(),errors,body:(await page.locator('body').innerText()).slice(-500)}),{cause:err})})
  assert.equal((await proof()).same,true)
  if(process.env.WEB_ACCOUNT_CD_MEDIA_QA==='1'){
    await page.locator('#private-legacy').click()
    await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.legacy&&!p.paused&&p.source.includes('/playback/audio')})
    const params=new URL((await proof()).source).searchParams;assert.equal(params.get('ecfcAccountView'),'group-fixture');assert.equal(params.get('ecfcAccountGeneration'),'7')
  }
  await page.locator('#insert').click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.state==='playing'&&p.time>.1})
  await page.locator('#identity').click()
  await page.waitForFunction(()=>{
    const p=window as unknown as {departedAudio?:HTMLAudioElement;cdRootProof?:()=>Proof}
    return p.departedAudio?.paused===true&&!p.departedAudio.hasAttribute('src')&&!p.cdRootProof?.().source
  })
  await page.locator('#insert').click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.state==='playing'&&p.time>.1})
  let releaseRetired:()=>void=()=>{}
  gate=new Promise<void>(resolve=>{releaseRetired=resolve})
  await page.locator('#replace').click()
  try{
    await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.pending&&p.tray==='seated'})
    await page.evaluate(()=>window.dispatchEvent(new Event('ecfc:account-view-invalidated')))
  }finally{releaseRetired()}
  await page.waitForTimeout(500)
  const retired=await proof()
  assert.equal(retired.paused,true,JSON.stringify({retired,errors}))
  assert.ok(!retired.state&&!retired.tray&&!retired.pending&&!retired.hasSource&&retired.networkState===0,JSON.stringify({retired,errors}))
  assert.equal(errors.length,0,errors.join('\n'))
 }finally{await browser.close()}
})
