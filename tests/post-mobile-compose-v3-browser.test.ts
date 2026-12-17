import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

test('mobile publisher writing expands from three to seven lines in real create/edit forms', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const bundle = await buildFixtureBundle([
    "import {createRoot} from 'react-dom/client'",
    "import {PostCreateForm} from './components/PostCreateForm'",
    "import {PostEditForm} from './components/PostEditForm'",
    "const boards=[{id:'board',name:'测试板块',slug:'forum'}]",
    "const e=<PostEditForm postId='v3-qa-post' viewerId='v3-qa' detailHref='/posts/v3-qa-post' initialTitle='编辑标题' initialContent='' initialBoardId='board' boards={boards} initialMedia={[]} initialTopics={[]} mobileWorkflow/>",
    "const c=<PostCreateForm userId='v3-qa' boards={boards} initialScheduleNow='2026-12-07T12:00:00.000Z' canScheduleNextDay={false} mobileWorkflow/>",
    "createRoot(document.getElementById('root')).render(location.pathname.endsWith('/edit')?e:c)",
  ].join('\n'))
  // The shared fixture injects CSS Modules verbatim while mapping local classes.
  // Resolve :global() as Next's CSS Modules pipeline does before a browser reads it.
  const css = await productionCss() + '\n' + bundle.css.replace(/:global\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, '$1')
  for (const [engine, width] of [[chromium,390], [webkit,390], [chromium,1280]] as const) {
    const browser = await engine.launch()
    try {
      for (const edit of [false, true]) {
        const page = await browser.newPage({ viewport: { width, height: 844 } })
        page.setDefaultTimeout(12_000)
        try {
          const url = 'http://post-qa.test/posts/' + (edit ? 'v3-qa-post/edit' : 'new')
          let writes = 0
          await page.route(url, route => route.fulfill({ contentType: 'text/html',
            body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style><div id="root"></div>' }))
          await page.route('**/api/**', route => {
            if (['POST', 'PATCH'].includes(route.request().method()) && !route.request().url().endsWith('/draft')) writes++
            return route.fulfill({ json: { draft: null, enabled: false } })
          })
          await page.goto(url)
          await page.addScriptTag({ content: bundle.js })
          const desktop = width >= 768
          if (!edit && !desktop) await page.getByRole('button', { name: /下一步.*写正文/ }).click()
          const title = page.getByPlaceholder(desktop ? '请输入帖子标题' : '请输入标题')
          await title.waitFor()
          const area = page.locator('[contenteditable="true"][aria-label="帖子正文"]')
          await area.waitFor()
          if (desktop) {
            assert.equal(await title.evaluate(el => el.tagName), 'INPUT')
            assert.ok(await area.evaluate(el => el.clientHeight >= 176), 'desktop retains previous editor size')
            assert.equal(await page.getByRole('button', { name:'格式', exact:true }).count(), 0)
            continue
          }
          const titleSize = async () => title.evaluate(el => el.clientHeight)
          const oneLine = await titleSize()
          assert.ok(oneLine >= 37 && oneLine <= 42)
          assert.equal(await title.evaluate(el => getComputedStyle(el).fontSize), '17px')
          await title.fill('长标题要在手机窄屏自然换行'.repeat(6))
          assert.ok(await titleSize() >= oneLine + 48)
          await title.press('Enter')
          assert.ok(!(await title.inputValue()).includes('\n'))
          await title.fill('三行正文测试')
          assert.equal(await titleSize(), oneLine)
          const editorHeight = async () => area.evaluate(el => el.clientHeight)
          assert.equal(await editorHeight(), 84, JSON.stringify(await area.evaluate(el => { const s=getComputedStyle(el); return { form:el.closest('form')?.className, parents:el.parentElement?.parentElement?.parentElement?.parentElement?.className, min:s.minHeight, max:s.maxHeight, line:s.lineHeight, padding:s.padding, box:s.boxSizing, css:[...document.styleSheets].some(sheet=>[...sheet.cssRules].some(rule=>rule.cssText.includes('--composer-compose-line'))) } })))
          const fillLines = async (count: number) => {
            await area.fill('')
            for (let line = 0; line < count; line++) {
              if (line) await area.press('Enter')
              await page.keyboard.insertText('正文第' + (line + 1) + '行')
            }
          }
          await fillLines(4)
          assert.equal(await editorHeight(), 108)
          await fillLines(7)
          assert.equal(await editorHeight(), 180)
          await fillLines(9)
          assert.equal(await editorHeight(), 180)
          assert.ok(await area.evaluate(el => el.scrollHeight > el.clientHeight))
          assert.equal(await area.evaluate(el => getComputedStyle(el).overflowY), 'auto')
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
          assert.equal(await page.locator('.rich-text-toolbar').isVisible(), false)
          const format = page.getByRole('button', { name:'格式', exact:true })
          await format.click()
          assert.equal(await page.locator('.rich-text-toolbar').isVisible(), true)
          await area.focus()
          await area.press('End')
          await area.press('Shift+Home')
          await page.getByRole('button', { name:'加粗', exact:true }).click()
          await area.locator('strong').last().waitFor()
          await format.click()
          assert.equal(await page.locator('.rich-text-toolbar').isVisible(), false)
          const settings = page.getByRole('button', { name: /发布板块/ }).first()
          const box = await settings.boundingBox()
          assert.ok(box && box.height >= 48 && box.height <= 52)
          await settings.click()
          assert.ok(await page.getByRole('dialog').isVisible())
          await page.keyboard.press('Escape')
          assert.equal(await page.getByRole('dialog').isVisible(), false)
          const footer = page.locator('.workflow-action-bar')
          assert.equal(await footer.evaluate(el => getComputedStyle(el).position), 'fixed')
          assert.ok(await footer.evaluate(el => el.getBoundingClientRect().bottom <= window.innerHeight + 1))
          assert.equal(writes, 0, 'input and formatting do not perform an explicit submit')
        } finally { await page.close() }
      }
    } finally { await browser.close() }
  }
})
