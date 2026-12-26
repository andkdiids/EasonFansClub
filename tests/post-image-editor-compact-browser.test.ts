import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Locator, type Page } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
import React from 'react'
import { createRoot } from 'react-dom/client'
import { PostCreateForm } from './components/PostCreateForm'
createRoot(document.getElementById('root')).render(<main className="flat-page post-composer-page"><PostCreateForm userId="compact-image-fixture" author={{nickname:'Fixture'}} boards={[{id:'board',name:'Test',slug:'forum'}]} initialScheduleNow="2026-12-17T12:00:00.000Z" canScheduleNextDay={false} mobileWorkflow /></main>)
`

async function assertEditorWidth(editor: Locator, page: Page, label: string, output?: string) {
  const metrics = await editor.evaluate(element => {
    const rootRect = element.getBoundingClientRect()
    const describe = (node: Element) => {
      const rect = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      return { tag: node.tagName, cls: node.getAttribute('class'), clientWidth: node.clientWidth,
        scrollWidth: node.scrollWidth, left: rect.left, right: rect.right, width: rect.width,
        display: style.display, position: style.position, overflowX: style.overflowX,
        boxSizing: style.boxSizing, minWidth: style.minWidth, maxWidth: style.maxWidth }
    }
    return {
      root: describe(element),
      overflow: Array.from(element.querySelectorAll('*')).filter(node => {
        const rect = node.getBoundingClientRect()
        return node.scrollWidth > node.clientWidth + 1 || rect.right > rootRect.right + 1 || rect.left < rootRect.left - 1
      }).slice(0, 40).map(describe),
      directChildren: Array.from(element.children).map(describe),
      viewportWidth: window.innerWidth,
    }
  })
  const fits = metrics.root.scrollWidth <= metrics.root.clientWidth + 1
    && metrics.root.left >= -1 && metrics.root.right <= metrics.viewportWidth + 1
  if (!fits) {
    console.error('IMAGE_EDITOR_OVERFLOW', label, JSON.stringify(metrics))
    if (output) {
      await writeFile(join(output, label + '-overflow.json'), JSON.stringify(metrics, null, 2))
      await page.screenshot({ path: join(output, label + '-overflow.png') })
    }
  }
  assert.equal(fits, true, label + ': ' + JSON.stringify(metrics))
}

test('actual composer editor has eight clear icon tools, compact width, and unchanged editing pixels', {
  skip: process.env.POST_IMAGE_EDITOR_COMPACT_QA !== '1', timeout: 240_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  // Fixture CSS modules use literal class names; unwrap their explicit global selectors.
  const css = await productionCss() + bundle.css.replace(/:global\(([^()]*)\)/g, '$1')
  const photo = await sharp({ create: { width: 360, height: 240, channels: 3, background: '#876eaa' } }).jpeg().toBuffer()
  const extraPhotos = await Promise.all(Array.from({ length: 7 }, (_, index) => sharp({ create: { width: 360, height: 240, channels: 3, background: { r:20 + index * 20, g:100, b:160 } } }).jpeg().toBuffer()))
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
            let uploadCount = 0
            await context.route('**/accepted-photo-*.png', route => route.fulfill({ body: photo, contentType: 'image/jpeg' }))
            await context.route('**/api/uploads/content-image', route => route.fulfill({ json: { url: '/accepted-photo-' + (++uploadCount) + '.png' } }))
            const page = await context.newPage()
            await page.goto('http://post-qa.test/')
            await page.evaluate(value => { document.documentElement.dataset.theme = value }, theme)
            await page.addScriptTag({content:bundle.js})
            await page.locator('form[data-composer-ready=true]').waitFor()
            const multi = mobile && width === 320 && theme === 'day'
            const files = [photo, ...(multi ? extraPhotos : [])].map((buffer, index) => ({ name: 'fixture-' + index + '.jpg', mimeType: 'image/jpeg', buffer }))
            await page.locator('#composer-photos input[type=file]').first().setInputFiles(files)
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
            const label = engine + '-' + width + '-' + theme
            const editor = page.getByRole(mobile?'region':'dialog',{name:'图片编辑'})
            const canvas = editor.locator('canvas')
            await canvas.waitFor()
            await page.waitForFunction(() => document.querySelector('canvas[aria-label="图片编辑画布"]')?.getAttribute('width') === '360')
            assert.ok(await editor.evaluate(el => el.classList.contains('ecfc-image-editor')))
            await assertEditorWidth(editor, page, label + '-select', output)
            const rootBox = (await editor.boundingBox())!
            assert.ok(rootBox.width > 0)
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
              assert.ok(box.x >= rootBox.x - 1 && box.x + box.width <= rootBox.x + rootBox.width + 1, label + ' toolbar button contained in editor')
            }
            const done=editor.getByRole('button',{name:'完成',exact:true})
            const doneBox=await done.boundingBox()
            assert.ok(doneBox && doneBox.x>=0 && doneBox.x+doneBox.width <= width+1)
            assert.ok(doneBox.x >= rootBox.x - 1 && doneBox.x + doneBox.width <= rootBox.x + rootBox.width + 1)
            await assertEditorWidth(editor, page, label + '-tools', output)
            if(mobile){
              const strip=editor.locator('[data-editor-strip]')
              const tiles=strip.locator('.workflow-media-thumb')
              await tiles.first().waitFor()
              assert.equal(await tiles.first().evaluate(el=>Math.round(el.getBoundingClientRect().width)),44)
              if(multi){
                assert.equal(await tiles.count(),files.length)
                assert.ok(await strip.evaluate(el=>el.scrollWidth > el.clientWidth),label + ': media strip should have independent overflow')
                const outerBefore=await editor.evaluate(el=>({editor:el.scrollLeft,page:window.scrollX}))
                await strip.evaluate(el=>{el.scrollLeft=el.scrollWidth})
                await page.waitForFunction(()=>{const el=document.querySelector('[data-editor-strip]');return !!el && el.scrollLeft>0})
                const stripBox=(await strip.boundingBox())!
                const lastBox=(await tiles.last().boundingBox())!
                assert.ok(lastBox.x>=stripBox.x-1 && lastBox.x+lastBox.width<=stripBox.x+stripBox.width+1, label + ': final thumbnail reachable')
                assert.deepEqual(await editor.evaluate(el=>({editor:el.scrollLeft,page:window.scrollX})),outerBefore)
                await strip.evaluate(el=>{el.scrollLeft=0})
                await assertEditorWidth(editor, page, label + '-multi-strip', output)
              }
            }
            await tools.getByRole('button',{name:'文字',exact:true}).click()
            await editor.getByPlaceholder('点击图片放置文字').fill('Fixture text')
            await assertEditorWidth(editor, page, label + '-text', output)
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
            console.info('IMAGE_EDITOR_COMPACT_PASS', label, 'media=' + files.length)
          } finally { await context.close() }
        }
      }
    } finally { await browser.close() }
  }
})
