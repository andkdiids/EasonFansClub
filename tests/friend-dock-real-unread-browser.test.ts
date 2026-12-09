import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FriendDock } from './components/FriendDock'
import { NotificationProvider,useNotificationSummary } from './components/NotificationProvider'
function Dock({owner}){
  const {summary,summaryAvailable,refresh}=useNotificationSummary()
  window.__refresh=refresh
  return <FriendDock currentUserId={owner} unreadSummary={summary} unreadSummaryAvailable={summaryAvailable}/>
}
function Fixture(){
  const [owner,setOwner]=useState('qa-a')
  window.__owner=owner;window.__switch=setOwner
  return <NotificationProvider userId={owner} initialSummary={null}><Dock owner={owner}/></NotificationProvider>
}
createRoot(document.getElementById('root')).render(<Fixture/>)
`
const seedSummary = (notifications: number, direct: number) => ({
  notifications, system: notifications, replies: 0, likes: 0, wall: 0, feedback: 0, feedbackReplies: 0,
  friendRequests: 0, directMessages: direct, messages: direct, review: 0, total: notifications,
})
const growth = { points: 0, todayEarned: 0, today: { complete: false, items: [], dateKey: '2026-12-09' },
  passive: { items: [] }, week: { completedDays: 0, totalDays: 7, milestones: [] },
  newLife: { total: 0, completedCount: 0, items: [] }, rewardRules: [] }

test('actual shared unread store + FriendDock: truthful indicators, delayed HTTP and account isolation', {
  skip: process.env.REAL_UNREAD_BROWSER_QA !== '1', timeout: 140_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  for (const [engine, width, theme] of [[chromium, 1280, 'day'], [webkit, 390, 'midnight']] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 820 } })
      await serveShell(context, css)
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.goto('http://post-qa.test/')
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme }, theme)
      let reads = 0
      const complete: Array<() => void> = []
      await page.exposeFunction('__api', async (url: string, owner: string) => {
        const path = new URL(url, 'http://post-qa.test/').pathname
        if (path === '/api/notifications/unread-summary') {
          reads++
          await new Promise<void>((resolve) => { complete.push(resolve) })
          return { data: seedSummary(88, 11) } // delayed, not authoritative
        }
        if (path === '/api/growth') return { data: growth }
        if (path === '/api/direct-conversations') return { data: {
          markConversationReadEnabled: true, friendTotal: 1, conversations: [{
            id: owner + '-conversation', lastMessageAt: '2026-12-09T01:11:00Z', pinnedAt: null,
            otherUser: { id: owner + '-peer', uid: 12345, nickname: owner + ' 对话', displayName: owner + ' 对话' },
            latestMessage: { id: owner + '-message', content: '记录保留', createdAt: '2026-12-09T01:11:00Z', senderId: owner + '-peer' },
            unreadCount: 0,
          }],
        } }
        return { data: {} }
      })
      await page.addScriptTag({ content: `
        window.__ws=[];window.WebSocket=class {
          static OPEN=1; readyState=1;
          constructor(){window.__ws.push(this);queueMicrotask(()=>this.onopen?.({}))}
          close(){this.readyState=3}
        };
        window.__publish=(summary, index=window.__ws.length-1)=>window.__ws[index]?.onmessage?.({
          data:JSON.stringify({type:'unread-summary',summary,changed:[],updatedAt:'2001-01-01T00:00:00.000Z'})
        });
        window.fetch=async(input)=>{const r=await window.__api(typeof input==='string'?input:input.url,window.__owner);return new Response(JSON.stringify(r.data),{status:200,headers:{'content-type':'application/json'}})};
      ` })
      await page.addScriptTag({ content: bundle.js })
      await page.waitForFunction(() => (window as unknown as { __ws: unknown[] }).__ws.length === 1)
      const publish = (n: number, d: number) => page.evaluate((s) => (window as unknown as { __publish: (s: unknown) => void }).__publish(s), seedSummary(n, d))
      const launcher = page.getByRole('button', { name: '打开活跃症窗口' })
      await publish(0, 0)
      assert.equal(await launcher.locator('b').count(), 0)
      await publish(2, 0)
      await launcher.locator('b').filter({ hasText: /^2$/ }).waitFor()
      await launcher.click()
      await page.getByRole('tab', { name: '好友', exact: true }).click()
      const dot = page.locator('[data-friend-unread-dot]')
      await page.locator('[aria-label="通知中心，2条未读"]').waitFor()
      assert.equal(await dot.count(), 0)
      await publish(0, 3)
      await dot.waitFor()
      assert.equal(await page.locator('[role="tab"]').filter({ has: dot }).count(), 1)
      await page.locator('[aria-label="通知中心"]').waitFor()
      assert.equal(await page.locator('[aria-label*="条未读"]').count(), 0)
      await publish(2, 3)
      await dot.waitFor()
      await page.locator('[aria-label="通知中心，2条未读"]').waitFor()
      const evidence = process.env.REAL_UNREAD_BROWSER_EVIDENCE
      if (evidence) await page.screenshot({ path: join(evidence, engine.name() + '-separate-unread.png') })

      await page.evaluate(() => { void (window as unknown as { __refresh: () => Promise<void> }).__refresh() })
      while (complete.length < 1) await new Promise(resolve => setTimeout(resolve, 10))
      await publish(0, 0)
      await dot.waitFor({ state: 'detached' })
      complete[0]()
      await page.locator('[aria-label="通知中心"]').waitFor()
      assert.equal(await page.locator('[aria-label*="88条未读"]').count(), 0)
      assert.equal(reads, 1)

      await page.evaluate(() => { void (window as unknown as { __refresh: () => Promise<void> }).__refresh() })
      while (complete.length < 2) await new Promise(resolve => setTimeout(resolve, 10))
      await page.evaluate(() => (window as unknown as { __switch: (owner: string) => void }).__switch('qa-b'))
      await launcher.waitFor()
      complete[1]()
      await page.waitForFunction(() => (window as unknown as { __ws: unknown[] }).__ws.length === 2)
      await publish(0, 0)
      assert.equal(await launcher.locator('b').count(), 0)
      assert.equal(reads, 2)
      assert.deepEqual(errors, [])
      await context.close()
    } finally {
      await browser.close()
    }
  }
})
