import assert from 'node:assert/strict'
import test from 'node:test'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
import {mkdir,readFile} from 'node:fs/promises'
import {chromium,webkit} from 'playwright'
import {normalizeVoiceCommentAudio} from '../lib/voice-comment-audio'
import {DEFAULT_CHAMELEON_POLICY,chameleonEffectUnlocked} from '../lib/voice-chameleon-policy'
import {syntheticWave} from './fixtures/angel-gift-cd-loopback'
const require=createRequire(import.meta.url)
const entry=`
import React,{useRef,useState,useEffect} from 'react'
import {createRoot} from 'react-dom/client'
import {VoiceCommentComposer} from './components/VoiceCommentComposer'
import {VoiceCommentPlayer} from './components/VoiceCommentPlayer'
import {registerVoiceMusicBridge} from './lib/voice-media-session'
import {decodeChameleonPcm} from './lib/voice-chameleon-client'
import {DEFAULT_CHAMELEON_POLICY} from './lib/voice-chameleon-policy'
function App(){
 const composer=useRef(null),[state,setState]=useState({ready:false,busy:false,open:false}),[voice,setVoice]=useState(null),[result,setResult]=useState(''),[account,setAccount]=useState('fixture-a')
 useEffect(()=>{window.proof={pause:0,resume:0};return registerVoiceMusicBridge({suspend(){window.proof.pause++;return {resume:()=>{window.proof.resume++}}}})},[])
 async function workerCheck(){try{const b=await fetch('/test.wav').then(r=>r.blob()),pcm=await decodeChameleonPcm(b,15),worker=new Worker(new URL('../lib/voice-chameleon-worker.ts',import.meta.url)),params=DEFAULT_CHAMELEON_POLICY.effects[4].params
 worker.onmessage=e=>{if(e.data.ok)setResult(String(e.data.durationMs));else setResult('worker failed');worker.terminate()}
 worker.onerror=()=>setResult('worker error');worker.postMessage({id:1,pcm:pcm.buffer,params,maxSeconds:15},[pcm.buffer])}catch(e){setResult('decode error: '+String(e))}}
 return <main className="mx-auto max-w-xl p-2"><button id="invalidate" onClick={()=>{window.dispatchEvent(new Event('ecfc:account-view-invalidated'));setAccount('fixture-b')}}>切換測試帳號</button>
 <VoiceCommentComposer key={account} ref={composer} postId="fixture-post" accountKey={account} onStateChange={setState}/>
 <button id="send" disabled={!state.ready||state.busy} onClick={async()=>{try{const id=await composer.current.prepareForSend();const response=await fetch('/fixture-commit',{method:'POST',body:JSON.stringify({voiceResourceId:id})});setVoice(await response.json());setResult('sent');composer.current.clear()}catch(e){setResult(e.message)}}}>Send</button>
 <button id="worker-check" onClick={()=>void workerCheck()}>Worker compatibility</button><div id="result">{result}</div>{voice&&<VoiceCommentPlayer voice={voice} canReport/>}</main>
}
createRoot(document.querySelector('#root')).render(<App/>)
`
test('real recording, client worker, retained effects, quick switching and final-only WAV on Chromium plus WebKit worker', {skip:process.env.VOICE_CHAMELEON_BROWSER_QA!=='1',timeout:180_000},async t=>{
 const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{text:string}[]}>}
 const common={bundle:true,write:false,platform:'browser',alias:{'@':process.cwd()},define:{'process.env.NODE_ENV':'"production"'},banner:{js:'var process={env:{}};'}}
 const [app,worker]=await Promise.all([esbuild.build({...common,stdin:{contents:entry,loader:'tsx',resolveDir:process.cwd()},format:'esm',jsx:'automatic'}),esbuild.build({...common,entryPoints:['lib/voice-chameleon-worker.ts'],format:'iife'})])
 const css=(await require("postcss")([require("tailwindcss")({config:"tailwind.config.ts"})]).process(await readFile("app/globals.css","utf8"),{from:"app/globals.css"})).css
 let profileStage=60,failUploadOnce=true,failedKey:string|null=null
 let uploaded:Awaited<ReturnType<typeof normalizeVoiceCommentAudio>>|null=null,uploads=0,commits=0,uploadSelection:{effectId:string|null;sourceMs:number}|null=null
 const server=createServer(async(req,res)=>{try{
  const u=new URL(req.url||'/','http://127.0.0.1'),p=u.pathname
  const json=(data:unknown,status=200)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(data))}
  if(p==='/'){res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>')}
  if(p==='/fixture.js'||p==='/lib/voice-chameleon-worker.ts'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(p==='/fixture.js'?app.outputFiles[0].text:worker.outputFiles[0].text)}
  if(p==='/fixture.css'){res.writeHead(200,{'content-type':'text/css'});return res.end(css)}
  if(p==='/test.wav'){res.writeHead(200,{'content-type':'audio/wav'});return res.end(syntheticWave(2800,440))}
  if(p==='/api/voice-comment/permission')return json({ok:true,data:{enabled:true,seconds:15,historicalMaxSeconds:profileStage,registeredDays:200,historicalLongestCheckin:130,longQualificationSeconds:60,dailyTaskStreak:1,taskStreakExact:true,adminExempt:false,firstAdvancedDays:15,nestedReplyEnabled:true,textWithVoiceEnabled:true,advancedActive:false,unrepairedDays:1,recoveryRequired:3,recoveryProgress:1,recoveryRemaining:2,penalty:null,globallyBlocked:false,stages:[{seconds:15,registrationDays:15,checkinDays:10}],chameleon:{enabled:true,effects:DEFAULT_CHAMELEON_POLICY.effects.map(e=>({...e,unlocked:chameleonEffectUnlocked(e,profileStage,false)}))}}})
  if(p==='/api/voice-comment/chameleon/event'){for await(const _ of req){void _}return json({ok:true})}
  if(p==='/api/voice-comment/upload'){
   const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c));const source=Buffer.concat(chunks)
   uploadSelection={effectId:u.searchParams.get('effectId'),sourceMs:Number(u.searchParams.get('sourceMs'))};assert.equal(req.headers['content-type'],'audio/wav');assert.equal(uploadSelection.effectId,'alien');assert.equal(u.searchParams.get('effectVersion'),'2')
   if(failUploadOnce){failUploadOnce=false;failedKey=u.searchParams.get("requestKey");return json({ok:false,code:"VOICE_UPLOAD_TEMPORARILY_UNAVAILABLE"},503)}
   if(failedKey){assert.equal(u.searchParams.get("requestKey"),failedKey);failedKey=null}
   uploaded=await normalizeVoiceCommentAudio({bytes:source,declaredMime:'audio/wav',maxSeconds:15,maxBytes:2*1024*1024});assert.ok(Math.abs(uploaded.durationMs-Math.max(1000,uploadSelection.sourceMs/1.7))<=60);uploads++
   return json({ok:true,data:{resourceId:'fixture-uploaded'}})
  }
  if(p==='/fixture-commit'){for await(const _ of req){void _}assert.ok(uploaded);commits++;return json({resourceId:'fixture-uploaded',durationMs:uploaded.durationMs,waveform:uploaded.waveform,hasAudibleSignal:uploaded.hasAudibleSignal,effect:{id:'alien',name:'阿怪',version:2}})}
  res.writeHead(404);res.end()
 }catch(error){console.error('chameleon-fixture',error instanceof Error?error.message:'unknown');res.writeHead(500);res.end()}})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();server.close()})
 const address=server.address();assert.ok(address&&typeof address==='object');const origin='http://127.0.0.1:'+address.port
 const screenshots='artifacts/evidence/voice-chameleon-v1';await mkdir(screenshots,{recursive:true})
 const browser=await chromium.launch({args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream','--mute-audio']})
 try{
  for(const [width,theme] of [[390,"day"],[390,"midnight"],[1280,"day"],[1280,"midnight"]] as const){
   const context=await browser.newContext({viewport:{width,height:844},permissions:['microphone']}),page=await context.newPage()
   await page.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort())
   await page.goto(origin);await page.evaluate(theme=>{document.documentElement.dataset.theme=theme;document.documentElement.classList.toggle("dark",theme==="midnight")},theme);page.on("pageerror",e=>console.error("chameleon-page-error",e.message));await page.getByRole('button',{name:'語音評論'}).click()
   await page.getByRole('button',{name:'開始錄音'}).click();await page.getByRole('button',{name:'完成錄音'}).waitFor();await page.waitForTimeout(2600);await page.getByRole('button',{name:'完成錄音'}).click()
   await page.getByRole('button',{name:'變色龍',exact:true}).waitFor();assert.equal(await page.locator('[aria-label="變色龍音效"]').count(),0)
   await page.screenshot({path:screenshots+'/composer-'+width+'-'+theme+'-collapsed.png'})
   await page.getByRole('button',{name:'變色龍',exact:true}).click();const panel=page.locator('[aria-label="變色龍音效"]')
   assert.equal(await panel.getByRole('button').count(),8);assert.equal(await panel.getByRole('button',{name:'原聲'}).getAttribute('aria-pressed'),'true')
   await panel.getByRole('button',{name:'時光倒流'}).click();await panel.getByRole('button',{name:'阿怪'}).click();await panel.getByRole('button',{name:'改造人'}).click();await panel.getByRole('button',{name:'阿怪'}).click()
   await page.waitForFunction(()=>Array.from(document.querySelectorAll('[aria-pressed="true"]')).some(e=>e.textContent?.includes('阿怪'))&&!(document.querySelector('#send') as HTMLButtonElement)?.disabled)
   assert.ok(await page.locator('#send').isEnabled());assert.equal(uploads,commits)
   await page.screenshot({path:screenshots+'/composer-'+width+'-'+theme+'-expanded.png'})
   await panel.getByRole('button',{name:'原聲'}).click();assert.equal(await panel.getByRole('button',{name:'原聲'}).getAttribute('aria-pressed'),'true')
   await panel.getByRole('button',{name:'阿怪'}).click();await page.waitForFunction(()=>Array.from(document.querySelectorAll('[aria-pressed="true"]')).some(e=>e.textContent?.includes('阿怪'))&&!(document.querySelector('#send') as HTMLButtonElement)?.disabled)
   await page.getByRole('button',{name:'試聽',exact:true}).click();await page.waitForFunction(()=>window.document.body.textContent?.includes('暫停試聽'));await page.getByRole('button',{name:'暫停試聽',exact:true}).click()
   if(width===390&&theme==="day"){await page.locator("#send").click();await page.waitForFunction(()=>Boolean(document.querySelector("#result")?.textContent)&&document.querySelector("#result")?.textContent!=="sent"&&!(document.querySelector("#send") as HTMLButtonElement)?.disabled);assert.equal(uploads,0);assert.equal(await panel.getByRole("button",{name:"阿怪"}).getAttribute("aria-pressed"),"true")}
   await page.locator('#send').click();await page.waitForFunction(()=>document.querySelector('#result')?.textContent==='sent');assert.equal(uploads,commits);await page.locator('.voice-comment-strip').getByText('阿怪',{exact:true}).waitFor()
   await page.screenshot({path:screenshots+'/comment-'+width+'-'+theme+'.png'})
   await page.locator('#invalidate').click();assert.equal(await panel.count(),0);await context.close()
  }
  // Four stages share the same actual recording UI. A reduced current duration
  // can still retain history, while never-unlocked effects show a lock.
  for(const [stage,locked] of [[15,5],[30,3],[45,1],[60,0]]){
   profileStage=stage
   const ctx=await browser.newContext({viewport:{width:390,height:844},permissions:['microphone']}),page=await ctx.newPage()
   await page.goto(origin);await page.getByRole('button',{name:'語音評論'}).click();await page.getByRole('button',{name:'開始錄音'}).click();await page.getByRole('button',{name:'完成錄音'}).waitFor();await page.waitForTimeout(1400);await page.getByRole('button',{name:'完成錄音'}).click();await page.getByRole('button',{name:'變色龍',exact:true}).click()
   const panel=page.locator('[aria-label="變色龍音效"]');assert.equal(await panel.locator('[aria-label="尚未解鎖"]').count(),locked)
   if(locked){await panel.getByRole('button',{name:/時光倒流/}).click();await panel.getByText('解鎖60秒語音權限後即可使用。').waitFor();assert.equal(await panel.getByRole('button',{name:'原聲'}).getAttribute('aria-pressed'),'true')}
   await page.screenshot({path:screenshots+'/permission-'+stage+'.png'});assert.equal(uploads,4);await ctx.close()
  }
 }finally{await browser.close()}
 const wk=await webkit.launch();try{const page=await wk.newPage();await page.goto(origin);await page.locator('#worker-check').click();await page.waitForFunction(()=>Boolean(document.querySelector('#result')?.textContent));const result=await page.locator('#result').textContent();console.log('WebKit actual worker output: '+result);assert.ok(result&&/^\d+$/.test(result)&&Math.abs(Number(result)-Math.ceil(2800/1.7))<=3,'WebKit worker failed: '+result);await page.close()}finally{await wk.close()}
 assert.equal(uploads,4);assert.equal(commits,4);console.log('REAL_CHAMELEON_BROWSER_FINAL_WAV_WORKER_RACE_ORIGINAL_RESTORE=PASS')
})
test('actual admin Chameleon panel edits versioned params, auditions locally, displays stats', {skip:process.env.VOICE_CHAMELEON_BROWSER_QA!=='1',timeout:120_000},async t=>{
 const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{text:string}[]}>}
 const common={bundle:true,write:false,platform:'browser',alias:{'@':process.cwd()},define:{'process.env.NODE_ENV':'"production"'},banner:{js:'var process={env:{}};'}}
 const entry="import React from 'react';import{createRoot}from'react-dom/client';import{ChameleonAdminPanel}from'./app/admin/voice-comments/ChameleonAdminPanel';createRoot(document.querySelector('#root')).render(<main className='mx-auto max-w-4xl p-3'><h1>隔離驗收樣本</h1><ChameleonAdminPanel/></main>)"
 const [app,worker]=await Promise.all([esbuild.build({...common,stdin:{contents:entry,loader:'tsx',resolveDir:process.cwd()},format:'esm',jsx:'automatic'}),esbuild.build({...common,entryPoints:['lib/voice-chameleon-worker.ts'],format:'iife'})])
 const css=(await require('postcss')([require('tailwindcss')({config:'tailwind.config.ts'})]).process(await readFile('app/globals.css','utf8'),{from:'app/globals.css'})).css
 let saves=0
 const config={...DEFAULT_CHAMELEON_POLICY,enabled:true}
 const server=createServer(async(req,res)=>{try{
  const p=new URL(req.url||'/','http://127.0.0.1').pathname
  const json=(data:unknown)=>{res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(data))}
  if(p==='/'){res.writeHead(200,{'content-type':'text/html'});return res.end('<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>')}
  if(p==='/fixture.css'){res.writeHead(200,{'content-type':'text/css'});return res.end(css)}
  if(p==='/fixture.js'||p==='/lib/voice-chameleon-worker.ts'){res.writeHead(200,{'content-type':'application/javascript'});return res.end(p==='/fixture.js'?app.outputFiles[0].text:worker.outputFiles[0].text)}
  if(p==='/api/admin/voice-comments/chameleon'&&req.method==='PATCH'){const chunks:Buffer[]=[];for await(const c of req)chunks.push(Buffer.from(c));const body=JSON.parse(Buffer.concat(chunks).toString());assert.equal(body.expectedVersion,1);assert.equal(body.reason,'synthetic admin QA');assert.equal(body.policy.effects.find((x:{id:string})=>x.id==='alien').params.speed,1.75);saves++;return json({ok:true,data:{version:2,policy:{...body.policy,version:2}}})}
  if(p==='/api/admin/voice-comments/chameleon')return json({ok:true,data:{version:1,policy:config},releaseReady:true})
  if(p.endsWith('/statistics'))return json({ok:true,data:{total:0,changed:0,original:0,changedUsers:0,rows:config.effects.map(e=>({id:e.id,name:e.name,count:0,users:0,share:0,unlocked:0,reports:0,confirmed:0,clientAttempts:0,clientSuccesses:0,clientFailures:0,clientSuccessRate:null,clientAverageProcessingMs:0}))}})
  res.writeHead(404);res.end()
 }catch(error){console.error('chameleon-admin-fixture',error instanceof Error?error.message:'unknown');res.writeHead(500);res.end()}})
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();server.close()});const addr=server.address();assert.ok(addr&&typeof addr==='object')
 const browser=await chromium.launch({args:['--mute-audio']})
 try{
  const page=await browser.newPage({viewport:{width:1280,height:900}});await page.goto('http://127.0.0.1:'+addr.port)
  await page.getByRole('heading',{name:'變色龍 · 音效管理'}).waitFor();await page.getByText('語音總數：0').waitFor()
  const details=page.locator('details').filter({has:page.locator('summary').filter({hasText:'阿怪'})});await details.locator('summary').click()
  await details.getByText('處理速度',{exact:true}).locator('input').fill('1.75')
  await page.locator('input[type=file]').setInputFiles({name:'fixture.wav',mimeType:'audio/wav',buffer:syntheticWave(4000,400)})
  await details.getByRole('button',{name:'試聽 阿怪'}).click();await page.getByText('阿怪 試聽中').waitFor()
  await page.getByRole('button',{name:'停止試聽'}).click()
  await page.getByPlaceholder('修改原因（必填）').fill('synthetic admin QA');await page.getByRole('button',{name:'保存設定'}).click()
  await page.getByText('已保存並寫入管理審計。既有音頻不會改變。').waitFor();assert.equal(saves,1)
  await page.screenshot({path:'artifacts/evidence/voice-chameleon-v1/admin-config-fixture.png',fullPage:true})
  await page.getByRole('heading',{name:'變色龍 · 數據統計'}).scrollIntoViewIfNeeded()
  await page.screenshot({path:'artifacts/evidence/voice-chameleon-v1/admin-statistics-fixture.png'})
  await page.close()
 }finally{await browser.close()}
})