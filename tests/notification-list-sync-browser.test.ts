import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, serveShell } from './fixtures/post-detail-harness'

const QA = process.env.NOTIFICATION_LIST_QA === '1'
const notice = {
  id: 'new-system', source: 'personal', type: 'SYSTEM', typeLabel: '系统', category: 'system',
  title: '刚到的新通知', content: '测试通知内容', createdAt: '2026-12-08T11:00:00Z', isRead: false, read: false, readAt: null,
  link: null, actorName: null, actorProfile: null, actorBadges: [], popup: false, sticky: false,
}

for (const scenario of ['missing', 'stale', 'fresh'] as const) {
  test('通知列表快照：' + scenario, { skip: !QA, timeout: 20_000 }, async () => {
    const { js, css } = await buildFixtureBundle(`
      import { createElement } from 'react'
      import { createRoot } from 'react-dom/client'
      import { NotificationsClient } from './app/notifications/NotificationsClient'
      createRoot(document.getElementById('root')).render(createElement(NotificationsClient, {
        viewerId:'notification-sync-qa',
        initialNotifications: ${scenario === 'missing' ? '[]' : JSON.stringify([notice])},
        initialPagination:{page:1,pageSize:20,total:${scenario === 'missing' ? 0 : 1},totalPages:1},
        initialSnapshotAt: Date.now() - ${scenario === 'stale' ? 30_000 : 0}
      }))
    `, new Map([[join(process.cwd(), 'components/NotificationProvider.tsx'), `
      export function useNotificationSummary() {
        return { summary: { total:1, notifications:1, system:1, replies:0, likes:0, feedbackReplies:0,
          feedback:0, friendRequests:0, directMessages:0, messages:0, review:0 },
          summaryAvailable:true, updateSummary:()=>{}, refresh:async()=>{} }
      }
    `]]))
    for (const engine of [chromium, webkit]) {
      const browser = await engine.launch()
      try {
        const context = await browser.newContext({ viewport: { width: engine === chromium ? 1280 : 390, height: 844 } })
        await serveShell(context, css)
        let reads = 0
        let completeRead!: () => void
        const read = new Promise<void>(resolve => { completeRead = resolve })
        await context.route('**/api/notifications?**', async (route) => {
          reads += 1
          await route.fulfill({ json: { notifications: [notice], page: 1, pageSize: 20, total: 1, totalPages: 1 } })
          completeRead()
        })
        const page = await context.newPage()
        await page.goto('http://post-qa.test/')
        await page.addScriptTag({ content: js })
        await page.getByText('刚到的新通知', { exact: true }).waitFor({ timeout: 3500 })
        assert.equal(await page.locator('#notification-new-system .notification-source-label').textContent(),'医务部')
        assert.equal(await page.getByRole('button',{name:'医务部 1',exact:true}).count(),1)
        if (scenario !== 'fresh') await read
        if (scenario === 'fresh') await page.waitForTimeout(200)
        assert.equal(reads, scenario === 'fresh' ? 0 : 1, '有效快照不请求，异常快照只请求一次')
        assert.equal(page.url(), 'http://post-qa.test/')
      } finally {
        await browser.close()
      }
    }
  })
}

