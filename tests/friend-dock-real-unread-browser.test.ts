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
          friendTotal: 1, conversations: [{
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

test('actual FriendDock opens genuine unread first, appends more, and returns read chats to recency', {
  skip: process.env.REAL_UNREAD_BROWSER_QA !== '1', timeout: 110_000,
}, async () => {
  const [bundle, css] = await Promise.all([buildFixtureBundle(entry), productionCss()])
  const manual = { id: 'pinned', name: 'Pin fixture', time: '2026-12-01T00:00:00Z' }
  const old = { id: 'older', name: 'Older unread fixture', time: '2026-12-02T00:00:00Z' }
  const latest = { id: 'latest', name: 'Recent fixture', time: '2026-12-03T00:00:00Z' }
  const more = { id: 'more', name: 'Page two fixture', time: '2026-12-01T01:00:00Z' }
  for (const [engine, width] of [[chromium,1280],[webkit,390]] as const) {
    const instance = await engine.launch()
    try {
      const context = await instance.newContext({ viewport:{ width, height:820 } })
      await serveShell(context, css)
      let acknowledged = false
      let paginationCalls = 0
      let changedOrdering = false
      const version = 'A'.repeat(43)
      const updatedVersion = 'B'.repeat(43)
      const row = (fixture: typeof old, unreadCount = 0, pinnedAt: string | null = null) => ({
        id: fixture.id, lastMessageAt:fixture.time, unreadCount, pinnedAt,
        otherUser:{ id: fixture.id+'-peer', uid:12542, nickname:fixture.name, displayName:fixture.name },
        latestMessage:{id:fixture.id+'-message',createdAt:fixture.time,senderId:fixture.id+'-peer',type:'TEXT',content:'synthetic'},
      })
      await context.route('**/api/**', async route => {
        const url = new URL(route.request().url())
        if (url.pathname === '/api/notifications/unread-summary') return route.fulfill({ json:seedSummary(0,acknowledged ? 0 : 1) })
        if (url.pathname === '/api/growth') return route.fulfill({ json:growth })
        if (url.pathname === '/api/direct-conversations') {
          if (url.searchParams.get('offset') === '30') {
            paginationCalls++
            assert.equal(url.searchParams.get('orderVersion'), version)
            changedOrdering = true
            return route.fulfill({ status:409, json:{ code:'INBOX_ORDER_CHANGED' } })
          }
          const suffix = changedOrdering ? [row(latest),row(old),row(more)] : acknowledged ? [row(latest),row(old)] : [row(old,1),row(latest)]
          return route.fulfill({ json:{ friendTotal:4, conversations:[row(manual,0,manual.time),...suffix],
            nextOffset:changedOrdering ? null : 30, orderVersion:changedOrdering ? updatedVersion : version } })
        }
        if (url.pathname === '/api/direct-conversations/older/messages') return route.fulfill({json:{
          messages:[{id:'older-message',content:'synthetic',senderId:'older-peer',type:'TEXT',createdAt:old.time}],
          cursor:'',beforeCursor:'',hasOlder:false,relation:null,
        }})
        if (url.pathname === '/api/direct-conversations/older/read') {
          assert.equal(route.request().postDataJSON().messageId, 'older-message')
          acknowledged = true
          return route.fulfill({ json:{readAt:old.time} })
        }
        return route.fulfill({ json:{} })
      })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({content:bundle.js})
      await page.getByRole('button',{name:'打开活跃症窗口'}).click()
      await page.getByRole('tab',{name:'好友',exact:true}).click()
      const rows = page.locator('.friend-chat-row-main')
      const order = () => rows.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')))
      const labels = (...names: typeof old[]) => names.map(fixture => '打开与' + fixture.name + '的聊天')
      await page.getByRole('button',{ name:labels(old)[0] }).waitFor()
      assert.deepEqual(await order(),labels(manual,old,latest))
      const waitingForAck = page.waitForResponse(response => response.url().endsWith('/older/read'))
      await page.getByRole('button',{ name:labels(old)[0] }).click()
      await page.getByText('synthetic',{exact:true}).waitFor()
      const ack = await waitingForAck
      assert.ok(ack.ok() && acknowledged)
      await page.getByRole('button',{name:'返回好友列表'}).click()
      await page.waitForFunction(() => document.querySelectorAll('.friend-chat-row-main')[1]?.getAttribute('aria-label')?.includes('Recent fixture'))
      assert.deepEqual(await order(),labels(manual,latest,old))
      await page.getByRole('button',{ name:'加载更多会话' }).click()
      await page.getByRole('button',{ name:labels(more)[0] }).waitFor()
      assert.deepEqual(await order(),labels(manual,latest,old,more))
      assert.equal(paginationCalls,1)
      assert.equal(await page.getByRole('button',{ name:'加载更多会话' }).count(),0)
      await context.close()
    } finally { await instance.close() }
  }
})
