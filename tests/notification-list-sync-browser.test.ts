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