test('opening stays unread; one click reads only its card; bulk preserves arrivals', { skip: !QA, timeout: 45_000 }, async () => {
  const first = { ...notice, title: 'First unread notice' }
  const second = { ...notice, id: 'second', title: 'Other unread notice' }
  const later = { ...notice, id: 'after-batch', title: 'Arrived during bulk read' }
  const { js, css } = await buildFixtureBundle(`
    import { createElement } from 'react'
    import { createRoot } from 'react-dom/client'
    import { NotificationsClient } from './app/notifications/NotificationsClient'
    createRoot(document.getElementById('root')).render(createElement(NotificationsClient, {
      viewerId:'notification-entry-qa', initialNotifications: ${JSON.stringify([first, second])},
      initialPagination: {page:1,pageSize:20,total:2,totalPages:1}, initialSnapshotAt: Date.now()
    }))
  `, new Map([[join(process.cwd(), 'components/NotificationProvider.tsx'), `
    import { useCallback, useState } from 'react'
    const summary = (total) => ({total, notifications:total, system:total, replies:0, likes:0,
      feedbackReplies:0, feedback:0, friendRequests:0, directMessages:0, messages:0, review:0})
    export function useNotificationSummary() {
      const [value, updateSummary] = useState(summary(2))
      const refresh = useCallback(async () => {
        const response = await fetch('/api/notifications/unread-summary')
        updateSummary(summary((await response.json()).total))
      }, [])
      return { summary: value, summaryAvailable:true, updateSummary, refresh }
    }
  `]]))
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width: engine === chromium ? 1280 : 390, height: 844 } })
      await serveShell(context, css)
      const readAt = new Date().toISOString()
      let rows = [first, second] as (Omit<typeof first, 'readAt'> & { readAt: string | null })[]
      const writes: string[] = []
      await context.route('**/api/notifications?**', route => route.fulfill({
        json: { notifications: rows, page: 1, pageSize: 20, total: rows.length, totalPages: 1 },
      }))
      await context.route('**/api/notifications/unread-summary', route => route.fulfill({
        json: { total: rows.filter(row => row.readAt === null).length },
      }))
      await context.route('**/api/notifications', async route => {
        if (route.request().method() !== 'PATCH') return route.fallback()
        writes.push('unexpected entry PATCH')
        await route.fulfill({ json: { ok: true, receipts: [] } })
      })
      let singleAttempts = 0
      await context.route('**/api/notifications/new-system/read', route => {
        writes.push('single')
        if (++singleAttempts === 1) return route.fulfill({ status: 503, json: { ok: false } })
        rows = rows.map(row => row.id === first.id ? { ...row, isRead: true, read: true, readAt } : row)
        return route.fulfill({ json: { ok: true, readAt } })
      })
      let beginBatch!: () => void
      const batchStarted = new Promise<void>(resolve => { beginBatch = resolve })
      let releaseBatch!: () => void
      const batchGate = new Promise<void>(resolve => { releaseBatch = resolve })
      await context.route('**/api/notifications/read-all', async route => {
        writes.push('bulk')
        beginBatch()
        await batchGate
        rows = rows.map(row => row.id === second.id ? { ...row, isRead: true, read: true, readAt } : row)
        await route.fulfill({ json: { ok: true } })
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: js })
      const firstCard = page.locator('#notification-new-system')
      const secondCard = page.locator('#notification-second')
      await firstCard.locator('.is-unread').waitFor()
      await secondCard.locator('.is-unread').waitFor()
      await page.evaluate(() => {
        document.dispatchEvent(new Event('visibilitychange'))
        window.dispatchEvent(new Event('focus'))
        window.dispatchEvent(new Event('pageshow'))
      })
      assert.deepEqual(writes, [])
      const firstTitle = firstCard.getByText(first.title, { exact: true })
      await firstTitle.click()
      await firstCard.locator('.is-unread').waitFor()
      await firstTitle.click()
      await firstCard.locator('.is-read').waitFor()
      await secondCard.locator('.is-unread').waitFor()
      const readAll = page.getByRole('button', { name: '全部已读', exact: true })
      await readAll.click()
      await batchStarted
      await secondCard.locator('.is-unread').waitFor()
      rows = rows.map(row => row.id === first.id ? {
        ...row, createdAt: '2026-12-08T11:01:00Z', isRead: false, read: false, readAt: null,
      } : row)
      rows.unshift(later)
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('realtime:event', {detail:{changed:['notification']}})))
      await page.locator('#notification-after-batch .is-unread').waitFor()
      releaseBatch()
      await secondCard.locator('.is-read').waitFor()
      await page.locator('#notification-after-batch .is-unread').waitFor()
      await firstCard.locator('.is-unread').waitFor()
      assert.deepEqual(writes, ['single', 'single', 'bulk'])
    } finally {
      await browser.close()
    }
  }
})

