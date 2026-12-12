import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const entry = `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FriendDock } from './components/FriendDock'
function Fixture(){
  const [owner,setOwner]=useState('qa-a')
  window.__owner=owner;window.__switch=(value)=>setOwner(value)
  return <FriendDock currentUserId={owner}/>
}
createRoot(document.getElementById('root')).render(<Fixture/>)
`
const time = '2026-12-09T02:00:00.000Z'
const overview = {
  points: 0, todayEarned: 0, today: { complete: false, items: [], coreTotal: 0, coreCompleted: 0, dateKey: '2026-12-09' },
  passive: { items: [] }, week: { completedDays: 0, totalDays: 7, milestones: [] },
  newLife: { total: 0, completedCount: 0, items: [] }, rewardRules: [],
}

test('real dock menu marks only its captured conversation, preserves a newer unread row, and fences a late response on account switch', {
  skip: process.env.DIRECT_READ_BROWSER_QA !== '1', timeout: 150_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 820 } })
      await serveShell(context, css)
      const page = await context.newPage()
      const errors: string[] = []
      page.on('pageerror', (error) => errors.push(error.message))
      const calls: Array<{ owner: string; path: string; messageId: string }> = []
      const releases: Array<() => void> = []
      let newer = false
      let readA = false
      const rows = (owner: string) => [0, 1].map((index) => {
        const id = owner + '-' + index
        const name = owner + ' 对话 ' + index
        return {
          id, otherUser: { id: id + '-friend', uid: 10000 + index, nickname: name, displayName: name, relationshipStatus: 'FRIEND' },
          unreadCount: owner === 'qa-a' && index === 0 ? (newer && !readA ? 2 : 1) : 3,
          pinnedAt: null, lastMessageAt: time,
          latestMessage: {
            id: id + (owner === 'qa-a' && index === 0 && newer ? '-late' : '-base'),
            content: owner === 'qa-a' && index === 0 && newer ? '迟到的同毫秒消息' : name + ' 摘要',
            createdAt: time, senderId: id + '-friend',
          },
        }
      })
      await page.goto('http://post-qa.test/')
      await page.exposeFunction('__api', async (url: string, method: string, owner: string, body?: string) => {
        const path = new URL(url, 'http://post-qa.test/').pathname
        if (path === '/api/growth') return { data: overview }
        if (path.split('?')[0] === '/api/direct-conversations' && method === 'GET') {
          return { data: { conversations: rows(owner), friendTotal: 2, nextOffset: null, orderVersion: 'A'.repeat(43), markConversationReadEnabled: true } }
        }
        if (method === 'POST' && path.endsWith('/read')) {
          calls.push({ owner, path, messageId: JSON.parse(body ?? '{}').messageId })
          await new Promise<void>((resolve) => { releases.push(resolve) })
          if (owner === 'qa-a' && calls.length === 1) readA = true
          return { data: { unreadCount: 0, readSequence: '1', readAt: time } } // deliberately stale relative to realtime.
        }
        return { data: {} }
      })
      await page.addScriptTag({ content: "window.fetch=async(input,init)=>{const result=await window.__api(typeof input==='string'?input:input.url,init?.method??'GET',window.__owner,init?.body??null);return new Response(JSON.stringify(result.data),{status:result.status??200,headers:{'content-type':'application/json'}})}" })
      await page.addScriptTag({ content: bundle.js })
      const open = async () => {
        await page.getByRole('button', { name: '打开活跃症窗口' }).click()
        await page.getByRole('tab', { name: '好友', exact: true }).click()
      }
      const row = (owner: string, index: number) => page.getByRole('button', { name: '打开与' + owner + ' 对话 ' + index + '的聊天' }).locator('..')
      const readMenu = async (index: number) => {
        await page.getByRole('button', { name: '更多qa-a 对话 ' + index + '的聊天操作' }).click()
        await page.getByRole('menuitem', { name: '标为已读' }).click()
      }
      await open()
      await row('qa-a', 0).waitFor()
      await readMenu(0)
      await page.waitForFunction(() => !document.querySelector('[role=menu]'))
      while (releases.length < 1) await new Promise((resolve) => setTimeout(resolve, 10))
      newer = true
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('realtime:event', { detail: { changed: ['message'] } })))
      await row('qa-a', 0).getByText('迟到的同毫秒消息').waitFor()
      assert.equal(await row('qa-a', 0).locator('.friend-chat-row-preview b').textContent(), '2')
      releases[0]()
      await row('qa-a', 0).locator('.friend-chat-row-preview b').filter({ hasText: /^1$/ }).waitFor()
      assert.equal(await row('qa-a', 0).locator('.friend-chat-row-preview b').textContent(), '1')
      assert.equal(await row('qa-a', 1).locator('.friend-chat-row-preview b').textContent(), '3')
      assert.deepEqual(calls, [{ owner: 'qa-a', path: '/api/direct-conversations/qa-a-0/read', messageId: 'qa-a-0-base' }])
      const proof = process.env.DIRECT_READ_BROWSER_EVIDENCE
      if (proof) await page.screenshot({ path: join(proof, engine.name() + '-newer-unread.png') })

      await readMenu(1)
      while (releases.length < 2) await new Promise((resolve) => setTimeout(resolve, 10))
      await page.evaluate(() => (window as unknown as { __switch: (value: string) => void }).__switch('qa-b'))
      releases[1]()
      await open()
      await row('qa-b', 1).waitFor()
      assert.equal(await row('qa-b', 1).locator('.friend-chat-row-preview b').textContent(), '3')
      assert.equal(await row('qa-a', 1).count(), 0)
      assert.equal(calls.length, 2)
      assert.deepEqual(errors, [])
      await context.close()
    } finally {
      await browser.close()
    }
  }
})
