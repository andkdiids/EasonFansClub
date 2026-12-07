import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
import { createRoot } from 'react-dom/client'
import { PostCreateForm } from './components/PostCreateForm'
createRoot(document.getElementById('root')).render(<PostCreateForm userId="p0-browser" cloudDraftId="historical-id" boards={[{id:'qa-board', name:'隔离板块', slug:'forum'}]} initialScheduleNow={new Date().toISOString()} canScheduleNextDay />)
`

test('legacy closed dialogs never mount; failed draft fetch does not block explicit publish', {
  skip: process.env.PROFILE_QA !== '1', timeout: 100_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const ctx = await browser.newContext({ viewport: {width:390,height:700}, isMobile:true, hasTouch:true })
      await ctx.addInitScript(() => {
        Object.defineProperty(HTMLDialogElement.prototype,'showModal',{configurable:true,value:undefined})
        history.replaceState({showPublishConfirm:true}, '')
      })
      // Models engines whose UA stylesheet does not hide unsupported dialogs.
      await serveShell(ctx, css + '\n' + bundle.css + '\ndialog { display: block }')
      const cloud = { id:'historical-id', version:4, boardId:'qa-board', title:'旧版草稿标题', content:'旧版草稿内容保留', updatedAt:'2026-12-05T00:00:00.000Z', richContent:null, imageUrls:[], topicNames:[], expiryType:'no-longer-valid', publishMode:'SCHEDULED', showPublishConfirm:true }
      let mode: 'history'|'unavailable' = 'history'
      await ctx.route('**/api/posts/draft', route => {
        if(route.request().method() === 'GET') return mode==='history' ? route.fulfill({json:{draft:cloud}}) : route.fulfill({status:503,json:{}})
        return route.fulfill({status:503,json:{}})
      })
      const submissions: Array<{ publishMode: string; scheduledPublishAt?: string }> = []
      await ctx.route('**/api/posts', async route => {
        submissions.push(route.request().postDataJSON())
        await route.fulfill({status:503,json:{message:'隔离：发布请求暂时失败'}})
      })
      await ctx.route('**/api/posts?submission=1', route => route.fulfill({status:404,json:{}}))
      const page = await ctx.newPage()
      const mount = async () => { await page.goto('http://post-qa.test/'); await page.addScriptTag({content:bundle.js}); await page.locator('[data-composer-ready="true"]').waitFor() }
      await mount()
      assert.equal(await page.locator('dialog,[role="dialog"]').count(),0)
      assert.equal(await page.getByPlaceholder('请输入帖子标题').inputValue(),cloud.title)
      const schedule=page.getByRole('button',{name:/发布时间/})
      await schedule.click()
      const settings=page.getByRole('dialog',{name:'发布时间'})
      await settings.waitFor()
      const modal = await settings.boundingBox()
      assert.ok(modal && modal.height < 400 && Math.abs(modal.y + modal.height / 2 - 350) < 2)
      await settings.getByRole('button',{name:'取消',exact:true}).click()
      mode='unavailable'
      await mount()
      assert.equal(await page.locator('dialog,[role="dialog"]').count(),0)
      const title=page.getByPlaceholder('请输入帖子标题')
      await title.fill('隔离环境发帖确认')
      const editor=page.locator('[contenteditable="true"]').first()
      await editor.fill('网络异常不能阻断发帖，本地内容仍可编辑。')
      const publish=page.getByRole('button',{name:'发布帖子',exact:true})
      await publish.click()
      const confirm=page.getByRole('dialog',{name:'确认发布帖子'})
      await confirm.getByRole('button',{name:'取消',exact:true}).click()
      assert.equal(submissions.length,0)
      await publish.click()
      await confirm.getByRole('button',{name:'确认发布',exact:true}).click()
      await page.getByText('隔离：发布请求暂时失败').waitFor()
      assert.equal(await title.inputValue(),'隔离环境发帖确认')
      assert.equal(submissions.length,1)
      assert.equal(submissions[0]?.publishMode,'IMMEDIATE')
      await page.getByRole('button',{name:/发布时间/}).click()
      await settings.getByRole('radio',{name:'定时发布',exact:true}).check()
      const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(Date.now()+60*60_000)).replace(' ','T')
      await settings.locator('input[type="datetime-local"]').fill(date)
      await settings.getByRole('button',{name:'确定',exact:true}).click()
      const schedulePublish = page.getByRole('button',{name:'提交定时发布',exact:true})
      await schedulePublish.click()
      await confirm.getByText(/计划发布时间/).waitFor()
      await confirm.getByRole('button',{name:'确认发布',exact:true}).click()
      await page.getByText('隔离：发布请求暂时失败').waitFor()
      assert.equal(submissions.length,2)
      assert.equal(submissions[1]?.publishMode,'SCHEDULED')
      assert.ok(submissions[1]?.scheduledPublishAt)
      await schedulePublish.click()
      await confirm.waitFor()
      await mount()
      assert.equal(await page.locator('dialog,[role="dialog"]').count(),0)
      assert.equal(submissions.length,2)
      await ctx.close()
    } finally {await browser.close()}
  }
})
