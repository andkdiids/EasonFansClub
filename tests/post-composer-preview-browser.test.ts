import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'
import { normalizeServerPostDraft } from '../lib/post-draft'
import { sanitizeTextPreservingLength } from '../lib/text'

const fixture = `
import { createRoot } from 'react-dom/client'
import { PostCreateForm } from './components/PostCreateForm'
createRoot(document.getElementById('root')).render(<main className="post-composer-page">
  <PostCreateForm userId="preview-fixture" author={{nickname:'Preview writer'}} cloudDraftId="draft-qa" returnTo="/forum?board=fixture" boards={[{id:'qa-board',name:'Qa Board',slug:'forum'}]} initialScheduleNow="2026-12-07T12:00:00.000Z" canScheduleNextDay={false} />
</main>)
`

test('post preview uses current content without a submission; only acknowledged draft save exits', {
  skip: process.env.PROFILE_QA !== '1', timeout: 150_000,
}, async () => {
  const bundle = await buildFixtureBundle(fixture)
  const css = await productionCss()
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const evidence = process.env.ECFC_QA_EVIDENCE
      if (evidence) await mkdir(evidence, { recursive:true })
      const context = await browser.newContext({ viewport:{ width,height:760 },
        ...(evidence ? { recordVideo:{dir:evidence} } : {}) })
      try {
        const origin = 'http://localhost:19473'
        let published = 0
        let saves = 0
        const writes: Array<{ visibility?: string; title: string }> = []
        let fail = false
        let holdSave: (() => Promise<void>) | undefined
        let version = 2
        const current = {id:'draft-qa',title:'Original draft title',content:'',richContent:null,
          boardId:'qa-board',imageUrls:[],pendingSticker:null,topicNames:[],expiryType:null,
          publishSettings:{visibility:'PRIVATE',mode:'IMMEDIATE',scheduledLocal:''}}
        await context.route(origin + '/fixture.css', route => route.fulfill({contentType:'text/css',body:css+'\n'+bundle.css}))
        await context.route(origin + '/posts/new', route => route.fulfill({contentType:'text/html',
          body:'<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div>'}))
        await context.route('**/api/posts', route => { published++; return route.fulfill({status:500}) })
        await context.route('**/api/posts/draft', async route => {
          if (route.request().method()==='GET') return route.fulfill({json:{draft:{...current,version,updatedAt:'2026-12-08T10:00:00Z'}}})
          saves++
          const input = route.request().postDataJSON()
          writes.push({ visibility: input.publishSettings?.visibility, title: input.title })
          if (fail) return route.fulfill({status:503,json:{message:'Isolated save failure'}})
          if (holdSave) await holdSave()
          const draft = normalizeServerPostDraft({ ...current, ...input,
            title: sanitizeTextPreservingLength(input.title), content: sanitizeTextPreservingLength(input.content),
            version: ++version, updatedAt:'2026-12-08T10:00:01Z' })
          assert.ok(draft, 'fixture follows PUT normalization rather than echoing raw editor state')
          return route.fulfill({json:{ok:true,draft}})
        })
        const page = await context.newPage()
        await page.goto(origin + '/posts/new')
        await page.addScriptTag({content:bundle.js})
        const title = page.getByPlaceholder('请输入帖子标题')
        await page.waitForFunction(() => document.querySelector<HTMLInputElement>('input[placeholder="请输入帖子标题"]')?.value === 'Original draft title')
        await page.getByRole('button',{name:/仅自己可见/}).waitFor({timeout:5000})
        const save = page.getByRole('button',{name:'保存',exact:true})
        const preview = page.getByRole('button',{name:'预览',exact:true})
        await preview.click()
        const dialog = page.getByRole('dialog',{name:'帖子预览'})
        await dialog.getByText('Original draft title',{exact:true}).waitFor()
        await dialog.getByRole('button',{name:'列表封面'}).click()
        const art = dialog.locator('[data-template]').first()
        await art.waitFor()
        const template = await art.getAttribute('data-template')
        if (width > 1000) {
          await dialog.getByRole('button',{name:'移动端'}).click()
          await dialog.frameLocator('iframe').locator('[data-template]').first().waitFor()
          await dialog.getByRole('button',{name:'桌面端'}).click()
        }
        if (evidence) await page.screenshot({path:join(evidence,'post-preview-'+engine.name()+'.png')})
        assert.equal(saves,0)
        assert.equal(published,0)
        await dialog.getByRole('button',{name:'返回编辑'}).click()
        await dialog.waitFor({state:'hidden'})
        fail = true
        await save.click()
        await page.getByText(/Isolated save failure/).waitFor()
        assert.equal(new URL(page.url()).pathname,'/posts/new')
        assert.equal(await title.inputValue(),'Original draft title')
        fail = false
        await title.fill('New title, same current draft')
        await preview.click()
        await dialog.getByText('New title, same current draft',{exact:true}).waitFor()
        await dialog.getByRole('button',{name:'列表封面'}).click()
        assert.equal(await art.getAttribute('data-template'),template)
        await page.goBack()
        await dialog.waitFor({state:'hidden'})
        assert.equal(await title.inputValue(),'New title, same current draft')
        await title.fill('  保存时由服务器规范化标题  ')
        let release!: () => void
        const waiting = new Promise<void>(resolve => { release = resolve })
        holdSave = () => waiting
        await save.click()
        await page.getByRole('button',{name:'保存中…',exact:true}).waitFor()
        assert.equal(new URL(page.url()).pathname, '/posts/new', 'not before cloud confirmation')
        await title.fill('保存过程中新增的修改')
        release()
        await page.getByText(/保存期间内容已变化/).waitFor({timeout:5000})
        assert.equal(new URL(page.url()).pathname, '/posts/new', 'newer local edit must not be abandoned')
        assert.equal(await title.inputValue(), '保存过程中新增的修改')
        holdSave = undefined
        await title.fill('  最终保存标题  ')
        await save.click()
        await page.waitForURL('**/forum', {timeout:5000})
        assert.equal(published,0)
        assert.ok(saves >= 2)
        assert.ok(writes.every(row => row.visibility === 'PRIVATE'), JSON.stringify(writes))
      } finally { await context.close() }
    } finally { await browser.close() }
  }
})
