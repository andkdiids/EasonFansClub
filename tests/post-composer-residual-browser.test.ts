import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
import { createRoot } from 'react-dom/client'
import { PostCreateForm } from './components/PostCreateForm'
const cloudDraftId = new URLSearchParams(location.search).get('draft') || undefined
createRoot(document.getElementById('root')).render(<PostCreateForm userId="residual-user" cloudDraftId={cloudDraftId} boards={[{id:'qa-board',name:'测试',slug:'forum'}]} initialScheduleNow={new Date().toISOString()} canScheduleNextDay />)
`

test('fresh composer never adopts older drafts; slow save cannot repopulate a successful submission', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  for (const [engine,width] of [[chromium,1280],[webkit,390]] as const) {
    const browser = await engine.launch()
    try {
      const dir = process.env.ECFC_QA_EVIDENCE
      const ctx = await browser.newContext({ viewport: { width, height: 720 }, ...(dir ? { recordVideo: { dir } } : {}) })
      await serveShell(ctx, css + '\n' + bundle.css)
      const unrelated = { id:'otherdraft',boardId:'qa-board',title:'Unrelated cloud draft',content:'Keep it',richContent:null,imageUrls:[],pendingSticker:null,topicNames:[],expiryType:null,version:4,updatedAt:'2026-12-05T00:00:00.000Z' }
      let releaseSave: () => void = () => {}
      const stalled = new Promise<void>(resolve => { releaseSave = resolve })
      let started: () => void = () => {}
      const saving = new Promise<void>(resolve => { started = resolve })
      let reads = 0
      let submits = 0
      let receipt: string | null = null
      await ctx.route('**/api/posts/draft', async route => {
        if (route.request().method() === 'GET') {
          reads++
          return route.fulfill({json:{draft:unrelated}})
        }
        started()
        await stalled
        await route.fulfill({status:409,json:{code:'DRAFT_CONFLICT',draft:unrelated}}).catch(() => {})
      })
      await ctx.route('**/api/posts?submission=1', async route => {
        if (route.request().headers()['x-post-submission-lookup'] !== receipt) return route.fulfill({status:404,json:{}})
        await route.fulfill({json:{post:{id:'qa-published-1'},publicationStatus:'PUBLISHED'}})
      })
      await ctx.route('**/api/posts', async route => {
        submits++
        if (submits === 1) {
          receipt = route.request().headers()['x-post-create-key'] || null
          await route.abort('failed')
        } else {
          assert.equal(route.request().postDataJSON().publishMode,'SCHEDULED')
          assert.ok(route.request().postDataJSON().scheduledPublishAt)
          await route.fulfill({json:{post:{id:'qa-published-2'},publicationStatus:'SCHEDULED'}})
        }
      })
      const page = await ctx.newPage()
      const mount = async (query = '') => {
        await page.goto('http://post-qa.test/')
        if (query) await page.evaluate(url => history.replaceState(null,'',url), query)
        await page.addScriptTag({content:bundle.js})
        await page.locator('[data-composer-ready="true"]').waitFor()
        assert.equal(await page.getByRole('dialog').count(),0)
      }
      await mount()
      await page.evaluate(() => localStorage.setItem('retained-standalone-sentinel', 'keep'))
      const title = page.getByPlaceholder('请输入帖子标题')
      const editor = page.locator('[contenteditable="true"]').first()
      assert.equal(await title.inputValue(),'')
      assert.equal(reads,0)
      await title.fill('First isolated post')
      await editor.fill('First body in the isolated test')
      await page.getByRole('button',{name:'保存草稿',exact:true}).click()
      await saving
      await page.getByRole('button',{name:'发布帖子',exact:true}).click()
      await page.getByRole('button',{name:'确认发布',exact:true}).click()
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[placeholder="请输入帖子标题"]')?.value === '')
      releaseSave()
      await mount()
      assert.equal(await title.inputValue(),'')
      assert.equal((await editor.innerText()).trim(),'')
      assert.equal(await page.evaluate(() => Object.values(localStorage).some(v => v.includes('First isolated post'))),false)
      assert.equal(await page.evaluate(() => localStorage.getItem('retained-standalone-sentinel')),'keep')
      await title.fill('Second isolated post')
      await editor.fill('Different body in the same browser')
      await page.getByRole('button',{name:/发布时间/}).click()
      const settings = page.getByRole('radio',{name:'定时发布',exact:true})
      await settings.check()
      const zoneTime = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(Date.now()+3600_000)).replace(' ','T')
      await page.locator('input[type="datetime-local"]').fill(zoneTime)
      const apply = page.getByRole('button',{name:'确定',exact:true})
      if (await apply.isVisible()) await apply.click()
      await page.getByRole('button',{name:'提交定时发布',exact:true}).click()
      await page.getByRole('button',{name:'确认发布',exact:true}).click()
      await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[placeholder="请输入帖子标题"]')?.value === '')
      assert.equal(submits,2)
      await mount('?draft=otherdraft')
      assert.equal(await title.inputValue(),unrelated.title)
      assert.equal(reads,1)
      await ctx.close()
    } finally { await browser.close() }
  }
})