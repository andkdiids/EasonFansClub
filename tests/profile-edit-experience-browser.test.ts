import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { chromium } from 'playwright'
import type { InitialProfile } from '@/app/profile/ProfileSettingsForm'

const baseCss = process.env.PROFILE_EDIT_BROWSER_CSS
const evidenceDir = process.env.PROFILE_EDIT_EVIDENCE || join(tmpdir(), 'ecfc-profile-edit-browser')
const original: InitialProfile = {
  uid:727,nickname:'在路上的 EF',nicknameChange:{lastChangedAt:null,nextAllowedAt:null,canChange:true,cooldownDays:30,opportunityAvailable:true,cooldownActive:false},
  nicknameViolation:false,avatarUrl:'/qa/avatar.svg',defaultAvatarOptions:[],backgroundUrl:'',bio:'听歌，也收藏偶尔闪光的日常。',gender:null,customGender:'',
  bioViolation:false,location:null,email:'',phone:'',emailVerifiedAt:null,phoneVerifiedAt:null,wallVisibility:'PUBLIC',birthMonth:null,birthDay:null,
  birthdaySetAt:null,birthdateSelfEditCount:0,canEditBirthdate:true,birthdayPublic:false,showBadgeActivity:true,showBadgeProgressNotifications:true,
}

