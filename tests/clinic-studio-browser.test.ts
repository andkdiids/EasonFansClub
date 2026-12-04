import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { chromium } from 'playwright'
import { clinicReadingBody, clinicReadingTitle } from '@/components/clinic/clinicReadingTitle'
import { clinicCategoryOptions } from '@/lib/clinic-config'

const cssPath = process.env.CLINIC_BROWSER_CSS
const evidence = process.env.CLINIC_EVIDENCE || join(tmpdir(), 'ecfc-clinic-v2')
const date = '2026-12-04T10:00:00.000Z'
const first = {
  id:'fixture-case', content:'在生活里慢慢找回节奏\n最近在尝试给自己多留一点空间。', category:'TREE_HOLE', categoryLabel:'树洞',
  categoryDescription:'树洞', needType:'JUST_LISTEN', needLabel:'听我讲', author:{ type:'public', displayName:'合成院友', uid:727, avatarUrl:null, equippedBadges:[], equippedBadge:null, profileUrl:'/user/727', canOpenProfile:true },
  aspirinCount:3,consultationCount:2,mouthpieceCount:0,viewerHasAspirin:false,canEdit:true,canDelete:true,canModerateDelete:false,createdAt:date,updatedAt:date,bestMouthpiece:null,
}
const second = { ...first, id:'anon-case', content:'听歌以后心情好一点\n这是专用于浏览器的合成病历。', canEdit:false, canDelete:false, author:{type:'anonymous',displayName:'匿名患者 #007',avatarKind:'clinic-anonymous',canOpenProfile:false} }
const note = { id:'memo-1',recordId:first.id,content:'一封用来测试的会诊回复。',author:second.author,createdAt:date,parentId:null,aspirinCount:0,mouthpieceCount:0,viewerHasAspirin:false,viewerHasMouthpiece:false,canEdit:false,canDelete:false,canModerateDelete:false,isDeleted:false,replyToName:null,replies:[] }
const nested = { ...note, id:'memo-2', parentId:note.id, content:'测试长文 ' + 'WideWord'.repeat(65) }
const nestedTwo = { ...nested, id:'memo-3', parentId:nested.id, replyToName:'匿名医师 #007', content:'深层回复内容' }
const nestedThree = { ...nested, id:'memo-4', parentId:nestedTwo.id, replyToName:'匿名医师 #007', content:'第三条回复内容' }
const deleted = { ...note, id:'deleted', isDeleted:true, author:null, content:'不应渲染的已删除会诊正文', replies:[{ ...nested, id:'kept', parentId:'deleted', replyToName:'已删除会诊', content:'仍然可见的合法回复' }] }
const detail = { ...first, bestMouthpiece:{content:note.content,mouthpieceCount:0}, consultations:[{ ...note, replies:[nested,nestedTwo,nestedThree] },deleted] }
const listing = { items:[first,second], total:32, page:1, pageSize:20, totalPages:2 }
const personal = {
  records:[{...first,status:'ACTIVE'},{...second,status:'HIDDEN',content:'这份病历暂时无法公开。'}],
  consultations:[{ id:nested.id, recordId:first.id, content:nested.content, category:first.category, categoryLabel:first.categoryLabel, recordPreview:first.content, createdAt:date, isDeleted:false, identityMode:'ANONYMOUS', status:'ACTIVE', parentId:note.id, recordIsPublic:true }],
}

test('Clinic 标题只取现有已过滤正文，保留 Unicode 且不修改原文', () => {
  assert.equal(clinicReadingTitle(' \r\n 好好休息   一下 \n下一段'), '好好休息 一下')
  assert.equal(clinicReadingTitle(' \n ', '普通门诊'), '普通门诊')
  assert.equal(clinicReadingTitle('🎵'.repeat(35)), '🎵'.repeat(32) + '…')
  assert.equal(clinicReadingBody('标题\n第一段\n第二段'), '第一段\n第二段')
  assert.equal(clinicReadingBody('This   spacing matters\n正文'), 'This   spacing matters\n正文')
  assert.equal(clinicReadingBody('🎵'.repeat(35)), '🎵'.repeat(35))
})

