import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { chromium } from 'playwright'
const require=createRequire(import.meta.url)
test('Actual badge music editor: stable song version, interval save, explicit approval and revoke',{skip:process.env.BADGE_CD_ADMIN_BROWSER!=='1',timeout:30000},async()=>{
 const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>):Promise<{outputFiles:{text:string}[]}>}
 const built=await esbuild.build({stdin:{contents:"import React from 'react';import {createRoot} from 'react-dom/client';import {BadgeCdMusicConfig} from './app/admin/badges/BadgeCdMusicConfig';createRoot(document.getElementById('root')).render(<BadgeCdMusicConfig badgeId='b-fixture'/>);",loader:'tsx',resolveDir:process.cwd()},write:false,bundle:true,jsx:'automatic',platform:'browser',define:{'process.env.NODE_ENV':'"production"'}})
 const browser=await chromium.launch()
 const songs=[{id:'live-version',title:'Synthetic song',artist:'Fixture',trackType:'Live',concertVersion:'Live 2026',duration:150,sourceAudioDurationMs:150000,MusicAlbum:{name:'Live album'}},
  {id:'studio-version',title:'Synthetic song',artist:'Fixture',trackType:'Studio',concertVersion:null,duration:60,sourceAudioDurationMs:60000,MusicAlbum:{name:'Studio album'}}]
 let binding:Record<string,unknown>|null=null
 let requests:string[]=[]
 try{
  const page=await browser.newPage({viewport:{width:390,height:844}})
  await page.route('http://cd-admin.fixture/**',async route=>{
   const req=route.request(),url=new URL(req.url()),method=req.method()
   if(url.pathname==='/'){await route.fulfill({contentType:'text/html',body:'<main id="root"></main><script src="/bundle.js"></script>'});return}
   if(url.pathname==='/bundle.js'){await route.fulfill({contentType:'application/javascript',body:built.outputFiles[0].text});return}
   requests.push(method+' '+url.pathname)
   let data:unknown={binding,playbackAvailable:false}
   if(url.pathname.endsWith('/clip')&&method==='POST'){
     const body=req.postDataJSON();assert.equal(body.approved,true);assert.equal(body.startMs,45000);assert.equal(body.endMs,105000)
     data={revision:'approved-fixture',durationMs:60000}
   }else if(url.pathname.endsWith('/clip')&&method==='DELETE'){data={ready:false}}
   else if(method==='GET'&&url.searchParams.has('q'))data={songs}
   else if(method==='PUT'){
     const body=req.postDataJSON()
     assert.deepEqual(body,{songId:'live-version',startMs:45000,durationMs:60000,enabled:true})
     binding={...body,song:songs[0]};data={binding,playbackAvailable:false}
   }else if(method==='DELETE'){binding=null;data={binding,playbackAvailable:false}}
   await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)})
  })
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message))
  await page.goto('http://cd-admin.fixture/')
  await page.getByPlaceholder('输入关键词').fill('Synthetic')
  await page.getByRole('button',{name:/Live album/}).click()
  await page.getByLabel('起始（秒）').fill('45')
  await page.getByLabel('时长（秒）').fill('61')
  assert.equal(await page.getByRole('button',{name:'保存音乐配置'}).isDisabled(),true)
  await page.getByLabel('时长（秒）').fill('60')
  await page.getByLabel('启用试听（授权通过后生效）').check()
  await page.getByRole('button',{name:'保存音乐配置'}).click()
  await page.getByText('已保存配置，播放仍需音源授权验证').waitFor()
  assert.equal(await page.locator('audio').count(),0)
  await page.getByText('试听授权与片段预览').click()
  assert.equal(await page.getByRole('button',{name:'生成授权试听片段'}).isDisabled(),true)
  await page.getByLabel('授权凭证或记录编号').fill('synthetic approval')
  await page.getByLabel('授权有效期至').fill('2030-01-01T12:00')
  await page.getByLabel('我已核实该音源允许在CD唱片机播放目前配置的片段').check()
  await page.getByRole('button',{name:'生成授权试听片段'}).click()
  await page.locator('audio').waitFor()
  assert.match(await page.locator('audio').getAttribute('src')||'',/approved-fixture/)
  await page.getByRole('button',{name:'撤销试听授权'}).click()
  await page.locator('audio').waitFor({state:'detached'})
  await page.getByRole('button',{name:'解除绑定'}).click()
  await page.getByText('未绑定单曲',{exact:true}).waitFor()
  assert.ok(requests.some(r=>r.startsWith('DELETE ')&&r.endsWith('/clip')))
  assert.equal(errors.length,0,errors.join('\n'))
 }finally{await browser.close()}
})