test('真实 Chromium：资料预览、裁剪及现有头像框、保存失败重试和未保存保护', {skip:!baseCss,timeout:180_000}, async () => {
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(opts:Record<string,unknown>):Promise<{outputFiles:{text:string}[]}>}
  const {outputFiles}=await esbuild.build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
    import {createRoot} from 'react-dom/client'
    import {AppRouterContext} from 'next/dist/shared/lib/app-router-context.shared-runtime'
    import {ProfileEditorDrawer} from './app/profile/ProfileEditorDrawer'
    export function mount(target, profile) {
      const noop=()=>{}
      const router={back:noop,forward:noop,refresh:noop,push:noop,replace:noop,prefetch:noop}
      createRoot(target).render(<AppRouterContext.Provider value={router}><ProfileEditorDrawer initialOpen hideTrigger initialProfile={profile}/><a href="/another" id="mock-internal-link">站内跳转</a></AppRouterContext.Provider>)
    }
  `},bundle:true,write:false,platform:'browser',format:'cjs',jsx:'automatic',alias:{'@':process.cwd()},define:{'process.env.NODE_ENV':'"production"'}})
  const css = await readFile(baseCss!,'utf8') + '\n' + await readFile('app/profile/profile-edit-studio.css','utf8')
  await mkdir(evidenceDir,{recursive:true})
  const b=await chromium.launch({channel:'chrome'}).catch(() => chromium.launch())
  try {
    for (const width of [360,390,768,1024,1280,1440,1920]) for (const dark of [false,true]) {
      const ctx=await b.newContext({viewport:{width,height:width<500?840:900},hasTouch:width<500,colorScheme:dark?'dark':'light',reducedMotion:dark?'reduce':'no-preference'})
      try {
        let profile = {...original}
        let patchCalls = 0
        let uploadCalls = 0
        const validPayloads: unknown[] = []
        await ctx.route('**/*',async route=>{
          const url=new URL(route.request().url())
          if(url.hostname!=='profile.fixture.test') return route.abort()
          if(url.pathname==='/profile'||url.pathname==='/another')return route.fulfill({contentType:'text/html',body:`<!doctype html><html data-theme="${dark?'midnight':'light'}"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div></html>`})
          if(url.pathname.endsWith('avatar.svg')||url.pathname.endsWith('avatar-updated.svg'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#4c8ca9"/><circle cx="32" cy="28" r="16" fill="#f4d1a1"/></svg>'})
          if(url.pathname.endsWith('frame.svg'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="29" stroke="#f3c56c" stroke-width="4" fill="none"/></svg>'})
          if(url.pathname==='/api/avatar-frames/equipped')return route.fulfill({json:{frames:{727:{frameId:'existing-frame',name:'原佩戴框',imageUrl:'/qa/frame.svg',avatarScale:.86,frameScale:1,avatarOffsetX:0,avatarOffsetY:0}}}})
          if(url.pathname==='/api/uploads/profile-image'){
            uploadCalls++
            const req=route.request()
            assert.match(req.headers()['content-type']||'',/multipart\/form-data/)
            assert.match(req.postData()||'',/name="kind"\r\n\r\navatar/)
            if(uploadCalls===1)return route.fulfill({json:{message:'模拟上传失败，请重试'},status:503})
            profile={...profile,avatarUrl:'/qa/avatar-updated.svg'}
            return route.fulfill({json:{url:profile.avatarUrl}})
          }
          if(url.pathname==='/api/users/me'&&route.request().method()==='PATCH'){
            patchCalls++
            const payload=route.request().postDataJSON()
            validPayloads.push(payload)
            if(patchCalls===1)return route.fulfill({json:{message:'这个昵称已有人使用',errors:{nickname:'这个昵称已有人使用'}},status:409})
            if(patchCalls===2)return route.abort('internetdisconnected')
            await new Promise((resolve)=>setTimeout(resolve,140))
            profile={...profile,...payload}
            return route.fulfill({json:{profile,nicknameChange:profile.nicknameChange}})
          }
          return route.fulfill({json:{ok:true,profile,data:[]}})
        })
        const page=await ctx.newPage()
        const errors: string[]=[]
        page.on('pageerror',error=>errors.push(error.message))
        const start=async()=>{
          await page.goto('https://profile.fixture.test/profile?edit=1')
          await page.addStyleTag({content:css})
          await page.evaluate(({compiled,props})=>{
            const out={exports:{}}
            Object.assign(globalThis,{process:{env:{NODE_ENV:'production'}}})
            new Function('module','exports',compiled)(out,out.exports)
            ;(out.exports as {mount(el:HTMLElement,props:unknown):void}).mount(document.getElementById('root')!,props)
          },{compiled:outputFiles[0].text,props:profile})
        }
        await start()
        const editor=page.getByRole('dialog',{name:'编辑资料',exact:true})
        const save=editor.getByRole('button',{name:'保存资料',exact:true})
        await save.waitFor()
        assert.equal(await save.isDisabled(),true)
        assert.equal(await editor.locator('.profile-edit-success').count(),0)
        assert.equal(await editor.getByText('UID 727',{exact:true}).count(),1)
        assert.equal(await editor.locator('[data-profile-preview-name]').textContent(),original.nickname)
        const frame=editor.locator('.profile-edit-preview [data-avatar-frame="on"]')
        await frame.waitFor()
        assert.equal(await frame.getAttribute('data-avatar-frame-id'),'existing-frame')
        const viewport=await editor.evaluate(el=>{
          const scroll=el.querySelector('.profile-editor-scroll')!, actions=el.querySelector('.profile-edit-actions')!
          const b=actions.getBoundingClientRect()
          const right = scroll.getBoundingClientRect().right
          const wide = [...scroll.querySelectorAll<HTMLElement>('*')].filter(node => node.getBoundingClientRect().right > right + 1 && getComputedStyle(node).position !== 'absolute').slice(0,12).map(node => [node.tagName, String(node.className).slice(0,100), Math.round(node.getBoundingClientRect().right-right)])
          return { scrollWidth:scroll.scrollWidth,clientWidth:scroll.clientWidth,wide,fit:scroll.scrollWidth<=scroll.clientWidth+1,dockVisible:b.bottom<=innerHeight+1 && b.top>=0,theme:getComputedStyle(el).getPropertyValue('--editor-paper').trim(),motion:getComputedStyle(el).animationName }
        })
        assert.ok(viewport.fit&&viewport.dockVisible,JSON.stringify({width,dark,viewport}))
        assert.equal(viewport.theme,dark?'#142237':'#fff')
        if(dark)assert.equal(viewport.motion,'none')
        if([390,1440].includes(width))await page.screenshot({path:join(evidenceDir,`profile-edit-${width}-${dark?'dark':'light'}.png`),animations:'disabled'})
        if(width===390&&!dark) {
          const name=editor.getByRole('textbox',{name:'昵称',exact:true})
          const bio=editor.getByRole('textbox',{name:'个人简介',exact:true})
          await name.fill('A'.repeat(16))
          await name.press('End')
          await name.press('X')
          assert.equal((await name.inputValue()).length,16)
          await bio.fill('听'.repeat(300))
          await bio.press('End')
          await bio.press('X')
          assert.equal((await bio.inputValue()).length,300)
          await name.fill('同听一首歌')
          await bio.fill('带换行的简介\n符号 & 😀 都是普通文字。')
          assert.equal(await editor.locator('[data-profile-preview-name]').textContent(),'同听一首歌')
          assert.match((await editor.locator('[data-profile-preview-bio]').textContent())||'',/& 😀/)
          assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),false)
          page.once('dialog',d=>d.dismiss())
          await page.locator('#mock-internal-link').evaluate((node)=> (node as HTMLAnchorElement).click())
          await editor.waitFor()
          page.once('dialog',d=>d.dismiss())
          await editor.getByRole('button',{name:'关闭',exact:true}).click()
          assert.equal(await name.inputValue(),'同听一首歌')
          assert.equal(await save.isDisabled(),false)
          await save.click()
          await editor.getByRole('alert').filter({hasText:'这个昵称已有人使用'}).waitFor()
          assert.equal(await bio.inputValue(),'带换行的简介\n符号 & 😀 都是普通文字。')
          await name.fill('同听另一首歌')
          await save.click()
          await editor.getByRole('alert').filter({hasText:'网络连接中断'}).waitFor()
          await save.evaluate((node)=>{const btn=node as HTMLButtonElement;btn.click();btn.click();btn.click()})
          await editor.locator('.profile-edit-success').waitFor()
          assert.equal(patchCalls,3)
          assert.deepEqual(validPayloads[2],{nickname:'同听另一首歌',bio:'带换行的简介\n符号 & 😀 都是普通文字。'})
          assert.equal(await save.isDisabled(),true)
          assert.equal(await page.evaluate(()=>window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),true)
          await bio.fill('保留这份简介草稿。')
          const file=await page.evaluate(()=>{
            const c=document.createElement('canvas');c.width=90;c.height=64
            const g=c.getContext('2d')!;g.fillStyle='#247b98';g.fillRect(0,0,90,64);g.fillStyle='#f0cf80';g.fillRect(11,12,38,38)
            return c.toDataURL('image/png').split(',')[1]
          })
          const input=editor.locator('[data-profile-avatar-section] input[type=file]')
          const fixture={name:'fixture.png',mimeType:'image/png',buffer:Buffer.from(file,'base64')}
          await input.setInputFiles(fixture)
          const crop=editor.getByRole('dialog',{name:'调整头像'})
          await crop.waitFor()
          await crop.getByRole('slider').fill('1.7')
          const box=await crop.locator('.profile-edit-crop-stage').boundingBox()
          assert.ok(box)
          await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+15,box.y+box.height/2+9);await page.mouse.up()
          await crop.locator('.profile-edit-crop-avatar img[src^="data:image/png"]').waitFor()
          await crop.locator('[data-avatar-frame-id="existing-frame"]').waitFor()
          assert.equal(uploadCalls,0)
          await page.screenshot({path:join(evidenceDir,'crop-390-light.png'),animations:'disabled'})
          await crop.getByRole('button',{name:'取消',exact:true}).click()
          await crop.waitFor({state:'hidden'})
          assert.equal(uploadCalls,0)
          await input.setInputFiles(fixture)
          await crop.getByRole('button',{name:'确认并上传'}).click()
          await crop.getByRole('alert').filter({hasText:'模拟上传失败'}).waitFor()
          await crop.getByRole('button',{name:'确认并上传'}).click()
          await crop.waitFor({state:'hidden'})
          assert.equal(uploadCalls,2)
          assert.equal(patchCalls,3)
          assert.equal(await bio.inputValue(),'保留这份简介草稿。')
          await editor.locator('.profile-edit-preview-avatar img[src*="avatar-updated.svg"]').waitFor()
          await start()
          assert.equal(await editor.getByRole('textbox',{name:'昵称',exact:true}).inputValue(),'同听另一首歌')
          assert.match(await editor.getByRole('textbox',{name:'个人简介',exact:true}).inputValue(),/带换行/)
          assert.equal(await save.isDisabled(),true)
        }
        assert.deepEqual(errors,[])
      } finally {await ctx.close()}
    }
  } finally {await b.close()}
})
