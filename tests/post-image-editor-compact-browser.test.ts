import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { PostCreateForm } from './components/PostCreateForm'
createRoot(document.getElementById('root')).render(<main className="flat-page post-composer-page"><PostCreateForm userId="compact-image-fixture" author={{nickname:'Fixture'}} boards={[{id:'board',name:'Test',slug:'forum'}]} initialScheduleNow="2026-12-17T12:00:00.000Z" canScheduleNextDay={false} mobileWorkflow /></main>)
`

test('actual composer editor has eight clear icon tools, compact width, and unchanged editing pixels', {
  skip: process.env.POST_IMAGE_EDITOR_COMPACT_QA !== '1', timeout: 240_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  // Fixture CSS modules use literal class names; unwrap their explicit global selectors.
  const css = await productionCss() + bundle.css.replace(/:global\(([^()]*)\)/g, '$1')
  const photo = await sharp({ create: { width: 360, height: 240, channels: 3, background: '#876eaa' } }).jpeg().toBuffer()
  const output = process.env.POST_IMAGE_EDITOR_COMPACT_QA_OUTPUT
  if (output) await mkdir(output, { recursive: true })
  for (const [engine, provider] of [['chromium', chromium], ['webkit', webkit]] as const) {
    const browser = await provider.launch()
    try {
      for (const width of [320, 390, 1280, 1920]) {
        for (const theme of ['day', 'midnight']) {
          const mobile = width < 768
          const context = await browser.newContext({ viewport: { width, height: mobile ? 800 : 1000 }, hasTouch: mobile, colorScheme: theme === 'day' ? 'light' : 'dark' })
          try {
            await context.addInitScript({content:'globalThis.__name = target => target;'})
            await serveShell(context, css)
            await context.route('**/api/posts/draft', route => route.fulfill({ json: { draft: null } }))
            await context.route('**/api/media/post-video/upload**', route => route.fulfill({ json: { enabled: false } }))
            await context.route('**/accepted-photo.png', route => route.fulfill({ body: photo, contentType: 'image/jpeg' }))
            await context.route('**/api/uploads/content-image', route => route.fulfill({ json: { url: '/accepted-photo.png' } }))
            const page = await context.newPage()
            await page.goto('http://post-qa.test/')
            await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
            await page.addScriptTag({content:bundle.js})
            await page.locator('form[data-composer-ready=true]').waitFor()
            await page.locator('#composer-photos input[type=file]').first().setInputFiles({ name: 'fixture.jpg', mimeType: 'image/jpeg', buffer: photo })
            if (mobile) {
              await page.locator('.workflow-media-strip img').first().waitFor()
              await page.getByRole('button', {name: '下一步', exact: true}).click()
              await page.getByRole('button', {name: '编辑图片', exact: true}).click()
            } else {
              const thumb = page.locator('#composer-photos [data-workflow-media-key] > img').first()
              await thumb.waitFor()
              const title = page.locator('.workflow-compose-content label').first()
              const thumbBox = await thumb.boundingBox()
              const titleBox = await title.boundingBox()
              assert.ok(thumbBox && titleBox && thumbBox.y + thumbBox.height <= titleBox.y + 1, 'attachment is above heading')
              assert.ok(thumbBox.width <= 150 && thumbBox.height <= 100)
              if (output) await page.screenshot({path:join(output,engine+'-'+width+'-'+theme+'-composer.png')})
              await page.locator('#composer-photos').getByRole('button', {name:'编辑',exact:true}).click()
            }
            const editor = page.getByRole(mobile?'region':'dialog',{name:'图片编辑'})
            const canvas = editor.locator('canvas')
            await canvas.waitFor()
            await page.waitForFunction(() => document.querySelector('canvas[aria-label="图片编辑画布"]')?.getAttribute('width') === '360')
            const tools = editor.getByRole('group',{name:'图片编辑工具'})
            assert.equal(await tools.getByRole('button').count(),8)
            for (const label of ['选择','裁剪','旋转','画笔','形状','箭头','文字','马赛克']) {
              const button = tools.getByRole('button',{name:label,exact:true})
              assert.equal(await button.getAttribute('title'),label)
              assert.equal(await button.locator('svg').count(),1)
              assert.equal((await button.innerText()).trim(),'')
              const colors = await button.evaluate(element => ({color:getComputedStyle(element).color,background:getComputedStyle(element).backgroundColor}))
              assert.notEqual(colors.color,colors.background)
              assert.notEqual(colors.background,'rgba(0, 0, 0, 0)')
              const box=await button.boundingBox()
              assert.ok(box && box.x>=0 && box.x+box.width <= width+1 && box.width>=24)
            }
            const done=editor.getByRole('button',{name:'完成',exact:true})
            const doneBox=await done.boundingBox()
            assert.ok(doneBox && doneBox.x>=0 && doneBox.x+doneBox.width <= width+1)
            assert.equal(await editor.evaluate(el=>el.scrollWidth <= el.clientWidth+1),true)
            if(mobile){
              const tile=editor.locator('[data-editor-strip] .workflow-media-thumb').first()
              assert.equal(await tile.evaluate(el=>Math.round(el.getBoundingClientRect().width)),44)
            }
            await tools.getByRole('button',{name:'文字',exact:true}).click()
            await editor.getByPlaceholder('点击图片放置文字').fill('Fixture text')
            assert.equal(await editor.evaluate(el=>el.scrollWidth <= el.clientWidth+1),true)
            await tools.getByRole('button',{name:'画笔',exact:true}).click()
            await canvas.scrollIntoViewIfNeeded()
            const pixel = () => canvas.evaluate(el=>Array.from((el as HTMLCanvasElement).getContext('2d')!.getImageData(180,120,1,1).data))
            const before = await pixel()
            const box=(await canvas.boundingBox())!
            await page.mouse.move(box.x+box.width*.28,box.y+box.height*.5)
            await page.mouse.down()
            await page.mouse.move(box.x+box.width*.72,box.y+box.height*.5,{steps:6})
            await page.mouse.up()
            await editor.getByRole('button',{name:'撤销',exact:true}).waitFor()
            assert.notDeepEqual(await pixel(),before)
            await editor.getByRole('button',{name:'撤销',exact:true}).click()
            assert.deepEqual(await pixel(),before)
            await editor.getByRole('button',{name:'重做',exact:true}).click()
            assert.notDeepEqual(await pixel(),before)
            await tools.getByRole('button',{name:'旋转',exact:true}).click()
            await page.waitForFunction(()=>document.querySelector<HTMLCanvasElement>('canvas[aria-label="图片编辑画布"]')?.width===240)
            await editor.getByRole('button',{name:'恢复原图',exact:true}).click()
            await page.waitForFunction(()=>document.querySelector<HTMLCanvasElement>('canvas[aria-label="图片编辑画布"]')?.width===360)
            if(output) await page.screenshot({path:join(output,engine+'-'+width+'-'+theme+'-editor.png')})
            await done.click()
            await editor.waitFor({state:'detached'})
          } finally { await context.close() }
        }
      }
    } finally { await browser.close() }
  }
})
