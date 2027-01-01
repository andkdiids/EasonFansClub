import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync } from 'node:fs'
import { chromium, type Browser, type Page } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

/**
 * FRIEND_RELATION_V3 browser acceptance: the real FriendDock chat surface must
 * render the four relation states (first message available / quota used /
 * mutual friend / blocked) with the correct notice and composer locking.
 */

const QA = process.env.FRIEND_RELATION_V3_BROWSER_QA === '1'

const FRIEND = {
  id: 'friend-1',
  uid: 20001,
  nickname: '林小满',
  displayName: '林小满',
  friendRemark: null,
  avatarUrl: '/img/avatar/p.png',
  bio: null,
  isOnline: false,
  lastActiveAt: new Date().toISOString(),
  createdAt: new Date().toISOString(),
  level: 7,
  levelName: '住院医师',
  profile: { displayName: '林小满', avatarUrl: '/img/avatar/p.png', bio: null },
  relationshipStatus: 'FRIEND',
  conversationId: 'conv-1',
  unreadCount: 0,
}

const ENTRY = `
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { FriendDock } from './components/FriendDock'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href)
  const path = url.pathname
  const method = (init && init.method) || 'GET'
  if (path === '/api/growth') return json({
    points: 120,
    todayEarned: 2,
    today: {
      dateKey: '2026-12-09', total: 1, completed: 0, coreTotal: 1, coreCompleted: 0,
      bonusTotal: 0, bonusCompleted: 0, listTotal: 1, listCompleted: 0, complete: false,
      items: [{ code: 'FORUM_COMMENT', title: '回复帖子', progress: 1, cap: 10, completed: false }],
    },
    week: { completedDays: 2, totalDays: 7, milestones: [] },
    passive: { items: [] },
    newLife: { total: 0, completedCount: 0, items: [] },
    rewardRules: [],
  })
  if (path === '/api/growth/refresh') return json({ message: 'fixture growth unavailable' }, 503)
  if (path.endsWith('/api/direct-conversations')) {
    if (method === 'GET') {
      return json({
        conversations: [{
          id: 'conv-1',
          lastMessageAt: new Date().toISOString(),
          pinnedAt: null,
          otherUser: { ...window.__friend, conversationId: 'conv-1' },
          latestMessage: { id: 'm0', content: '早', createdAt: new Date().toISOString(), senderId: window.__friend.id },
          unreadCount: 0,
        }],
        friendTotal: 1,
      })
    }
    return json({ conversation: { id: 'conv-1' } })
  }
  if (path.includes('/api/direct-conversations/conv-1/messages')) {
    return json({ messages: [], relation: window.__relation, cursor: '', beforeCursor: '', hasOlder: false })
  }
  return json({})
}

window.__mount = () => {
  const host = document.getElementById('root')
  host.innerHTML = ''
    createRoot(host).render(createElement(FriendDock, {
      currentUserId: 'me',
      unreadSummary: { notifications: 12, system: 0, replies: 0, likes: 0, wall: 0, feedbackReplies: 0, feedback: 0, friendRequests: 0, directMessages: 4, messages: 0, review: 0, total: 12 },
    }))
}
window.__ready = true
`

async function openChat(page: Page) {
  // 夹具里 FriendDock 可能已随会话列表自动展开；仅在收起时先点开关。
  if (!(await page.locator('[data-friend-dock-open="true"]').count())) {
    await page.getByRole('button', { name: '打开活跃症窗口' }).click()
  }
  const chatButton = page.getByRole('button', { name: '打开与林小满的聊天' })
  await chatButton.waitFor({ state: 'visible', timeout: 15000 })
  await chatButton.click()
  await page.locator('.friend-chat-relation-notice, textarea[aria-label="私信内容"]').first().waitFor({ state: 'visible', timeout: 15000 })
}

