import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { chromium } from 'playwright'
import type { InitialProfile } from '@/app/profile/ProfileSettingsForm'
const profile: InitialProfile = {
  uid:727,nickname:'Fixture',nicknameChange:{lastChangedAt:null,nextAllowedAt:null,canChange:true,cooldownDays:30,opportunityAvailable:true,cooldownActive:false},
  nicknameViolation:false,avatarUrl:'/qa/avatar.svg',defaultAvatarOptions:[],backgroundUrl:'',bio:'',gender:null,customGender:'',
  bioViolation:false,location:null,email:'',phone:'',emailVerifiedAt:null,phoneVerifiedAt:null,wallVisibility:'PUBLIC',birthMonth:null,birthDay:null,
  birthdaySetAt:null,birthdateSelfEditCount:0,canEditBirthdate:true,birthdayPublic:false,showBadgeActivity:true,showBadgeProgressNotifications:true,
}
const gif=Buffer.from('47494638396101000100800000000000ffffff21ff0b4e45545343415045322e30030102000021f90401070000002c000000000100010000020244010021f904010d0000002c00000000010001000002024c01003b','hex')
test('real mobile-width profile interaction uploads exact GIF without offering destructive crop; static crop remains', {timeout:120000,skip:process.env.DYNAMIC_AVATAR_BROWSER !== '1'},async()=>{
  const esbuild=createRequire(require.resolve('tsx/package.json'))('esbuild')
  const {outputFiles}=await esbuild.build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:
    "import {createRoot} from 'react-dom/client'; import {AppRouterContext} from 'next/dist/shared/lib/app-router-context.shared-runtime'; import {ProfileEditorDrawer} from './app/profile/ProfileEditorDrawer'; export function mount(target, profile) {const noop=()=>{}; const router={back:noop,forward:noop,refresh:noop,push:noop,replace:noop,prefetch:noop};createRoot(target).render(<AppRouterContext.Provider value={router}><ProfileEditorDrawer initialOpen hideTrigger initialProfile={profile}/></AppRouterContext.Provider>)}"
  },bundle:true,write:false,platform:'browser',format:'cjs',jsx:'automatic',alias:{'@':process.cwd()},nodePaths:process.env.NODE_PATH ? [process.env.NODE_PATH] : [],define:{'process.env.NODE_ENV':'"production"'}})
  const browser=await chromium.launch({channel:'chrome'}).catch(()=>chromium.launch())
  try {
    const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true})
    const received:Buffer[]=[]
    const comments=Buffer.concat([Buffer.from([0x21,0xfe]),...Array.from({length:44000},()=>Buffer.concat([Buffer.from([255]),Buffer.alloc(255,32)])),Buffer.from([0])])
    const raw=Buffer.concat([gif.subarray(0,-1),comments,Buffer.from([0x3b])])
    let chunks=0,commits=0;const done=new Set<string>()
    await ctx.route('**/*',async route=>{
      const url=new URL(route.request().url())
      if(url.hostname!=='profile.fixture.test')return route.abort()
      if(url.pathname==='/profile')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div></html>'})
      if(url.pathname.endsWith('.svg'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#4c8ca9"/></svg>'})
      if(url.pathname.endsWith('/chunks')){
        const scope=url.pathname.includes('/avatar/')?'avatar':'background',query=url.searchParams,id=query.get('id')
        if(!query.size)return route.fulfill({json:{enabled:true,maxBytes:128*1024*1024}})
        switch(query.get('action')){
          case 'init':assert.equal(Number(query.get('bytes')),raw.length);return route.fulfill({json:{assetId:id,state:'UPLOADING',partBytes:4*1024*1024}})
          case 'status':return route.fulfill({json:done.has(scope)?{assetId:id,state:'READY',url:'/qa/avatar.gif'}:{assetId:id,state:'UPLOADING',parts:[]}})
          case 'part':{const index=Number(query.get('index')),part=route.request().postDataBuffer()!;assert.deepEqual(part,raw.subarray(index*4*1024*1024,(index+1)*4*1024*1024));assert.equal(query.get('sha256'),createHash('sha256').update(part).digest('hex'));chunks++;return route.fulfill({json:{index}})}
          case 'complete':done.add(scope);return route.fulfill({status:202,json:{assetId:id,state:'QUEUED'}})
          case 'commit':assert.ok(done.has(scope));commits++;return route.fulfill({json:{assetId:id,state:'READY',url:'/qa/avatar.gif'}})
          default:throw Error('unexpected profile operation')
        }
      }
      if(url.pathname==='/api/uploads/profile-image'){
        const body=route.request().postDataBuffer();assert.ok(body)
        const request=new Request('https://profile.fixture.test/upload',{method:'POST',headers:{'content-type':route.request().headers()['content-type']},body:new Uint8Array(body)})
        const fd=await request.formData();assert.ok(['avatar','background'].includes(String(fd.get('kind'))))
        const file=fd.get('file');assert.ok(file instanceof File);assert.equal(file.type,'image/gif')
        received.push(Buffer.from(await file.arrayBuffer()))
        return route.fulfill({json:{url:'/qa/avatar.gif',mimeType:'image/gif'}})
      }
      if(url.pathname.endsWith('avatar.gif'))return route.fulfill({contentType:'image/gif',body:gif})
      if(url.pathname==='/api/avatar-frames/equipped')return route.fulfill({json:{frames:{}}})
      return route.fulfill({json:{ok:true,profile,data:[]}})
    })
    const page=await ctx.newPage();await page.goto('https://profile.fixture.test/profile?edit=1')
    await page.evaluate(({compiled,props})=>{const out={exports:{}};Object.assign(globalThis,{process:{env:{NODE_ENV:'production'}}});new Function('module','exports',compiled)(out,out.exports);(out.exports as {mount(el:HTMLElement,props:unknown):void}).mount(document.getElementById('root')!,props)}, {compiled:outputFiles[0].text,props:profile})
    const input=page.locator('[data-profile-avatar-section] input[type=file]')
    await input.setInputFiles({name:'original.gif',mimeType:'image/gif',buffer:gif})
    const crop=page.getByRole('dialog',{name:'调整头像'})
    await crop.waitFor()
    assert.equal(await crop.getByRole('slider').count(),0)
    await crop.getByText('GIF 原样上传', {exact:false}).waitFor()
    await crop.getByRole('button',{name:'确认并上传'}).click()
    await crop.waitFor({state:'detached'})
    assert.equal(received.length,1);assert.deepEqual(received[0],gif)
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZFcAAAAASUVORK5CYII=','base64')
    await input.setInputFiles({name:'static.png',mimeType:'image/png',buffer:png})
    await crop.waitFor();assert.equal(await crop.getByRole('slider').count(),1)
    await crop.getByRole('button',{name:'取消'}).click()
    await crop.waitFor({state:'detached'});assert.equal(received.length,1)
    const backgroundInput=page.locator('.profile-background-editor input[type=file]')
    await backgroundInput.setInputFiles({name:'background.gif',mimeType:'image/gif',buffer:gif})
    const background=page.getByRole('dialog',{name:'设置个人主页背景'})
    await background.waitFor()
    assert.equal(await background.getByRole('slider').count(),1)
    await background.getByRole('button',{name:'上传并保存'}).click()
    await background.waitFor({state:'detached'})
    assert.equal(received.length,2);assert.deepEqual(received[1],gif)
    await input.setInputFiles({name:'large-original.gif',mimeType:'image/gif',buffer:raw})
    await crop.waitFor();await crop.getByRole('button',{name:'确认并上传'}).click();await crop.waitFor({state:'detached'})
    await backgroundInput.setInputFiles({name:'large-background.gif',mimeType:'image/gif',buffer:raw})
    await background.waitFor();await background.getByRole('button',{name:'上传并保存'}).click();await background.waitFor({state:'detached'})
    assert.equal(chunks,6);assert.equal(commits,2);assert.equal(received.length,2)
    await ctx.close()
  }finally{await browser.close()}
})
