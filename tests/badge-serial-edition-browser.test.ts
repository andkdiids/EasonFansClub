import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

const expected = { timed:'No. 00727', limited:'027 / 727', locked:'尚未收藏 · 限量 727 枚', plain:'' }
const entry = [
  "import React from 'react'",
  "import { createRoot } from 'react-dom/client'",
  "import { BadgeMuseumPreview } from './components/BadgeMuseumPreview'",
  "const text = " + JSON.stringify(expected) + "[new URL(location.href).searchParams.get('mode')]",
  "createRoot(document.getElementById('root')).render(<main style={{display:'grid',justifyItems:'center',padding:16}}><BadgeMuseumPreview name='收藏测试' imageUrl='/qa-medal.svg' serialEdition={text ? {text} : undefined}/></main>)",
].join('\n')
const dir = process.env.BADGE_SERIAL_ARTIFACT_DIR || 'artifacts/badge-serial-v1'
test('flashcard footer stays within the original art, follows tilt, and is absent for ordinary cards', {
  skip:process.env.BADGE_SERIAL_BROWSER_QA!=='1', timeout:90_000,
}, async () => {
  const bundle=await buildFixtureBundle(entry)
  const engraving=await readFile('public/badge-foil/card-engraving.svg')
  const save=process.env.BADGE_SERIAL_ARTIFACTS==='1'
  if(save) await mkdir(dir,{recursive:true})
  for(const [engine,width,theme] of [[chromium,1280,'light'],[webkit,320,'dark']] as const){
    const browser=await engine.launch()
    try{
      const ctx=await browser.newContext({viewport:{width,height:740},colorScheme:theme,reducedMotion:'no-preference',
        ...(save && engine===chromium ? {recordVideo:{dir:dir+'/motion',size:{width:800,height:462}}}:{})})
      await serveShell(ctx,bundle.css)
      await ctx.route('http://post-qa.test/qa-medal.svg',r=>r.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="43" fill="#ddd0a1"/><path d="M25 50h50M50 25v50" stroke="#775389" stroke-width="12"/></svg>'}))
      await ctx.route('http://post-qa.test/badge-foil/card-engraving.svg',r=>r.fulfill({contentType:'image/svg+xml',body:engraving}))
      const page=await ctx.newPage()
      for(const [mode,text] of Object.entries(expected)){
        await page.goto('http://post-qa.test/')
        await page.evaluate(({mode,theme})=>{history.replaceState(null,'','/?mode='+mode);document.documentElement.dataset.theme=theme},{mode,theme})
        await page.addScriptTag({content:bundle.js})
        const stage=page.locator('.stage')
        await stage.waitFor()
        const footer=stage.locator('.serialEdition'), rect=await stage.boundingBox()
        assert.ok(rect)
        assert.ok(Math.abs(rect.height/rect.width-(text?1.54:1.4))<.025)
        if(!text){assert.equal(await footer.count(),0);continue}
        assert.equal(await footer.locator('.serialEditionNumber').textContent(),text)
        const title=await stage.locator('.cardCaption').boundingBox(), box=await footer.boundingBox()
        assert.ok(title && box && box.y>=title.y+title.height-1 && box.y+box.height<rect.y+rect.height)
        assert.ok(Math.abs(box.x+box.width/2-rect.x-rect.width/2)<1.5)
        const ink=await footer.locator('.serialEditionNumber').boundingBox()
        assert.ok(ink && ink.y+ink.height<rect.y+rect.height*.905, 'number must retain clear space above the engraved bottom line, ratio=' + (ink ? (ink.y+ink.height-rect.y)/rect.height : 'n/a'))
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        if(save)await stage.screenshot({path:dir+'/'+mode+'-'+theme+'-'+width+'.png'})
        if(mode==='limited'){
          await page.mouse.move(rect.x+rect.width*.78,rect.y+rect.height*.4)
          await page.waitForFunction(()=>{const scene=document.querySelector('.serialEdition')?.closest('.scene');return scene instanceof HTMLElement && parseFloat(scene.style.getPropertyValue('--fallback-opacity'))>.03},undefined,{timeout:3000})
          assert.ok(await stage.locator('.scene').evaluate(e=>getComputedStyle(e).transform!=='none'))
        }
      }
      await ctx.close()
    }finally{await browser.close()}
  }
})

test('admin edition preview, issue search and confirmed historical manual assignment', {skip:process.env.BADGE_SERIAL_BROWSER_QA!=='1',timeout:90_000}, async()=>{
  const admin=await buildFixtureBundle([
    "import React from 'react'",
    "import { createRoot } from 'react-dom/client'",
    "import { BadgeSerialConfig } from './app/admin/badges/BadgeSerialConfig'",
    "createRoot(document.getElementById('root')).render(<main style={{maxWidth:900,margin:'20px auto'}}><BadgeSerialConfig badgeId='fixture'/></main>)",
  ].join('\n'))
  const { productionCss } = await import('./fixtures/post-detail-harness')
  const browser=await chromium.launch()
  try{
    const ctx=await browser.newContext({viewport:{width:1100,height:830}})
    await serveShell(ctx,(await productionCss())+admin.css)
    const posted:unknown[]=[]
    const patched:unknown[]=[]
    let enabled=true
    const sourceVersion='a'.repeat(64),targetVersion='b'.repeat(64)
    const revision='2026-12-15T12:00:00Z'
    await ctx.route('http://post-qa.test/api/admin/badges/fixture/serial-edition*',route=>{
      const req=route.request(),url=new URL(req.url())
      if(req.method()==='POST'){posted.push(req.postDataJSON());return route.fulfill({json:{ok:true,alreadyAssigned:false,serial:27}})}
      if(req.method()==='PATCH'){const body=req.postDataJSON();patched.push(body);enabled=body.enabled;return route.fulfill({json:{ok:true,revision}})}
      if(url.searchParams.get('view')==='slot')return route.fulfill({json:{serial:28,state:'ISSUED',uid:28,nickname:'目标用户',held:true,revision:targetVersion,firstObtainedAt:'2026-01-02T00:00:00Z'}})
      if(url.searchParams.has('q'))return route.fulfill({json:{records:[{serial:27,nickname:'收藏测试用户',uid:727,assignedMethod:'MANUAL',held:true,revision:sourceVersion,firstObtainedAt:'2026-01-01T00:00:00Z',assignedAt:revision}],nextAfter:null}})
      return route.fulfill({json:{edition:{enabled,kind:'LIMITED',total:727,digits:3,method:'SEQUENTIAL',updatedAt:revision},counts:{owners:2,unnumbered:1,issued:1,reserved:[27],activeOwners:1,activeIssued:1,activeUnnumbered:0,inactiveIssued:0},remaining:725}})
    })
    const page=await ctx.newPage()
    page.on('dialog',dialog=>dialog.accept())
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content:admin.js})
    await page.getByRole('button',{name:/^收藏编号/}).click()
    const panel=page.getByRole('region',{name:'收藏编号'})
    await panel.getByText(/001 \/ 727/).waitFor()
    assert.ok(await panel.getByRole('checkbox').isChecked())
    if(process.env.BADGE_SERIAL_ARTIFACTS==='1'){
      await mkdir(dir,{recursive:true})
      await panel.screenshot({path:dir+'/admin-config.png'})
    }
    await panel.getByLabel('搜索发行记录').fill('00027')
    await panel.getByLabel('搜索发行记录').press('Enter')
    await panel.getByText(/收藏测试用户/).waitFor()
    if(process.env.BADGE_SERIAL_ARTIFACTS==='1')await panel.screenshot({path:dir+'/admin-records.png'})
    await panel.getByLabel(/用户 UID/).fill('00727')
    await panel.getByLabel(/指定收藏编号/).fill('027')
    await panel.getByRole('button',{name:/指定编号补发/}).click()
    await panel.getByRole('status').filter({hasText:/指定编号/}).waitFor()
    assert.deepEqual(posted,[{action:'ASSIGN_HISTORICAL',confirmed:true,revision,uid:727,serial:27}])
    await panel.getByRole('button',{name:'查看记录'}).click()
    await panel.getByRole('button',{name:'对调编号',exact:true}).click()
    await panel.getByLabel('目标编号').fill('28')
    await panel.getByRole('button',{name:'核对目标编号'}).click()
    await panel.getByText(/目标用户/).waitFor()
    await panel.getByLabel('操作理由').fill('确认对调测试')
    await panel.getByRole('button',{name:'确认对调编号'}).click()
    await panel.getByRole('status').filter({hasText:/对调编号成功/}).waitFor()
    assert.deepEqual(posted[1],{action:'SWAP_NUMBERS',confirmed:true,source:27,sourceVersion,target:28,targetVersion,reason:'确认对调测试'})
    await panel.getByRole('checkbox').uncheck()
    await panel.getByRole('status').filter({hasText:/编号已关闭/}).waitFor()
    assert.equal(await panel.getByRole('checkbox').isChecked(),false)
    assert.deepEqual(patched,[{action:'SET_ENABLED',enabled:false,revision}])
  }finally{await browser.close()}
})