for (const width of [1280, 390, 360]) {
test(`FriendDock relation UI fixture at ${width}px`, { skip: !QA }, async () => {
  const browser: Browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width, height: 844 } })
    await serveShell(context, await productionCss())
    const page = await context.newPage()
    page.on('pageerror', (error) => console.error('[browser:pageerror]', error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') console.error('[browser:console]', message.text())
    })
    await page.goto('http://post-qa.test/')
    await page.addScriptTag({ content: (await buildFixtureBundle(ENTRY)).js })
    await page.waitForFunction('window.__ready === true', undefined, { timeout: 15000 })
    await page.evaluate((friend) => {
      (window as unknown as { __friend: unknown }).__friend = friend
    }, FRIEND)
    await page.evaluate(() => {
      (window as unknown as { __mount: () => void }).__mount()
    })

    // The floating entry defaults to 今天只做一件事. Keep the same unread
    // notification-center action on every main tab, excluding chat details.
    await page.getByRole('button', { name: '打开活跃症窗口' }).click()
    await page.locator('.growth-today-panel').getByText('回复帖子', { exact: true }).waitFor({ state: 'visible' })
    const header = page.locator('.friend-dock-header')
    const notificationLink = header.getByRole('link', { name: '通知中心，12条未读' })
    for (const tabName of ['今天只做一件事', '新生活', '通讯录', '好友']) {
      const tab = page.getByRole('tab', { name: tabName })
      if (tabName !== '今天只做一件事') await tab.click()
      assert.equal(await tab.getAttribute('aria-selected'), 'true')
      await notificationLink.waitFor({ state: 'visible' })
      assert.equal(await notificationLink.count(), 1)
      assert.equal(await notificationLink.getAttribute('href'), '/notifications')
      assert.equal(await notificationLink.locator('.friend-dock-notification-badge').textContent(), '12')
    }

    // 状态 A：单向关注、额度未使用 → 允许一条主动消息。
    await page.evaluate(() => {
      (window as unknown as { __relation: unknown }).__relation = {
        relation: 'FOLLOWING', isFollowing: true, isFollowedBy: false, isMutual: false,
        isBlocked: false, firstMessageUsed: false, canSendFirstMessage: true, canSendNormalMessage: false,
      }
    })
    await openChat(page)
    await page.getByText('你可以发送一条主动消息').waitFor({ timeout: 15000 })
    assert.equal(await header.getByRole('link', { name: /通知中心/ }).count(), 0)
    assert.equal(await page.locator('textarea[aria-label="私信内容"]').isDisabled(), false)

    // 状态 B：额度已使用 → 提示等待回复并锁定输入框。
    await page.getByRole('button', { name: '返回好友列表' }).click()
    await page.evaluate(() => {
      (window as unknown as { __relation: unknown }).__relation = {
        relation: 'FOLLOWING', isFollowing: true, isFollowedBy: false, isMutual: false,
        isBlocked: false, firstMessageUsed: true, canSendFirstMessage: false, canSendNormalMessage: false,
      }
    })
    await openChat(page)
    await page.getByText('等待对方回复后即可继续聊天。').waitFor({ timeout: 15000 })
    assert.equal(await page.locator('textarea[aria-label="私信内容"]').isDisabled(), true)

    // The recipient can reply without following back, and the follower can
    // continue after that reply even though the one opening quota is used.
    for (const relation of [
      { relation: 'FOLLOW_BACK', isFollowing: false, isFollowedBy: true, isMutual: false, isBlocked: false, firstMessageUsed: false, canSendFirstMessage: false, canSendNormalMessage: true },
      { relation: 'FOLLOWING', isFollowing: true, isFollowedBy: false, isMutual: false, isBlocked: false, firstMessageUsed: true, canSendFirstMessage: false, canSendNormalMessage: true },
    ]) {
      await page.getByRole('button', { name: '返回好友列表' }).click()
      await page.evaluate(value => { (window as unknown as { __relation: unknown }).__relation = value }, relation)
      await openChat(page)
      await page.locator('textarea[aria-label="私信内容"]').waitFor({ state: 'visible' })
      assert.equal(await page.locator('.friend-chat-relation-notice').count(), 0)
      assert.equal(await page.locator('textarea[aria-label="私信内容"]').isDisabled(), false)
    }
    // 状态 C：互相关注 → 正常输入。
    await page.getByRole('button', { name: '返回好友列表' }).click()
    await page.evaluate(() => {
      (window as unknown as { __relation: unknown }).__relation = {
        relation: 'MUTUAL', isFollowing: true, isFollowedBy: true, isMutual: true,
        isBlocked: false, firstMessageUsed: false, canSendFirstMessage: false, canSendNormalMessage: true,
      }
    })
    await openChat(page)
    assert.equal(await page.locator('.friend-chat-relation-notice').count(), 0)
    assert.equal(await page.locator('textarea[aria-label="私信内容"]').isDisabled(), false)

    // 状态 D：拉黑 → 明确限制提示且不可发送。
    await page.getByRole('button', { name: '返回好友列表' }).click()
    await page.evaluate(() => {
      (window as unknown as { __relation: unknown }).__relation = {
        relation: 'BLOCKED', isFollowing: false, isFollowedBy: false, isMutual: false,
        isBlocked: true, firstMessageUsed: false, canSendFirstMessage: false, canSendNormalMessage: false,
      }
    })
    await openChat(page)
    await page.getByText('关系限制，无法发送消息。').waitFor({ timeout: 15000 })
    assert.equal(await page.locator('textarea[aria-label="私信内容"]').isDisabled(), true)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth))
    if (process.env.FRIEND_V3_BROWSER_EVIDENCE) {
      mkdirSync(process.env.FRIEND_V3_BROWSER_EVIDENCE, { recursive: true })
      await page.screenshot({ path: process.env.FRIEND_V3_BROWSER_EVIDENCE + '/' + width + '-blocked.png', fullPage: true })
    }
    await page.getByRole('button', { name: '返回好友列表' }).click()
    await page.getByRole('tab', { name: '今天只做一件事' }).click()
    await context.route('http://post-qa.test/notifications', (route) => route.fulfill({ body: 'Notifications' }))
    await notificationLink.click()
    await page.waitForURL('http://post-qa.test/notifications')
  } finally {
    await browser.close()
  }
})

}
