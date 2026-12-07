import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

test('bookmark persists only the authorized chapter; local clearing and corruption are safe', {
  skip: process.env.PROFILE_QA !== '1', timeout: 90_000,
}, async () => {
  const bundle = await buildFixtureBundle([
    "import { createRoot } from 'react-dom/client';",
    "import { NavigationCacheControl } from './components/NavigationCacheControl';",
    "import { NotificationProvider } from './components/NotificationProvider';",
    "import { readNavigationBookmark as read, saveNavigationBookmark as save, clearNavigationBookmark as clear } from './lib/navigation-bookmark-db';",
    'window.__bookmark = { read, save, clear };',
    'createRoot(document.querySelector("#root")).render(<NotificationProvider userId="sample" initialSummary={null}><NavigationCacheControl viewerId="sample" /></NotificationProvider>);',
  ].join('\n'))
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext()
      await serveShell(context, '')
      await context.route('**/api/**', route => route.fulfill({ status: 404 }))
      async function open() {
        const page = await context.newPage()
        await page.goto('http://post-qa.test/')
        await page.addScriptTag({ content: bundle.js })
        return page
      }
      const first = await open()
      const second = await open()
      const alpha = 'a'.repeat(32)
      const beta = 'b'.repeat(32)
      assert.equal(await first.evaluate('window.__bookmark.read("' + alpha + '", 10)'), null)
      await first.evaluate('window.__bookmark.save("' + alpha + '", 3, 10)')
      await first.close()
      assert.equal(await second.evaluate('window.__bookmark.read("' + alpha + '", 10)'), 3)
      assert.equal(await second.evaluate('window.__bookmark.read("' + beta + '", 10)'), null)
      assert.equal(await second.evaluate('window.__bookmark.read("' + alpha + '", 10)'), null, 'different scope evicts the old single slot')
      await second.evaluate('window.__bookmark.save("' + beta + '", 4, 10)')
      const third = await open()
      assert.equal(await third.evaluate('window.__bookmark.read("' + beta + '", 10)'), 4)
      await third.evaluate(() => localStorage.setItem('fixture-unrelated-draft', 'keep this'))
      await second.evaluate(() => sessionStorage.setItem('forum-discovery-session:/', 'old isolated fixture'))
      await third.getByRole('button', { name: '清除浏览缓存' }).click()
      await third.getByRole('status').getByText('已清除浏览缓存。').waitFor()
      await second.waitForFunction(() => sessionStorage.getItem('forum-discovery-session:/') === null)
      assert.equal(await second.evaluate('window.__bookmark.read("' + beta + '", 10)'), null)
      assert.equal(await second.evaluate(() => localStorage.getItem('fixture-unrelated-draft')), 'keep this')
      await second.evaluate(async scope => {
        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.open('ecfc-navigation-bookmarks', 1)
          request.onerror = reject
          request.onsuccess = () => {
            const db = request.result
            const tx = db.transaction('positions', 'readwrite')
            tx.objectStore('positions').put({ scope, chapter: 4, savedAt: 1 }, 'memoir')
            tx.oncomplete = () => { db.close(); resolve() }
            tx.onerror = reject
          }
        })
      }, beta)
      assert.equal(await third.evaluate('window.__bookmark.read("' + beta + '", 10)'), null)
      await third.evaluate('window.__bookmark.save("' + beta + '", 2, 10)')
      assert.equal(await second.evaluate('window.__bookmark.read("' + beta + '", 10)'), 2)
      await second.evaluate('Promise.all([window.__bookmark.save("' + beta + '", 6, 10), window.__bookmark.clear()])')
      assert.equal(await third.evaluate('window.__bookmark.read("' + beta + '", 10)'), null)
      await second.evaluate(() => sessionStorage.setItem('forum-discovery-session:/', 'logout isolated fixture'))
      const reload = second.waitForEvent('framenavigated')
      await third.evaluate(() => {
        const channel = new BroadcastChannel('eason-private-sync:sample')
        channel.postMessage({type:'logout',userId:'sample'})
        channel.close()
      })
      await reload
      assert.equal(await second.evaluate(() => sessionStorage.getItem('forum-discovery-session:/')), null)
      await context.close()
    } finally { await browser.close() }
  }
})
