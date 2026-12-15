import { chromium } from 'playwright'
import { mkdir,writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import {buildFixtureBundle,productionCss,serveShell} from './fixtures/post-detail-harness'
const root='artifacts/avatar-fx'
async function run(){
 await mkdir(root,{recursive:true})
 const code=await buildFixtureBundle(`
 import {createRoot} from 'react-dom/client'
 import {useState} from 'react'
 import {SafeAvatar} from './components/SafeAvatar'
 import {FrameEffectsEditor,defaults} from './app/admin/avatar-frames/FrameEffectsEditor'
 import {AVATAR_FRAME_EFFECT_TYPES as types,AVATAR_FRAME_EFFECT_LABELS as names,normalizeAvatarFrameEffects as norm,writeAvatarFrameEffectsPreference as pref} from './lib/avatar-frame-effects'
 const art='/fx.png', face='/portrait.png'
 const config=(...arr)=>norm({enabled:true,effects:arr.map(type=>({...defaults(type),count:6}))})
 const base={frameId:'0',imageUrl:art,name:'金色年华',avatarScale:.83,avatarOffsetX:0,avatarOffsetY:0,frameScale:1}
 const display=(effects,size)=><SafeAvatar src={face} name="EF" className="h-full w-full" frame={{...base,effects}} scene={size<40?'list':'profile'}/>
 function App(){
 const [effects,set]=useState(config('COIN_RISE','METAL_SWEEP'))
 const mode=location.hash.slice(1)
 window.pref=pref
 if(mode==='admin')return <div data-testid="frame-dialog-scroll" style={{position:"fixed",inset:0,overflowY:"auto",padding:16,background:'white'}}><FrameEffectsEditor form={{...base,effects}} avatarUrl={face} frames={[]} onChange={set}/></div>
 const many=mode==='many',all=mode==='all'
 const list=all?types:many?Array(400).fill('COIN_RISE'):['COIN_RISE']
 const size=all?100:many?36:200
 return <main style={{background:'radial-gradient(ellipse at center,#20375a,#080d1a)',color:'white',minHeight:'100vh',display:'grid',placeContent:'center',gridTemplateColumns:all?'repeat(4, 210px)':many?'repeat(auto-fit,56px)':'1fr',gap:many?10:36,padding:24}}>
 {list.map((type,i)=><div key={i} style={{display:'grid',justifyItems:'center',gap:20}}>
 <div style={{width:size,height:size}}>{display(mode==='combo'?effects:config(type),size)}</div>
 {!many&&<b>{mode==='combo'?'金币升腾 · 金属扫光':names[type]}</b>}</div>)}</main>}
 createRoot(document.getElementById('root')).render(<App/>)
 `)
 const css=await productionCss()
 const browser=await chromium.launch()
 try{
 for(const mode of process.env.AVATAR_FX_EDITOR_ONLY ? ['admin'] : ['admin','all','coin','combo','many']){
 const record=['all','coin','combo'].includes(mode)
 const viewport={width:1080,height:880}
 const ctx=await browser.newContext({viewport,...(record?{recordVideo:{dir:root,size:viewport}}:{})})
 await serveShell(ctx,css+'\n'+code.css)
 for(const [url,body] of [['fx','<circle cx="100" cy="100" r="85" stroke="#ffd568" stroke-width="6" fill="none"/><path d="M75 18L85 1L100 11L115 1L125 18Z" fill="#ffe09d"/>'],['portrait','<rect width="200" height="200" fill="#315384"/><circle cx="100" cy="78" r="36" fill="#ffcf97"/><circle cx="100" cy="185" r="67" fill="#b6d8f3"/>']]){
 await ctx.route('**/'+url+'.png*',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200">'+body+'</svg>'}))
 }
 const p=await ctx.newPage()
 const errors:string[]=[]
 p.on('pageerror',e=>errors.push(e.message))
 await p.goto('http://post-qa.test/#'+mode)
 await p.addScriptTag({content:'window.__name = fn => fn;'})
 await p.addScriptTag({content:code.js})
 await p.waitForSelector('.avatar-frame-layer:visible',{timeout:6000})
 await p.waitForTimeout(650)
 const stats=await p.evaluate(async()=>{
 const times:number[]=[]
 const start=performance.now()
 await new Promise<void>(done=>{requestAnimationFrame(function measure(t:number){times.push(t);if(t-start<2500)requestAnimationFrame(measure);else done()})})
 return {avatars:document.querySelectorAll('.avatar-frame-layer').length,active:document.querySelectorAll('.avatar-frame-effects').length,animations:document.getAnimations().length,fps:Math.round(times.length*1000/(performance.now()-start)),overflow:document.documentElement.scrollWidth-innerWidth}
 })
 console.log(mode,stats,errors)
 assert.deepEqual(errors,[])
 assert.ok(stats.animations>0)
 assert.equal(stats.overflow,0)
 if(mode==='many')assert.ok(stats.active<=4)
 if(mode==='all'){
   assert.equal(stats.avatars,16)
   assert.equal(stats.active,16)
   assert.equal(await p.evaluate(()=>[...document.querySelectorAll('.avatar-frame-effect-layer')].every(el=>el.getAnimations({subtree:true}).some(a=>a.playState==='running'))),true)
 }
 if(mode==='many'){
   await p.evaluate(()=>Reflect.get(window,'pref')('off'))
   await p.waitForFunction(()=>!document.querySelector('.avatar-frame-effects'))
   assert.equal(await p.locator('.avatar-frame-layer').count(),400)
   await p.evaluate(()=>Reflect.get(window,'pref')('reduced'))
   await p.waitForSelector('.avatar-frame-effects[data-mode="reduced"] .avatar-effect-particle')
 }
 await writeFile(root+'/'+mode+'.json',JSON.stringify(stats))
 await p.screenshot({path:root+'/'+mode+'.png'})
 if(record)await p.waitForTimeout(4800)
 if(mode==='admin'){
 await p.getByText('暂停预览').click()
 await p.getByText('继续播放').click()
 await p.getByText('冬日',{exact:true}).click()
 await p.setViewportSize({width:360,height:640})
 const preview=p.getByTestId('avatar-fx-preview')
 const scene=preview.getByLabel('预览场景')
 await scene.selectOption('1')
 await preview.locator('.avatar-frame-effects[data-scene="header"]:visible').waitFor()
 await scene.selectOption('0')
 await p.getByRole('button',{name:'呼吸光效',exact:true}).click()
 const scroll=p.getByTestId('frame-dialog-scroll')
 assert.ok(await scroll.evaluate(el=>el.scrollHeight>el.clientHeight))
 await scroll.evaluate(el=>{el.scrollTop=220})
 const box=await preview.boundingBox()
 assert.ok(box&&box.y>=0&&box.y<32&&box.height<195,'mobile preview remains pinned and compact')
 const x=p.getByRole('slider',{name:'水平偏移'})
 const y=p.getByRole('slider',{name:'垂直偏移'})
 const size=p.getByRole('slider',{name:'光圈直径'})
 await x.focus();await x.press('ArrowRight')
 await y.focus();await y.press('ArrowDown')
 await size.focus();await size.press('ArrowDown')
 const halo=preview.locator('.avatar-frame-effects[data-scene="profile"]:visible .avatar-effect-breathing-glow')
 assert.deepEqual(await halo.evaluate(el=>({
   offset:getComputedStyle(el.parentElement!).translate,
   scale:getComputedStyle(el.parentElement!).scale,
 })),{offset:'1% -1%',scale:'0.99'})
 await p.getByRole('button',{name:'位置归中'}).click()
 assert.equal(await halo.evaluate(el=>getComputedStyle(el.parentElement!).translate),'0% 0%')
 await p.screenshot({path:root+'/mobile-editor.png'})
 await p.screenshot({path:root+'/mobile.png',fullPage:true})
 assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 }
 const video=p.video()
 await ctx.close()
 if(video)await video.saveAs(root+'/'+mode+'.webm')
 }
 }finally{await browser.close()}
}
run().catch(e=>{console.error(e);process.exitCode=1})