test('真实 Chromium：门诊四页面、八宽度双主题和保留的交互', {skip:!cssPath,timeout:150_000}, async () => {
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {build(options:Record<string,unknown>): Promise<{outputFiles:{text:string}[]}>}
  const { outputFiles } = await esbuild.build({entryPoints:['tests/fixtures/clinic-studio-entry.tsx'],platform:'browser',bundle:true,write:false,format:'cjs',jsx:'automatic',alias:{'@':process.cwd()},define:{'process.env.NODE_ENV':'"production"'}})
  const css = await readFile(cssPath!,'utf8') + '\n' + await readFile('app/clinic/clinic-studio.css','utf8')
  await mkdir(evidence,{recursive:true})
  const browser = await chromium.launch({channel:'chrome'}).catch(() => chromium.launch())
  try {
    for (const width of [360,390,414,768,1024,1280,1440,1920]) for (const dark of [false,true]) {
      const context = await browser.newContext({viewport:{width,height:900},colorScheme:dark?'dark':'light',hasTouch:width<500,reducedMotion:dark?'reduce':'no-preference'})
      try {
        const page = await context.newPage()
        let consultationPayload: unknown
        let submitPayload: unknown
        let reportPosts = 0
        let listQuery = ''
        let failAspirin = false
        let aspirinPosts = 0
        let mutationPosts = 0
        let failSubmit = false
        await context.route('**/*', async (route) => {
          const url = new URL(route.request().url())
          if (url.hostname !== 'clinic.fixture.test') return route.abort()
          const req = route.request()
          if (!url.pathname.startsWith('/api/')) return route.fulfill({contentType:'text/html',body:`<!doctype html><html lang="zh-CN" data-theme="${dark?'midnight':'light'}"><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div></html>`})
          if (url.pathname === '/api/clinic/records') {
            listQuery = url.search
            return route.fulfill({json:{ok:true,data:{...listing,page:Number(url.searchParams.get('page'))||1}}})
          }
          if (url.pathname.endsWith('/aspirin')) {
            if (url.pathname.includes('/consultations/')) {
              aspirinPosts++
              await new Promise(resolve => setTimeout(resolve,100))
              if (failAspirin) return route.fulfill({status:503,json:{ok:false,message:'模拟给药失败'}})
            }
            return route.fulfill({json:{ok:true,data:{count:req.method()==='DELETE'?0:4}}})
          }
          if (url.pathname.endsWith('/mouthpiece')) return route.fulfill({json:{ok:true,data:{count:req.method()==='DELETE'?0:2,recordCount:2}}})
          if (url.pathname === '/api/clinic/fixture-case') return route.fulfill({json:{ok:true,data:{record:detail}}})
          if (url.pathname.includes('/report') && req.method() === 'POST') {
            reportPosts++
            return route.fulfill({json:{ok:true}})
          }
          if (url.pathname.endsWith('/consultations') && req.method() === 'POST') {
            consultationPayload=req.postDataJSON()
            mutationPosts++
            assert.equal(req.headers()['x-ecfc-clinic-presentation'],'compact-web')
            if (failSubmit) return route.fulfill({status:503,json:{ok:false,message:'模拟发帖失败'}})
            return route.fulfill({json:{ok:true,data:{record:{...detail,consultationCount:3}}}})
          }
          if (url.pathname === '/api/clinic' && req.method() === 'POST') {
            submitPayload=req.postDataJSON()
            return route.fulfill({json:{ok:true,data:{id:'fixture-created'}}})
          }
          return route.fulfill({json:{ok:true}})
        })
        async function mount(screen: 'home'|'detail'|'new'|'personal', path: string) {
          await page.goto('https://clinic.fixture.test' + path)
          await page.addStyleTag({content:css})
          await page.evaluate(({compiled,which,props}) => {
            const bundle = {exports:{}}
            Object.assign(globalThis,{process:{env:{NODE_ENV:'production'}}})
            new Function('module','exports',compiled)(bundle,bundle.exports)
            ;(bundle.exports as {mount(target:HTMLElement,screen:string,props:unknown):void}).mount(document.getElementById('root')!,which,props)
          }, {compiled:outputFiles[0].text,which:screen,props:{home:{initialData:listing,initialSort:'latest',isAuthenticated:true},detail:{record:detail,isAuthenticated:true,initialFocusId:width===390&&!dark?undefined:nested.id},personal:{data:personal}}})
        }
        async function noOverflow() {
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth+1),true,`宽度 ${width}, 深色 ${dark}`)
        }
        async function screenshot(name:string) {
          if ([390,1440].includes(width)) await page.screenshot({path:join(evidence,`${name}-${width}-${dark?'dark':'light'}.png`),fullPage:true,animations:'disabled'})
        }
        await mount('home','/clinic')
        await page.getByRole('heading',{name:'阿士匹灵门诊部'}).waitFor()
        assert.equal(await page.locator('.clinic-studio-pulse strong').textContent(),'32')
        assert.equal(await page.locator('[data-post-id="fixture-case"] .clinic-visible-uid').textContent(),'UID 727')
        assert.equal(await page.locator('[data-post-id="anon-case"] .clinic-visible-uid').count(),0)
        if(dark) assert.equal(await page.locator('.clinic-pulse-path').evaluate((el)=>getComputedStyle(el).animationName),'none')
        await noOverflow()
        await screenshot('home')
        if (width===390&&!dark) {
          await page.getByRole('button',{name:clinicCategoryOptions[0].label,exact:true}).click()
          await page.waitForFunction(() => new URLSearchParams(location.search).has('category'))
          await page.getByRole('tab',{name:'最多人会诊'}).click()
          await page.waitForFunction(() => new URLSearchParams(location.search).get('sort') === 'consultations')
          const more = page.getByRole('button',{name:'给颗阿士匹灵'}).first()
          await more.click()
          await page.getByRole('button',{name:'取消阿士匹灵'}).first().waitFor()
          assert.match(listQuery,/category=/)
        }
        await mount('detail','/clinic/fixture-case?focus=memo-2')
        await page.getByRole('heading',{name:'在生活里慢慢找回节奏',exact:true}).waitFor()
        const replyLocator = page.locator('#clinic-consultation-memo-2')
        await replyLocator.waitFor()
        await noOverflow()
        await screenshot('detail')
        if (width < 768) {
          const dock = await page.locator('.friend-dock').boundingBox()
          const list = await page.locator('#consultations').boundingBox()
          assert.ok(dock && list && list.x + list.width <= dock.x + 1, 'mobile dock must not cover the consultation column')
        }
        if(width===390&&!dark) {
          const toggle = page.getByRole('button',{name:'查看全部 3 条回复'})
          const lastReply = page.locator('#clinic-consultation-memo-4')
          assert.equal(await lastReply.count(),0)
          await toggle.click()
          await lastReply.waitFor()
          assert.equal(await page.locator('#clinic-consultation-memo-3').evaluate(el=>el.getBoundingClientRect().left),await lastReply.evaluate(el=>el.getBoundingClientRect().left))
          const row = page.locator('#clinic-consultation-memo-1')
          failAspirin = true
          await row.getByRole('button',{name:'给会诊一颗阿士匹灵'}).click()
          await page.getByText('模拟给药失败').waitFor()
          assert.equal(await row.getByRole('button',{name:'给会诊一颗阿士匹灵'}).getAttribute('aria-pressed'),'false')
          assert.equal(await lastReply.count(),1)
          failAspirin = false
          await row.getByRole('button',{name:'给会诊一颗阿士匹灵'}).evaluate(b=>{(b as HTMLButtonElement).click();(b as HTMLButtonElement).click()})
          const successfulPill = row.getByRole('button',{name:'取消会诊阿士匹灵'})
          await successfulPill.waitFor()
          assert.equal(await successfulPill.locator('svg').evaluate(icon=>getComputedStyle(icon).animationName), 'clinic-pill-success')
          assert.equal(aspirinPosts,2)
          await row.getByRole('button',{name:'取消会诊阿士匹灵'}).click()
          await row.getByRole('button',{name:'给会诊一颗阿士匹灵'}).waitFor()
          await row.getByRole('button',{name:'你是我的嘴替'}).click()
          await row.getByRole('button',{name:'取消嘴替认同'}).click()
          await row.getByRole('button',{name:'你是我的嘴替'}).waitFor()
          await page.getByRole('button',{name:'收起回复'}).click()
          assert.equal(await lastReply.count(),0)
          assert.equal(await page.locator('#clinic-consultation-deleted button').count(),0)
          await page.getByText('仍然可见的合法回复').waitFor()
          await page.getByRole('button',{name:'病历更多操作'}).click()
          await page.getByRole('menuitem',{name:'烧掉这份病历'}).click()
          await page.getByRole('button',{name:'确认删除'}).waitFor()
          await page.getByRole('button',{name:'取消',exact:true}).click()
          await row.getByRole('button',{name:'会诊更多操作'}).click()
          assert.equal(await page.getByRole('menuitem',{name:'删除我的会诊'}).count(),0)
          await page.keyboard.press('Escape')
          await replyLocator.getByRole('button',{name:'回复',exact:true}).click()
          await page.getByRole('button',{name:'匿名会诊'}).click()
          await page.getByRole('textbox',{name:'会诊内容'}).fill('一条新的浏览器合成回覆，不会写生产。')
          const submit = page.locator('#clinic-consultation-composer').getByRole('button',{name:'参与会诊',exact:true})
          failSubmit = true
          await submit.click()
          await page.getByText('模拟发帖失败').waitFor()
          assert.match(await page.getByRole('textbox',{name:'会诊内容'}).inputValue(),/新的浏览器/)
          failSubmit = false
          await submit.evaluate(b=>{(b as HTMLButtonElement).click();(b as HTMLButtonElement).click()})
          await page.getByText('回复已发送。').waitFor()
          assert.equal(mutationPosts,2)
          assert.deepEqual(consultationPayload,{content:'一条新的浏览器合成回覆，不会写生产。',identityMode:'ANONYMOUS',parentId:nested.id})
          assert.equal(reportPosts,0)
        }
        await mount('new','/clinic/new')
        await page.getByRole('heading',{name:'我要挂号',exact:true}).waitFor()
        await page.getByRole('textbox',{name:'病情描述'}).fill(first.content)
        await page.getByText('预览病历',{exact:true}).click()
        await page.getByRole('heading',{name:'在生活里慢慢找回节奏'}).waitFor()
        await noOverflow()
        await screenshot('new')
        if(width===390&&!dark) {
          await page.getByRole('button',{name:'公开挂号',exact:true}).click()
          await page.waitForURL('**/clinic/fixture-created')
          assert.deepEqual(submitPayload,{category:'TREE_HOLE',needType:'JUST_LISTEN',identityMode:'PUBLIC',content:first.content})
        }
        await mount('personal','/clinic/me')
        await page.getByRole('heading',{name:'我的病历',exact:true}).waitFor()
        await noOverflow()
        await screenshot('personal')
        if(width===390&&!dark) {
          await page.getByLabel('状态',{exact:true}).selectOption('HIDDEN')
          await page.getByText('这份病历暂时无法公开。').waitFor()
          assert.equal(await page.getByText(first.content).count(),0)
          await page.getByLabel('状态',{exact:true}).selectOption('')
          await page.getByRole('button',{name:'我的回复',exact:true}).click()
          assert.match(await page.getByRole('link',{name:'查看 →'}).getAttribute('href')||'',/\?focus=memo-2#clinic-consultation-memo-2$/)
          await page.getByRole('searchbox').fill('does-not-exist')
          await page.getByText('没有符合筛选条件的记录。').waitFor()
        }
      } finally { await context.close() }
    }
  } finally { await browser.close() }
})
