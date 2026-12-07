import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { PostCreateForm } from './components/PostCreateForm'
  createRoot(document.getElementById('root')).render(<main className="post-composer-page">
    <PostCreateForm userId="isolated-author" cloudDraftId="qa-stable-id" boards={[{id:'qa-board', name:'测试板块', slug:'forum'}]} initialScheduleNow="2026-12-07T12:00:00.000Z" canScheduleNextDay={false} />
  </main>)
`

test('composer mobile stays aligned and continues from acknowledged draft version', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  for (const [engine, widths] of [[chromium, [320, 360, 375, 390, 414, 430, 1280]], [webkit, [390]]] as const) {
    const browser = await engine.launch()
    try {
      const evidenceDir = process.env.ECFC_QA_EVIDENCE
      const context = await browser.newContext({ ...(evidenceDir ? {recordVideo:{dir:evidenceDir}} : {}), viewport: { width: widths[0], height: 720 } })
      await serveShell(context, css + '\n' + bundle.css)
      const writes: Array<{title: string; expectedVersion: number | null; expectedDraftId?: string}> = []
      let version = 7
      let conflictCloudTitle: string | null = null
      const cloud = { id:'qa-stable-id', boardId:'qa-board', title:'Isolated cloud draft', content:'', richContent:null, imageUrls:[], pendingSticker:null, topicNames:[], expiryType:null }
      await context.route('**/api/posts/draft', async route => {
        if (route.request().method() === 'GET') return route.fulfill({json: {draft:{...cloud, version, updatedAt:'2026-12-07T12:00:00.000Z'}}})
        const payload = route.request().postDataJSON()
        writes.push(payload)
        assert.equal(payload.expectedDraftId, cloud.id)
        if (conflictCloudTitle) return route.fulfill({status:409,json:{code:'DRAFT_CONFLICT',draft:{...cloud,title:conflictCloudTitle,version,updatedAt:'2026-12-07T12:00:02.000Z'}}})
        assert.equal(payload.expectedVersion, version)
        await route.fulfill({json: {draft:{...cloud,...payload,id:cloud.id,version:++version,updatedAt:'2026-12-07T12:00:01.000Z'}}})
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:bundle.js})
      const title = page.getByPlaceholder('请输入帖子标题')
      await title.waitFor()
      await page.waitForFunction(() => (document.querySelector('input[placeholder="请输入帖子标题"]') as HTMLInputElement)?.value === 'Isolated cloud draft')
      await page.getByRole('button', {name:'重做',exact:true}).waitFor()
      await page.evaluate(async () => { await document.fonts.ready })
      for (const width of widths) {
        await page.setViewportSize({width,height:720})
        const boxes = await page.evaluate(() => {
          const buttons = [...document.querySelectorAll('.post-composer-header a,.post-composer-header button')].map(el=>el.getBoundingClientRect().top)
          const toolbar = [...document.querySelectorAll('.rich-text-toolbar-row-secondary > *')].map(el=>el.getBoundingClientRect().top)
          return {buttons,toolbar,overflow:document.documentElement.scrollWidth > innerWidth, blockers:[...document.querySelectorAll("body *")].filter(el=>el.getBoundingClientRect().right > innerWidth + .5).slice(0,12).map(el=>el.tagName + "." + String(el.className))}
        })
        assert.equal(boxes.buttons.length, 3)
        assert.ok(Math.max(...boxes.buttons) - Math.min(...boxes.buttons) < 4, 'header ' + width)
        assert.ok(boxes.toolbar.length > 2 && Math.max(...boxes.toolbar) - Math.min(...boxes.toolbar) < 4, 'toolbar ' + width + ' ' + boxes.toolbar.join(', '))
        assert.equal(boxes.overflow,false,'overflow at '+width+' '+boxes.blockers.join(', '))
      }
      if (evidenceDir) {
        await page.setViewportSize({width:390,height:720}); await page.screenshot({path:join(evidenceDir,'composer-390-'+engine.name()+'.png'),fullPage:true})
        await page.setViewportSize({width:1280,height:720}); await page.screenshot({path:join(evidenceDir,'composer-1280-'+engine.name()+'.png'),fullPage:true})
        await page.setViewportSize({width:390,height:720})
      }
      await title.fill('Isolated manual save')
      await page.getByRole('button',{name:'保存草稿',exact:true}).click()
      await page.getByText('已保存',{exact:true}).waitFor()
      assert.deepEqual(writes.map(w=>[w.title,w.expectedVersion]), [['Isolated manual save',7]])
      await title.fill('Isolated automatic save')
      await page.waitForResponse(res => res.url().endsWith('/api/posts/draft') && res.request().method()==='PUT')
      assert.deepEqual(writes.map(w=>[w.title,w.expectedVersion]), [['Isolated manual save',7],['Isolated automatic save',8]])
      assert.equal(await page.getByRole('button',{name:'草稿版本冲突，点击处理'}).count(),0)
      await page.getByText('已保存',{exact:true}).waitFor()
      conflictCloudTitle = 'Newer cloud from second device'
      version++
      await page.setViewportSize({width:390,height:720})
      await title.fill('Keep this local version')
      await page.getByRole('button',{name:'保存草稿',exact:true}).click()
      await page.getByRole('button',{name:'草稿版本冲突，点击处理'}).click()
      const dialog = page.getByRole('dialog',{name:'草稿版本冲突'})
      await dialog.getByText('Newer cloud from second device',{exact:false}).waitFor()
      if (evidenceDir) await page.screenshot({path:join(evidenceDir,'composer-conflict-'+engine.name()+'.png')})
      await dialog.getByRole('button',{name:'另存为本机草稿'}).click()
      await page.waitForFunction(() => (document.querySelector('input[placeholder="请输入帖子标题"]') as HTMLInputElement)?.value === 'Newer cloud from second device')
      assert.equal(await page.evaluate(() => Object.entries(window.localStorage).some(([k,v]) => k.includes('isolated-author') && k.includes(':copy:') && JSON.parse(v).title === 'Keep this local version')), true)
      assert.equal(writes.length,3)
      await context.close()
    } finally { await browser.close() }
  }
})
