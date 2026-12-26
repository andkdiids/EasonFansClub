import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const ENTRY = `
  import { createElement } from 'react'
  import { createRoot } from 'react-dom/client'
  import { ForumDiscoveryDetailTopbar } from './components/ForumDiscoveryDetailTopbar'
  import { capturePostReturn, finishPostNavigation, notePostReturnPop, setPostReturnViewer, canGoBackToPostSource, getPostBrowsingVisit } from './lib/post-return-visit'
  import { forumNavigationMemory } from './lib/forum-discovery-session'
  const root = createRoot(document.getElementById('root'))
  const scope = 'viewer:one'
  const source = '/forum?sort=latest'
  const detail = id => '/posts/' + id + '?returnTo=' + encodeURIComponent(source)
  const generation = forumNavigationMemory.open(scope)
  const post = id => ({ id, author: { id: 'author-' + id } })
  setPostReturnViewer(scope)
  window.history.replaceState({}, '', source)
  const hidden = Array.from({length: 205}, (_, i) => 'hidden-' + i)
  const ids = ['a', ...hidden]
  forumNavigationMemory.put(scope, generation, 'return:forum-discovery-session:' + source, {
    posts: ids.map(post), boards: [], trendingTopics: [], permissions: {},
    nextCursor: 'page2', hasMore: true, feedSeed: null, seenPostIds: ids, seenAuthorIds: ids.map(id => 'author-' + id),
  })
  const link = document.createElement('a')
  link.href = detail('a'); link.textContent = 'open card'
  document.body.append(link)
  document.addEventListener('click', capturePostReturn, true)
  window.addEventListener('popstate', notePostReturnPop, true)
  link.addEventListener('click', ev => { ev.preventDefault(); window.history.pushState({}, '', detail('a')); finishPostNavigation(); link.remove() })
  window.__render = id => {
    finishPostNavigation()
    root.render(createElement(ForumDiscoveryDetailTopbar, {
      next: {postId: id, viewerScope: scope, returnTo: source},
      management: {postId: id, canManage: false, canDelete: false, canEdit: false, isPinned: false, isFeatured: false},
      author: createElement('span', {className: 'post-detail-author-name'}, 'A very long author name with more content'),
      backHref: source
    }))
  }
  window.__visit = () => [canGoBackToPostSource(), getPostBrowsingVisit(scope)?.source, getPostBrowsingVisit('viewer:two')]
  link.click()
  window.__render('a')
  window.__ready = true
`

test('actual detail header: next preserves captured feed, paginates, skips hidden, returns, and fits narrow screens', { timeout: 120_000, skip: process.env.POST_NEXT_BROWSER_QA !== '1' }, async () => {
  const bundle = await buildFixtureBundle(ENTRY)
  const css = await productionCss() + bundle.css
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const width of [320, 390, 1280]) {
        const context = await browser.newContext({ viewport: { width, height: 760 } })
        try {
          await serveShell(context, css)
          const calls: unknown[] = []
          await context.route('http://post-qa.test/api/posts/*/next', async route => {
            const body = route.request().postDataJSON()
            calls.push(body)
            assert.equal(body.scope, 'viewer:one')
            assert.ok(body.candidates.length <= 48)
            const nextId = body.candidates.includes('b') ? 'b' : null
            await route.fulfill({ json: { nextId } })
          })
          await context.route('http://post-qa.test/api/forum/discover', async route => {
            const body = route.request().postDataJSON()
            assert.equal(body.cursor, 'page2')
            assert.equal(body.mode, 'latest')
            await route.fulfill({ json: { posts: [{ id: 'b', author: { id: 'author-b' } }], boards: [], permissions: {}, nextCursor: null, hasMore: false, feedSeed: null, mode: 'latest' } })
          })
          const page = await context.newPage()
          await page.goto('http://post-qa.test/')
          await page.addScriptTag({ content: bundle.js })
          await page.waitForFunction(() => (window as Window & { __ready?: boolean }).__ready)
          const next = page.getByRole('button', { name: '下一篇', exact: true })
          await next.waitFor()
          assert.deepEqual(await page.evaluate(() => (window as unknown as { __visit: () => unknown }).__visit()), [true, '/forum?sort=latest', null])
          const bounds = await next.boundingBox()
          assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width)
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
          await next.click()
          const retry = page.getByRole('button', { name: '下一篇加载失败，点击重试' })
          await retry.waitFor()
          assert.equal(calls.length, 4, 'first click is bounded')
          await retry.click()
          await page.waitForURL('**/posts/b?*')
          await page.evaluate(() => (window as unknown as { __render: (id: string) => void }).__render('b'))
          assert.deepEqual(await page.evaluate(() => (window as unknown as { __visit: () => unknown }).__visit()), [true, '/forum?sort=latest', null])
          assert.equal(calls.length, 6, 'retry resumes after checked batches, then loads the next feed page')
          const requestedIds = calls.flatMap(call => (call as { candidates: string[] }).candidates)
          assert.equal(requestedIds.length, 206)
          assert.equal(new Set(requestedIds).size, requestedIds.length, 'no stale-batch replay')
          await page.getByRole('button', { name: '下一篇', exact: true }).click()
          const end = page.getByRole('button', { name: '已到最后一篇' })
          await end.waitFor()
          assert.equal(await end.isDisabled(), true)
          await page.getByRole('button', { name: '返回上一页' }).click()
          await page.waitForURL('**/forum?sort=latest')
        } finally { await context.close() }
      }
    } finally { await browser.close() }
  }
})
