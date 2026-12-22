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
const prize={id:'prize-fixture',badgeId:'fixture-badge',type:'BADGE',title:'Synthetic disc',image:'/fixture.svg'}
const legacy={id:'fixture-legacy',title:'Synthetic legacy',artist:'Fixture',previewDuration:8,previewUrl:'/fixture-legacy.wav',canAnalyzeAudio:true}
const privateLegacy={...legacy,id:'fixture-private',previewUrl:'/api/music/songs/fixture/playback/audio'}
function Test(){
 const cd=useCdMusicHost(),music=useMusicPlayer()
 window.cdRootProof=()=>({source:music.audioRef.current?.currentSrc,hasSource:music.audioRef.current?.hasAttribute('src'),networkState:music.audioRef.current?.networkState,paused:music.audioRef.current?.paused,time:music.audioRef.current?.currentTime,
   same:window.firstAudio===music.audioRef.current, tray:cd.transport.tray?.phase,state:cd.playback?.state, legacy:music.playing})
 useEffect(()=>{requestAnimationFrame(()=>{window.firstAudio=music.audioRef.current})},[])
 return <><button id="legacy" onClick={()=>void music.playTrack(legacy)}>Play legacy</button>
 <button id="private-legacy" onClick={()=>void music.playTrack(privateLegacy)}>Play protected legacy</button>
 <button id="insert" onClick={()=>{cd.setExpanded(true);void cd.requestLoad('campaign-fixture',prize,false)}}>Insert</button>
 <button id="invalid" onClick={()=>void cd.requestLoad('campaign-fixture',{...prize,id:'missing'},false)}>Unavailable disc</button>
 <button id="nav" onClick={()=>{history.pushState({},'', '/another');window.dispatchEvent(new Event('fixture-route'))}}>Navigate</button></>
}
function FixtureApp(){
 const [scope,setScope]=useState('fixture-session')
 return <><button id="identity" onClick={()=>{window.departedAudio=window.firstAudio;setScope('other-generation')}}>Account change</button>
  <CdMusicRoot key={scope} viewerId="viewer-a" scope={scope}><Test/></CdMusicRoot></>
}
createRoot(document.getElementById('root')).render(<FixtureApp/>)
`
type Proof={source:string;hasSource:boolean;networkState:number;paused:boolean;time:number;same:boolean;tray:string;state:string;legacy:boolean}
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
  return new Response('<!doctype html><html'+(process.env.WEB_ACCOUNT_CD_MEDIA_QA==='1'?' data-ecfc-account-scope="group-fixture:7"':'')+'><meta charset="utf-8"><link rel="stylesheet" href="/'+css+'"><main id="root"></main><script src="/'+js+'"></script>',{headers:{'Content-Type':'text/html'}})
 }})
 const address=fixture.url('/')
 const browser=await chromium.launch({args:['--mute-audio']})
 try{
  const ctx=await browser.newContext({viewport:{width:1280,height:800}})
  await ctx.addCookies([{name:'fixture-user',value:'viewer-a',url:address}])
  await ctx.route('**/*',r=>new URL(r.request().url()).origin===new URL(address).origin?r.continue():r.abort())
  const page=await ctx.newPage();page.setDefaultTimeout(10000)
  const errors:string[]=[];page.on('pageerror',err=>errors.push(err.message))
  const proof=()=>page.evaluate(()=>(window as unknown as {cdRootProof:()=>Proof}).cdRootProof())
  await page.goto(address)
  await page.locator('#legacy').click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.legacy&&p.time>.1})
  await page.locator('#insert').click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.state==='playing'&&p.time>.1})
  const before=await proof();assert.equal(before.same,true);assert.equal(before.tray,'seated');assert.match(before.source,/cd-preview/);assert.equal(before.legacy,false)
  if(process.env.WEB_ACCOUNT_CD_MEDIA_QA==='1'){const params=new URL(before.source).searchParams;assert.equal(params.get('ecfcAccountView'),'group-fixture');assert.equal(params.get('ecfcAccountGeneration'),'7')}
  await page.locator('#invalid').click()
  await page.waitForTimeout(300)
  const invalid=await proof();assert.equal(invalid.source,before.source);assert.equal(invalid.paused,false)
  await page.locator('#nav').click()
  await page.waitForTimeout(200)
  const after=await proof();assert.equal(after.same,true);assert.equal(after.paused,false);assert.ok(after.time>before.time)
  await page.locator('#legacy').click()
  await page.waitForFunction(()=>{const p=(window as unknown as {cdRootProof:()=>Proof}).cdRootProof();return p.legacy&&!p.paused&&p.source.endsWith('/fixture-legacy.wav')})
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
  await page.evaluate(()=>window.dispatchEvent(new Event('ecfc:account-view-invalidated')))
  await page.waitForTimeout(500)
  const retired=await proof()
  assert.equal(retired.paused,true,JSON.stringify({retired,errors}))
  assert.ok(!retired.state&&!retired.tray&&!retired.hasSource&&retired.networkState===0,JSON.stringify({retired,errors}))
  assert.equal(errors.length,0,errors.join('\n'))
 }finally{await browser.close()}
})