test('feedback notification consumes one notice and preserves its siblings on destination refreshes', { skip: !QA, timeout: 90_000 }, async () => {
  const title = 'Open precise feedback notice'
  const noticeRow = { ...notice, title, id: 'feedback-notice', type: 'FEEDBACK', category: 'feedback', link: '/feedback/ticket?focus=reply-one' }
  const { js, css } = await buildFixtureBundle(`
    import { createElement } from 'react'
    import { createRoot } from 'react-dom/client'
    import { NotificationsClient } from './app/notifications/NotificationsClient'
    import { FeedbackCenter } from './app/feedback/FeedbackCenter'
    document.addEventListener('DOMContentLoaded', () => {
      const query = new URLSearchParams(window.location.search)
      createRoot(document.getElementById('root')).render(window.location.pathname === '/feedback/ticket'
        ? createElement(FeedbackCenter, {
            initialFeedbackId: 'ticket', initialFocusId: query.get('focus'),
            initialNotificationEntry: query.get('notificationEntry') === '1'
          })
        : createElement(NotificationsClient, {
            viewerId: 'notification-feedback-qa', initialNotifications: ${JSON.stringify([noticeRow])},
            initialPagination: {page:1,pageSize:20,total:1,totalPages:1}, initialSnapshotAt: Date.now()
          }))
    })
  `, new Map([[join(process.cwd(), 'components/NotificationProvider.tsx'), `
    const summary = {total:1, notifications:1, system:0, replies:0, likes:0, feedbackReplies:1,
      feedback:1, friendRequests:0, directMessages:0, messages:0, review:0}
    export function useNotificationSummary() { return { summary, summaryAvailable:true, updateSummary(){}, refresh(){} } }
  `]]))
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width: engine === chromium ? 1280 : 390, height: 844 } })
      await serveShell(context, css)
      await context.route('http://post-qa.test/feedback/ticket?**', route => route.fulfill({
        contentType: 'text/html', body: '<!doctype html><html><body><div id="root"></div></body></html>',
      }))
      const ticket = { id: 'ticket', title: 'Original feedback ticket', typeLabel: 'Bug', statusLabel: 'Open',
        status: 'OPEN', replies: [], createdAt: notice.createdAt, updatedAt: notice.createdAt }
      await context.route('**/api/feedback?**', route => route.fulfill({ json: { feedbacks: [ticket] } }))
      await context.route('**/api/changelog', route => route.fulfill({ json: { changelogs: [] } }))
      let noticeWrites = 0
      await context.route('**/api/notifications/feedback-notice/read', route => {
        assert.equal(route.request().method(), 'POST')
        noticeWrites++
        return route.fulfill({ json: { ok: true, readAt: new Date().toISOString() } })
      })
      const detailRequests: string[] = []
      await context.route(/\/api\/feedback\/ticket(?:[?].*)?$/, route => {
        detailRequests.push(new URL(route.request().url()).search)
        return route.fulfill({ json: { feedback: ticket } })
      })
      await context.addInitScript({ content: js })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      const noticeCard = page.locator('#notification-feedback-notice')
      await noticeCard.waitFor({timeout:10_000})
      const heading = noticeCard.locator('h2')
      assert.equal(await heading.locator('.notification-title-text').textContent(), title)
      assert.equal(await heading.getByRole('img', { name: '未读' }).count(), 1)
      await heading.click({timeout:10_000})
      console.info('FEEDBACK_NOTICE_ACTIVATED', engine.name())
      await page.waitForURL('**/feedback/ticket?**')
      assert.equal(new URL(page.url()).searchParams.get('focus'), 'reply-one')
      assert.equal(new URL(page.url()).searchParams.get('notificationEntry'), '1')
      const sidebar = page.getByRole('button', { name: /Original feedback ticket/ })
      await sidebar.waitFor({timeout:10_000})
      console.info('FEEDBACK_DESTINATION_READY', engine.name())
      assert.equal(noticeWrites, 1)
      assert.equal(detailRequests[0], '?notificationEntry=1')
      const reloaded = page.waitForResponse(response => /\/api\/feedback\/ticket[?]notificationEntry=1$/.test(response.url()), {timeout:10_000})
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('realtime:event', { detail: { changed: ['feedback'] } })))
      await reloaded
      const direct = page.waitForResponse(response => response.url().endsWith('/api/feedback/ticket'), {timeout:10_000})
      await sidebar.click()
      await direct
      assert.deepEqual(detailRequests, ['?notificationEntry=1', '?notificationEntry=1', ''])
      assert.equal(noticeWrites, 1)
    } finally {
      await browser.close()
    }
  }
})
