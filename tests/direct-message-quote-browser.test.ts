import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Locator, type Page } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
const date = Date.now() - 4000
const msg = (id: string, content: string, quote?: object, index = 1) => ({
  id, content, quote, type: 'TEXT', senderId: 'peer', createdAt: new Date(date + index).toISOString(), clientMessageId: null, readAt: null,
})
const quote = (targetMessageId: string, summary: string) => ({ available: true, targetMessageId, senderId: 'peer', summary })
const entry = `
import { createRoot } from 'react-dom/client'
import { FriendDock } from './components/FriendDock'
createRoot(document.getElementById('root')).render(<FriendDock currentUserId="viewer" />)
`

async function touchAt(page: Page, target: Locator, move: boolean) {
  const cdp = await page.context().newCDPSession(page)
  const box = await target.boundingBox()
  assert.ok(box)
  const x = Math.round(box.x + box.width / 2), y = Math.round(box.y + box.height / 2)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x, y }] })
  try {
    if (move) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: 1, x, y: y - 45 }] })
    await pause(540)
  } finally {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  }
}

test('real Dock quotes through touch hold or desktop menu, retries once, jumps to old private context and clears recalled excerpts', {
  skip: process.env.DIRECT_QUOTE_BROWSER_QA !== '1', timeout: 160_000,
}, async () => {
  const bundle = await buildFixtureBundle(entry)
  const css = await productionCss()
  const evidence = process.env.DIRECT_QUOTE_EVIDENCE
  for (const [engine, viewport, touch] of [
    [chromium, { width: 1280, height: 820 }, false],
    [webkit, { width: 390, height: 820 }, false],
    [chromium, { width: 390, height: 820 }, true],
  ] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport, isMobile: touch, hasTouch: touch, ...(evidence ? { recordVideo: { dir: evidence } } : {}) })
      await serveShell(context, css)
      const page = await context.newPage()
      page.setDefaultTimeout(10000)
      const received: { clientMessageId: string; quoteMessageId?: string; content: string }[] = []
      let anchorReads = 0
      let recalled = false
      let cleared = false
      const peer = { id: 'peer', uid: 22, nickname: '测试好友', displayName: '测试好友', relationshipStatus: 'FRIEND', level: 1 }
      const original = msg('pick-me', '最近消息')
      const reply = msg('reply-to-old', '一条引用旧消息的回复', quote('old-message', '历史摘录'), 2)
      await page.goto('http://post-qa.test/')
      await page.evaluate(theme => document.documentElement.setAttribute('data-theme', theme), engine.name() === 'webkit' ? 'midnight' : 'day')
      await page.exposeFunction('__quoteApi', async (url: string, method: string, raw: string | undefined) => {
        const next = new URL(url, 'http://post-qa.test/')
        if (next.pathname === '/api/direct-conversations' && method === 'GET') {
          return { data: { friendTotal: 1, conversations: [{ id: 'thread', lastMessageAt: original.createdAt, latestMessage: original, otherUser: peer, unreadCount: 0 }] } }
        }
        if (next.pathname === '/api/direct-conversations/thread/clear' && method === 'POST') {
          cleared = true
          return { data: { ok: true } }
        }
        if (next.pathname === '/api/direct-conversations/thread/messages') {
          if (method === 'POST') {
            const body = JSON.parse(raw || '{}')
            received.push(body)
            if (received.length === 1) return { status: 503, data: { message: '测试网络失败' } }
            return { status: 201, data: { success: true, message: { ...msg('sent', body.content, quote('pick-me', '最近消息'), 3), senderId: 'viewer', clientMessageId: body.clientMessageId } } }
          }
          if (cleared) return { data: { messages: [] } }
          if (next.searchParams.get('anchor') === 'old-message') {
            anchorReads++
            return { data: { anchorMessageId: 'old-message', messages: [msg('old-message', '历史原文，不在普通最近页', undefined, -60000)] } }
          }
          if (next.searchParams.has('after')) return { data: {
            messages: [], quoteReceipts: recalled ? [{ messageId: 'reply-to-old', quote: { available: false } }] : [],
          } }
          return { data: { messages: [
            ...Array.from({ length: 15 }, (_, i) => msg('recent-fixture-' + i, '填充消息 ' + i, undefined, -1000 + i)),
            original, reply,
          ], cursor: 'fixture-latest', relation: { isBlocked: false, canSendNormalMessage: true } } }
        }
        if (next.pathname === '/api/growth') return { status: 503, data: { message: '测试不需成长内容' } }
        return { data: {} }
      })
      await page.addScriptTag({ content: 'window.fetch=async(input,init)=>{const result=await window.__quoteApi(typeof input==="string"?input:input.url,init?.method??"GET",init?.body);return new Response(JSON.stringify(result.data),{status:result.status??200,headers:{"content-type":"application/json"}})}' })
      await page.addScriptTag({ content: bundle.js })
      await page.getByRole('button', { name: '打开活跃症窗口' }).click()
      await page.getByRole('tab', { name: '好友', exact: true }).click()
      await page.getByRole('button', { name: '打开与测试好友的聊天' }).click()
      const field = page.getByRole('textbox', { name: '私信内容' })
      const bubble = page.locator('[data-direct-message-id=pick-me] [data-direct-bubble]')
      await bubble.waitFor()
      await bubble.scrollIntoViewIfNeeded()
      const menu = page.getByRole('menu', { name: '消息操作' })
      if (touch) {
        await touchAt(page, bubble, true)
        assert.equal(await menu.count(), 0)
        await bubble.scrollIntoViewIfNeeded()
        await touchAt(page, bubble, false)
      } else {
        await bubble.click({ button: 'right' })
        await menu.waitFor()
        await field.click()
        await menu.waitFor({ state: 'detached' })
        await bubble.click({ button: 'right' })
        await menu.waitFor()
        await page.keyboard.press('ArrowDown')
        assert.equal(await menu.evaluate(el => el.ownerDocument.activeElement?.textContent), '复制')
        await page.keyboard.press('Escape')
        await menu.waitFor({ state: 'detached' })
        await bubble.focus()
        await page.keyboard.press('Shift+F10')
      }
      await menu.waitFor()
      await menu.getByRole('menuitem', { name: '引用回复' }).click()
      await menu.waitFor({ state: 'detached' })
      const preview = page.locator('.friend-chat-quote-draft')
      assert.match(await preview.innerText(), /测试好友[\s\S]*最近消息/)
      if (evidence) await page.screenshot({ path: join(evidence, engine.name() + '-' + viewport.width + '-composer-quote.png') })
      assert.equal(await field.evaluate(el => el.ownerDocument.activeElement === el), true)
      assert.equal(await field.evaluate(el => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))), true)
      await field.fill('确认引用')
      await page.getByRole('button', { name: '发送', exact: true }).click()
      await page.locator('.friend-dock-error').filter({ hasText: '测试网络失败' }).waitFor()
      assert.equal(received.length, 1)
      assert.equal(await preview.count(), 1)
      const failed = page.getByRole('button', { name: '确认引用' })
      await failed.click()
      await preview.waitFor({ state: 'detached' })
      assert.equal(received.length, 2)
      assert.deepEqual(received[1], received[0], 'retry retains both quote and idempotency IDs')
      assert.equal(received[0].quoteMessageId, 'pick-me')
      const old = page.getByRole('button', { name: '查看引用原消息' }).filter({ hasText: '历史摘录' })
      await old.click()
      await page.locator('[data-direct-message-id=old-message].is-quote-highlighted').waitFor()
      assert.equal(anchorReads, 1)
      assert.equal(await page.evaluate(() => window.scrollY), 0, 'anchor jump is confined to the chat list')
      recalled = true
      await page.evaluate(() => window.dispatchEvent(new CustomEvent('realtime:event', { detail: {
        changed: ['message'], conversationIds: ['thread'], recalledMessageIds: ['old-message'],
      } })))
      await page.locator('[data-direct-message-id=reply-to-old]').getByText('原消息已不可用').waitFor()
      assert.equal(await page.getByText('历史摘录').count(), 0)
      assert.equal(await page.getByText('历史原文，不在普通最近页').count(), 0)
      assert.equal(anchorReads, 1)
      await bubble.scrollIntoViewIfNeeded()
      if (touch) await touchAt(page, bubble, false)
      else await bubble.click({ button: 'right' })
      await menu.getByRole('menuitem', { name: '引用回复' }).click()
      await preview.waitFor()
      await page.getByRole('button', { name: '私信更多操作' }).click()
      await page.getByRole('menuitem', { name: '删除聊天记录' }).click()
      await page.getByRole('button', { name: '确认删除' }).click()
      await preview.waitFor({ state: 'detached' })
      assert.equal(cleared, true)
      assert.equal(await page.locator('[data-direct-message-id]').count(), 0)
      await context.close()
    } finally { await browser.close() }
  }
})
