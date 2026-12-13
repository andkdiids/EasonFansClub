import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

const entry = `
  import { createRoot } from 'react-dom/client'
  import { ForumDesktopTrendingSearch } from './components/ForumDesktopTrendingSearch'
  const events = []
  window.__desktopEvents = events
  const topics = [
    {id: 'one', name: '每日处方'}, {id: 'two', name: '明月光为何又'},
    {id: 'three', name: '今晚喝什么'}, {id: 'ignore', name: '第四条不显示'},
  ]
  const root = createRoot(document.getElementById('root'))
  window.__desktopRender = count => root.render(<ForumDesktopTrendingSearch topics={topics.slice(0,count)}
    onSearch={query => events.push(['search',query])} onTopicSearch={id => events.push(['topic',id])} />)
  window.__desktopRender(4)
`

test('desktop trending search rotates locally, pauses, and submits the seen topic or actual input', {
  skip: process.env.FORUM_DESKTOP_SEARCH_QA !== '1', timeout: 50_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
    await serveShell(context, bundle.css)
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({content: bundle.js})
    const form = page.locator('[data-forum-desktop-search]')
    const hint = page.locator('[data-desktop-topic-current]')
    const control = form.getByRole('textbox')
    await hint.waitFor()
    assert.equal(await hint.textContent(), '每日处方')
    assert.equal(await control.inputValue(), '')
    const before = await form.boundingBox()
    assert.ok(before && before.height >= 44 && before.height <= 48)
    assert.ok(Math.abs(before.x + before.width / 2 - 640) <= 2)
    await page.waitForFunction(() => document.querySelector('[data-desktop-topic-next]')?.textContent === '明月光为何又')
    await page.waitForFunction(() => document.querySelector('[data-desktop-topic-current]')?.textContent === '明月光为何又')
    assert.deepEqual(await form.boundingBox(), before)
    await form.hover()
    await page.waitForTimeout(5_200)
    assert.equal(await hint.textContent(), '明月光为何又')
    await form.getByRole('button').click()
    await control.focus()
    await control.fill('词组#2')
    assert.equal(await hint.count(), 0)
    await control.dispatchEvent('compositionstart')
    await control.press('Enter')
    await control.dispatchEvent('compositionend')
    await control.press('Enter')
    await control.fill('')
    assert.equal(await hint.count(), 0)
    await page.mouse.click(12, 180)
    assert.equal(await hint.textContent(), '明月光为何又')
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __desktopEvents: string[][] }).__desktopEvents),
      [['topic', 'two'], ['search', '词组#2']])
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.waitForTimeout(5_200)
    assert.equal(await hint.textContent(), '明月光为何又')
    await page.evaluate(() => (window as unknown as { __desktopRender: (count: number) => void }).__desktopRender(1))
    await page.waitForFunction(() => document.querySelector('[data-desktop-topic-current]')?.textContent === '每日处方')
    await page.evaluate(() => (window as unknown as { __desktopRender: (count: number) => void }).__desktopRender(0))
    await page.getByPlaceholder('搜索帖子').waitFor()
    assert.equal(await hint.count(), 0)
  } finally {
    await browser.close()
  }
})
