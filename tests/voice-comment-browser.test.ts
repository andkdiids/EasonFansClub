import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdir } from 'node:fs/promises'
import { chromium,webkit } from 'playwright'
import { normalizeVoiceCommentAudio } from '../lib/voice-comment-audio'
import { readWebAccountMediaReadView,isWebAccountProtectedMediaPath } from '../lib/web-account-media-view'
import { syntheticWave } from './fixtures/angel-gift-cd-loopback'
const require=createRequire(import.meta.url)
const entry=`
import React,{useRef,useState,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {VoiceCommentComposer} from './components/VoiceCommentComposer'
import {VoiceCommentPlayer} from './components/VoiceCommentPlayer'
import {registerVoiceMusicBridge} from './lib/voice-media-session'
function App(){
 const ref=useRef(null),[state,setState]=useState({ready:false,busy:false,open:false}),[voice,setVoice]=useState(null),[result,setResult]=useState(''),[account,setAccount]=useState('fixture-a')
 useEffect(()=>{window.voiceProof={pause:0,resume:0};return registerVoiceMusicBridge({suspend(){window.voiceProof.pause++;return {resume:()=>{window.voiceProof.resume++}}}})},[])
 return <main style={{maxWidth:600,margin:'auto',padding:12}}><button id="invalidate" onClick={()=>{window.dispatchEvent(new Event('ecfc:account-view-invalidated'));setAccount('fixture-b')}}>Switch account</button>
 <VoiceCommentComposer key={account} ref={ref} postId="fixture-post" accountKey={account} onStateChange={setState}/>
 <button id="send" disabled={!state.ready||state.busy} onClick={async()=>{try{const id=await ref.current.prepareForSend();const r=await fetch('/fixture-commit',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({voiceResourceId:id})});const j=await r.json();setVoice(j);setResult('sent');ref.current.clear()}catch(e){setResult(e.message)}}}>Send fixture</button><div id="result">{result}</div>
 {voice&&<VoiceCommentPlayer voice={voice} canReport/>}<VoiceCommentPlayer voice={{resourceId:'fixture-existing',durationMs:1400,waveform:Array.from({length:80},(_,i)=>Math.round(30+i*2)),hasAudibleSignal:true}} canReport/>
 </main>
}
createRoot(document.querySelector('#root')).render(<App/>)
`
test('protected voice read paths are exact; writes never admitted by media account pinning',()=>{
 assert.equal(isWebAccountProtectedMediaPath('/api/voice-comment/audio/fixture-existing'),true)
 assert.equal(isWebAccountProtectedMediaPath('/api/admin/voice-comments/reports/case-1/evidence'),true)
 for(const path of ['/api/voice-comment/audio/fixture-existing/event','/api/voice-comment/report/fixture-existing','/api/voice-comment/upload','/api/admin/voice-comments/reports/case-1','/api/admin/voice-comments/reports/case-1/reverse'])assert.equal(isWebAccountProtectedMediaPath(path),false)
})
test('Chromium actual MediaRecorder and neutral test audio, explicit preview, upload, play, report and account invalidation; WebKit lazy player layout',{skip:process.env.VOICE_COMMENT_BROWSER_QA!=='1',timeout:120_000},async t=>{
 const built=await (createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{path:string;text:string}[]}>}).build({stdin:{contents:entry,loader:'tsx',resolveDir:process.cwd()},bundle:true,write:false,jsx:'automatic',platform:'browser',alias:{'@':process.cwd()},define:{'process.env.NODE_ENV':'"production"'},banner:{js:'var process={env:{}};'}})
 const existing=await normalizeVoiceCommentAudio({bytes:syntheticWave(1400,440),declaredMime:'audio/wav',maxSeconds:15,maxBytes:2*1024*1024})
 let uploaded:Awaited<ReturnType<typeof normalizeVoiceCommentAudio>>|null=null,uploads=0,commits=0,audioReads=0,events=0,reports=0
 const server=createServer(async(req,res)=>{try{
  const u=new URL(req.url||'/','http://127.0.0.1'),path=u.pathname
  const json=(data:unknown,status=200)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data))}
  if(path==='/'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><html data-ecfc-account-scope="group-fixture:7"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script src="/fixture.js"></script>')}
  if(path==='/fixture.js'){res.writeHead(200,{'Content-Type':'application/javascript'});return res.end(built.outputFiles[0].text)}
  if(path==='/api/voice-comment/permission')return json({ok:true,data:{enabled:true,seconds:u.searchParams.has('locked')?0:15,registeredDays:80,historicalLongestCheckin:17,historicalMaxSeconds:15,longQualificationSeconds:30,taskStreakExact:true,adminExempt:false,dailyTaskStreak:4,firstAdvancedDays:15,nestedReplyEnabled:true,textWithVoiceEnabled:true,advancedActive:false,unrepairedDays:0,recoveryRequired:0,recoveryProgress:0,recoveryRemaining:0,penalty:null,globallyBlocked:false,stages:[{seconds:15,registrationDays:15,checkinDays:10},{seconds:30,registrationDays:60,checkinDays:10},{seconds:45,registrationDays:100,checkinDays:90},{seconds:60,registrationDays:150,checkinDays:120}]}})
  if(path==='/api/voice-comment/upload'){
   const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c));const source=Buffer.concat(chunks);console.log(JSON.stringify({recorderMime:String(req.headers['content-type']),bytes:source.length,containerMagic:source.subarray(0,12).toString('hex')}));uploaded=await normalizeVoiceCommentAudio({bytes:source,declaredMime:String(req.headers['content-type']),maxSeconds:15,maxBytes:2*1024*1024});uploads++
   return json({ok:true,data:{resourceId:'fixture-uploaded',durationMs:uploaded.durationMs,waveform:uploaded.waveform,hasAudibleSignal:uploaded.hasAudibleSignal}})
  }
  if(path==='/fixture-commit'){
   const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c));assert.equal(JSON.parse(Buffer.concat(chunks).toString()).voiceResourceId,'fixture-uploaded');assert.ok(uploaded);commits++
   return json({resourceId:'fixture-uploaded',durationMs:uploaded.durationMs,waveform:uploaded.waveform,hasAudibleSignal:uploaded.hasAudibleSignal})
  }
  if(path.endsWith('/event')){events++;return json({ok:true})}
  if(path.startsWith('/api/voice-comment/report/')){reports++;return json({ok:true})}
  if(path.startsWith('/api/voice-comment/audio/')){
   const view=readWebAccountMediaReadView(u.pathname+u.search);assert.deepEqual(view.view,{containerId:'group-fixture',generation:'7'})
   audioReads++;const data=path.endsWith('fixture-uploaded')?uploaded:existing;assert.ok(data)
   const range=String(req.headers.range||''),m=/^bytes=(\d+)-(\d*)$/.exec(range),begin=m?Math.min(data.bytes.length-1,Number(m[1])):0,end=m?.[2]?Math.min(data.bytes.length-1,Number(m[2])):data.bytes.length-1
   res.writeHead(m?206:200,{'Content-Type':'audio/mp4','Content-Length':end-begin+1,'Accept-Ranges':'bytes',...(m?{'Content-Range':'bytes '+begin+'-'+end+'/'+data.bytes.length}:{})});return res.end(data.bytes.subarray(begin,end+1))
  }
  res.writeHead(404);res.end()
 }catch(e){console.error('voice-browser-fixture',e instanceof Error?e.message:'unknown');res.writeHead(500);res.end()}})
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()})
 const address=server.address();assert.ok(address&&typeof address==='object');const origin='http://127.0.0.1:'+address.port
 await mkdir('artifacts/evidence/voice-comment-v1',{recursive:true})
 const browser=await chromium.launch({args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio']})
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},permissions:['microphone']})
  const page=await context.newPage();await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
  await page.goto(origin);await page.getByRole('button',{name:'語音評論'}).click();assert.equal(audioReads,0);assert.equal(uploads,0)
  await page.getByRole('button',{name:'開始錄音'}).click();await page.getByRole('button',{name:'完成錄音'}).waitFor();await page.waitForTimeout(1400)
  await page.screenshot({path:'artifacts/evidence/voice-comment-v1/isolated-mobile-recording.png',fullPage:true})
  await page.getByRole('button',{name:'完成錄音'}).click();await page.getByRole('button',{name:'試聽',exact:true}).waitFor();assert.equal(uploads,0);assert.equal(commits,0);assert.ok(await page.locator('#send').isEnabled())
  await page.screenshot({path:'artifacts/evidence/voice-comment-v1/isolated-mobile-preview.png',fullPage:true})
  await page.locator('#send').click();await page.waitForFunction(()=>document.querySelector('#result')?.textContent==='sent');assert.equal(uploads,1);assert.equal(commits,1);assert.ok(uploaded)
  await page.getByRole('button',{name:'播放語音'}).first().click();await page.waitForFunction(()=>!!document.querySelector('[aria-label="暫停語音"]'));assert.ok(audioReads>0)
  await page.getByRole('button',{name:'倍速 1'}).first().click()
  await page.screenshot({path:'artifacts/evidence/voice-comment-v1/isolated-mobile-player.png',fullPage:true})
  await page.getByRole('button',{name:'舉報語音'}).last().click();await page.locator('select').last().selectOption('ABUSE');await page.getByRole('button',{name:'提交舉報'}).click();await page.getByText('已收到你的舉報，醫務部將進行審核。').waitFor();assert.equal(reports,1)
  await page.locator('#invalidate').click();await page.waitForFunction(()=>!document.querySelector('[aria-label="暫停語音"]'));console.log(JSON.stringify({chromiumActualRecorder:true,uploads,commits,audioReads,events,reports}))
  await context.close()
 }finally{await browser.close()}
 const wk=await webkit.launch()
 try{const ctx=await wk.newContext({viewport:{width:1280,height:800}}),page=await ctx.newPage();await page.goto(origin);const baseline=audioReads;await page.getByRole('button',{name:'播放語音'}).waitFor();assert.equal(audioReads,baseline);await page.screenshot({path:'artifacts/evidence/voice-comment-v1/isolated-pc-webkit-player.png',fullPage:true});await ctx.close()}finally{await wk.close()}
})
