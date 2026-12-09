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

test('entry auto-read waits for ACK, corrects downward mismatch and leaves later notices unread', { skip: !QA, timeout: 25_000 }, async () => {
  const later = { ...notice, id: 'after-entry', title: 'Later arrival' }
  const { js, css } = await buildFixtureBundle(`
    import { createElement } from 'react'
    import { createRoot } from 'react-dom/client'
    import { NotificationsClient } from './app/notifications/NotificationsClient'
    createRoot(document.getElementById('root')).render(createElement(NotificationsClient, {
      viewerId:'notification-entry-qa', initialNotifications: ${JSON.stringify([notice])},
      initialPagination: {page:1,pageSize:20,total:1,totalPages:1}, initialSnapshotAt: Date.now()
    }))
  `, new Map([[join(process.cwd(), 'components/NotificationProvider.tsx'), `
    import { useCallback, useState } from 'react'
    export function useNotificationSummary() {
      const [total,setTotal] = useState(0)
      const refresh = useCallback(async () => { setTotal(1) }, [])
      return { summary: { total, notifications:total, system:total, replies:0, likes:0, feedbackReplies:0,
        feedback:0, friendRequests:0, directMessages:0, messages:0, review:0 }, summaryAvailable:true, updateSummary:()=>{}, refresh }
    }
  `]]))
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({viewport:{width:engine === chromium ? 1280 : 390,height:844},
        colorScheme:engine === chromium ? 'light' : 'dark'})
      await serveShell(context, css)
      const ackAt = new Date().toISOString()
      let arrived = false
      let committed = false
      let patches = 0
      let reads = 0
      let releaseAck!: () => void
      const ackGate = new Promise<void>(resolve => { releaseAck = resolve })
      let patchPending!: () => void
      const pending = new Promise<void>(resolve => { patchPending = resolve })
      const bodies: unknown[] = []
      await context.route('**/api/notifications?**', async route => {
        reads++
        const existing = committed ? {...notice,isRead:true,read:true,readAt:ackAt} : notice
        const notifications = arrived ? [later, existing] : [existing]
        await route.fulfill({json:{notifications,page:1,pageSize:20,total:notifications.length,totalPages:1}})
      })
      await context.route('**/api/notifications', async route => {
        if (route.request().method() !== 'PATCH') return route.fallback()
        patches++
        bodies.push(route.request().postDataJSON())
        if (patches === 1) return route.fulfill({status:503,json:{ok:false}})
        patchPending()
        await ackGate
        committed = true
        return route.fulfill({json:{ok:true,receipts:[{id:notice.id,source:'personal',readAt:ackAt}]}})
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:js})
      const retry = page.getByRole('button',{name:'同步已读失败，点击重试'})
      await retry.waitFor()
      await page.locator('#notification-new-system .is-unread').waitFor()
      await page.getByRole('button', { name: '全部 待同步', exact: true }).waitFor()
      assert.equal(reads,1,'zero summary against one cached unread row causes one reconciliation GET')
      await retry.click()
      await pending
      arrived = true
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('realtime:event',{detail:{changed:['notification']}})))
      await page.locator('#notification-after-entry .is-unread').waitFor()
      await page.locator('#notification-new-system .is-unread').waitFor()
      releaseAck()
      await page.locator('#notification-new-system .is-read').waitFor()
      await page.getByRole('button', { name: '全部 1', exact: true }).waitFor()
      await page.locator('#notification-after-entry .is-unread').waitFor()
      assert.deepEqual(bodies, [0,1].map(() => ({mode:'visible',viewerId:'notification-entry-qa',ids:[{id:notice.id,source:'personal'}]})))
      assert.equal(patches,2,'no repeated PATCH or new-item auto-read')
      assert.ok(reads <= 3, 'entry plus realtime reconciliation does not poll')
    } finally {
      await browser.close()
    }
  }
})
