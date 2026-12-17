import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
import {createRoot} from 'react-dom/client'
import {PostCreateForm} from './components/PostCreateForm'
createRoot(document.getElementById('root')).render(<PostCreateForm userId="media-v3" author={{nickname:'Fixture'}} boards={[{id:'board',name:'Test',slug:'forum'}]} initialScheduleNow="2026-12-17T12:00:00.000Z" canScheduleNextDay={false} mobileWorkflow />)
`

test('mobile post media shows the local artwork immediately and edits in place', { skip: process.env.COMPOSER_MEDIA_V3_QA !== '1', timeout: 90_000 }, async () => {
  const baseline = process.env.COMPOSER_MEDIA_V3_BASELINE === '1'
  const paths = ['components/PostCreateForm.tsx','components/posts/PostMobileWorkflow.tsx','components/ContentImageUploader.tsx','components/ImageEditor.tsx']
  const override = new Map(baseline ? paths.map(path => [resolve(path), execFileSync('git', ['show', '6e91187c:' + path], { encoding: 'utf8' })]) : [])
  const bundle = await buildFixtureBundle(entry, override)
  const css = await productionCss()
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  const browser = await chromium.launch(existsSync(edge) ? {executablePath: edge} : {})
  try {
    const ctx = await browser.newContext({viewport: {width:390,height:780}, hasTouch:true})
    await serveShell(ctx, css + bundle.css)
    const photo = await sharp({create:{width:120,height:80,channels:3,background:'#c32365'}}).jpeg().toBuffer()
    let releaseUpload: () => void = () => {}
    const gate = new Promise<void>(resolve => {releaseUpload = resolve})
    await ctx.route('**/api/posts/draft', route => route.fulfill({json:{draft:null}}))
    await ctx.route('**/api/media/post-video/upload**', route=>route.fulfill({json:{enabled:false}}))
    await ctx.route('**/accepted-photo.png', route=>route.fulfill({body:photo,contentType:'image/jpeg'}))
    await ctx.route('**/api/uploads/content-image', async route=>{await gate;await route.fulfill({json:{url:'/accepted-photo.png'}}).catch(()=>{})})
    const page = await ctx.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content:bundle.js})
    await page.locator('form[data-composer-ready=true]').waitFor()
    await page.locator('#composer-photos input[type=file]').first().setInputFiles({name:'local.jpg',mimeType:'image/jpeg',buffer:photo})
    const thumb = page.locator('.workflow-media-strip img').first()
    if (baseline) {
      await page.getByRole('button',{name:'下一步',exact:true}).click()
      assert.equal(await thumb.count(),0,'baseline has no selected thumbnail while upload is blocked')
      releaseUpload()
      await page.getByRole('button',{name:'定位编辑',exact:true}).waitFor()
      await page.getByRole('button',{name:'定位编辑',exact:true}).click()
      await page.getByRole('button',{name:'编辑',exact:true}).press('Enter')
      await page.getByRole('dialog',{name:'图片编辑'}).waitFor()
      return
    }
    await thumb.waitFor()
    assert.equal(await thumb.evaluate(el => (el as HTMLImageElement).src.startsWith('blob:')),true)
    await page.waitForFunction(()=>document.querySelector<HTMLImageElement>('.workflow-media-strip img')?.naturalWidth === 120)
    await page.getByRole('button',{name:'下一步',exact:true}).click()
    await page.getByRole('button',{name:/编辑图片/}).click()
    const inline = page.getByRole('region',{name:'图片编辑'})
    await inline.locator('canvas').waitFor()
    assert.equal(await page.getByRole('dialog',{name:'图片编辑'}).count(),0)
    assert.equal(await page.getByRole('button',{name:'定位编辑',exact:true}).count(),0)
    await inline.getByRole('button',{name:'旋转',exact:true}).click()
    await inline.getByRole('button',{name:'撤销',exact:true}).click()
    releaseUpload()
    await inline.getByRole('button',{name:'完成',exact:true}).click()
    await inline.waitFor({state:'detached'})
    await page.getByRole('button',{name:'下一步',exact:true}).click()
    await page.locator('form[data-composer-workflow=compose]').waitFor()
    assert.equal(await thumb.evaluate(el => (el as HTMLImageElement).naturalWidth > 0),true)
  } finally { await browser.close() }
})

test('mobile crop hit target, pointer cancellation and pinch only affect the editor', { skip: process.env.COMPOSER_MEDIA_V3_QA !== '1' || process.env.COMPOSER_MEDIA_V3_BASELINE === '1', timeout:90_000 }, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  const browser = await chromium.launch(existsSync(edge) ? {executablePath:edge} : {})
  try {
    const ctx = await browser.newContext({viewport:{width:390,height:800},hasTouch:true,isMobile:true})
    await serveShell(ctx, css + bundle.css)
    const photo = await sharp({create:{width:360,height:240,channels:3,background:'#876eaa'}}).jpeg().toBuffer()
    await ctx.route('**/api/posts/draft', route=>route.fulfill({json:{draft:null}}))
    await ctx.route('**/api/media/post-video/upload**', route=>route.fulfill({json:{enabled:false}}))
    await ctx.route('**/accepted-photo.png', route=>route.fulfill({body:photo,contentType:'image/jpeg'}))
    await ctx.route('**/api/uploads/content-image', route=>route.fulfill({json:{url:'/accepted-photo.png'}}))
    const page = await ctx.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content:bundle.js})
    await page.locator('form[data-composer-ready=true]').waitFor()
    await page.locator('#composer-photos input[type=file]').first().setInputFiles({name:'local.jpg',mimeType:'image/jpeg',buffer:photo})
    await page.locator('.workflow-media-strip img').first().waitFor()
    await page.getByRole('button',{name:'下一步',exact:true}).click()
    await page.getByRole('button',{name:'✂ 裁剪',exact:true}).click()
    const editor=page.getByRole('region',{name:'图片编辑'})
    const canvas=editor.getByRole('img',{name:'图片编辑画布'}).or(editor.locator('canvas'))
    const clear=editor.getByRole('button',{name:'清除裁剪',exact:true})
    await canvas.waitFor()
    await clear.waitFor()
    await canvas.scrollIntoViewIfNeeded()
    const box=(await canvas.boundingBox())!
    const pos=(fx:number,fy:number)=>({x:Math.round(box.x+fx*box.width),y:Math.round(box.y+fy*box.height)})
    const cdp=await ctx.newCDPSession(page)
    const touch=(type:'touchStart'|'touchMove'|'touchEnd'|'touchCancel',points:Array<{id:number;x:number;y:number}>)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points})
    const p=(id:number,x:number,y:number)=>({id,...pos(x,y)})
    const dimensions=()=>canvas.evaluate(el=>[(el as HTMLCanvasElement).width,(el as HTMLCanvasElement).height])
    assert.deepEqual(await dimensions(),[360,240])
    await touch('touchStart',[p(1,.24,.24)]);await touch('touchMove',[p(1,.68,.70)]);await touch('touchCancel',[])
    assert.equal(await clear.isDisabled(),true,'cancelled gesture must roll back preview crop')
    const initialScroll = await page.evaluate(()=>scrollY)
    await touch('touchStart',[p(1,.40,.46)]);await touch('touchStart',[p(1,.40,.46),p(2,.60,.54)])
    await touch('touchMove',[p(1,.24,.38),p(2,.84,.70)])
    await page.waitForFunction(()=>parseFloat(getComputedStyle(document.querySelector('canvas')!).transform.split('(')[1])>1.5)
    const transform=await canvas.evaluate(el=>new DOMMatrix(getComputedStyle(el).transform).e)
    assert.notEqual(transform,0,'moving midpoint pans the zoomed preview')
    await touch('touchEnd',[])
    assert.equal(await clear.isDisabled(),true,'pinch must not commit a crop')
    assert.equal(await page.evaluate(()=>scrollY),initialScroll)
    await editor.getByRole('button',{name:'旋转',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('canvas')?.width===240)
    await editor.getByRole('button',{name:'撤销',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('canvas')?.width===360)
    const fresh=(await canvas.boundingBox())!
    const a={x:fresh.x+fresh.width*.2,y:fresh.y+fresh.height*.25}
    const b={x:fresh.x+fresh.width*.70,y:fresh.y+fresh.height*.72}
    await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:5});await page.mouse.up()
    assert.equal(await clear.isEnabled(),true)
    // Pick 14 CSS px outside the visible corner, inside the larger 24px screen hit radius.
    await page.mouse.move(b.x+14,b.y);await page.mouse.down();await page.mouse.move(b.x+29,b.y+8,{steps:3});await page.mouse.up()
    await editor.getByRole('button',{name:'选择',exact:true}).click()
    assert.ok((await dimensions())[0] > 180 && (await dimensions())[0] < 250,'dragged the existing corner instead of starting a new tiny rectangle')
    await editor.getByRole('button',{name:'恢复原图',exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('canvas')?.width===360 && document.querySelector('canvas')?.height===240)
  } finally { await browser.close() }
})
