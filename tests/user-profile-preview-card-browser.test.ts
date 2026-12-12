import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const ENTRY = `
  import { useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import { FriendProfileCard } from './components/FriendProfileCard'
  import { OverlayScrollBoundaries } from './components/layout/OverlayScrollBoundaries'
  function Fixture({ relation, blocked, self, count }) {
    const [open, setOpen] = useState(true)
    const friend = {
      id: self ? 'viewer' : 'target', uid: 11184, nickname: '🍇不是很短的昵称'.repeat(6), displayName: '长昵称',
      avatarUrl: null, bio: '这是一段公开简介。'.repeat(36), level: 2, levelName: '初入E院',
      relationshipStatus: blocked ? 'BLOCKED' : relation === 'MUTUAL' ? 'FRIEND' : 'NONE',
      quickRelation: blocked ? undefined : relation, ipRegion: '广东', profile: null,
      equippedBadges: Array.from({length: count}, (_, i) => ({ id: 'badge-' + i, position: i, name: '勋章 ' + (i + 1), rarity: '普通', imageUrl: null, effectType: 'NONE' }))
    }
    return <><OverlayScrollBoundaries/><main style={{minHeight:1600}}><input aria-label="通讯录搜索" defaultValue="原搜索词"/><button onClick={() => setOpen(true)}>资料</button></main>
      {open ? <FriendProfileCard viewerId="viewer" friend={friend} onClose={() => setOpen(false)} onNavigate={() => {}} onMessage={() => { window.__openedChat += 1 }} /> : null}</>
  }
  window.__openedChat = 0
  window.__calls = []
  window.__reject = false
  window.__waiting = null
  const oldFetch = window.fetch
  window.fetch = async (input, init) => {
    if (!String(input).includes('/api/friends/target/follow')) return oldFetch(input, init).catch(() => Response.json({}))
    window.__calls.push(init.method)
    if (window.__waiting) await window.__waiting
    if (window.__reject) return Response.json({ ok: false, message: '请稍后重试' }, { status: 403 })
    const followed = init.method === 'POST'
    return Response.json({ ok: true, followed, relation: followed ? window.__afterFollow : 'NONE', followDelta: followed ? 1 : -1 })
  }
  window.__mountCard = (props) => {
    window.__afterFollow = props.relation === 'FOLLOW_BACK' ? 'MUTUAL' : 'FOLLOWING'
    createRoot(document.getElementById('root')).render(<Fixture {...props}/>)
  }
`

for (const [name, browserType, width, dark] of [
  ['mobile', chromium, 320, false],
  ['webkit', webkit, 390, true],
  ['desktop', chromium, 1280, false],
] as const) test('profile preview V3: ' + name, { timeout: 75_000, skip: process.env.PROFILE_CARD_BROWSER_QA !== '1' }, async () => {
  const bundle = await buildFixtureBundle(ENTRY)
  const css = await productionCss()
  const browser = await browserType.launch()
  try {
    const context = await browser.newContext({ viewport: { width, height: 680 }, colorScheme: dark ? 'dark' : 'light' })
    await serveShell(context, css + '\n' + bundle.css)
    const page = await context.newPage()
    async function mount(relation: string, count = 0, self = false, blocked = false) {
      await page.goto('http://post-qa.test/')
      if (dark) await page.evaluate(() => { document.documentElement.classList.add('dark') })
      await page.addScriptTag({ content: bundle.js })
      await page.evaluate(props => (window as unknown as { __mountCard: (args: typeof props) => void }).__mountCard(props), { relation, count, self, blocked })
      await page.getByRole('dialog').waitFor()
    }
    await mount('NONE', 24)
    const card = page.getByRole('dialog')
    assert.equal(await card.getByText('非好友', { exact: true }).count(), 0)
    const measure = await card.evaluate(node => {
      const cardBounds = node.getBoundingClientRect()
      const heading = node.querySelector('h2')!.getBoundingClientRect()
      const avatar = node.querySelector('.friend-profile-card-avatar')!.getBoundingClientRect()
      const badgeRows = new Set([...node.querySelectorAll('.friend-profile-card-medals .user-display-badge')].map(node => Math.round(node.getBoundingClientRect().top)))
      return { card: cardBounds.x + cardBounds.width / 2, heading: heading.x + heading.width / 2, avatar: avatar.x + avatar.width / 2, rows: badgeRows.size, max: node.getBoundingClientRect().bottom, widths: [...node.querySelectorAll('footer .friend-profile-card-action')].map(el => el.getBoundingClientRect().width) }
    })
    assert.ok(Math.abs(measure.card - measure.heading) <= 1 && Math.abs(measure.avatar - measure.card) <= 1)
    assert.ok(measure.max <= 680)
    assert.ok(measure.rows <= 2)
    assert.ok(Math.abs(measure.widths[0] - measure.widths[1]) <= 1)
    assert.equal(await card.getByRole('button', { name: '展开其余 15 枚勋章' }).count(), 1)
    const output = process.env.PROFILE_CARD_QA_OUTPUT
    if (output) { await mkdir(output, { recursive: true }); await page.screenshot({ path: join(output, name + '-follow.png') }) }
    await card.getByRole('button', { name: '展开其余 15 枚勋章' }).click()
    assert.equal(await card.locator('.friend-profile-card-medals .user-display-badge').count(), 24)
    assert.ok(await card.getByRole('link', { name: '查看主页' }).isVisible())
    if (output) await page.screenshot({ path: join(output, name + '-expanded.png') })
    await card.getByRole('button', { name: '收起勋章' }).click()
    await page.evaluate(() => {
      const w = window as unknown as { __waiting: Promise<void>; __resume: () => void }
      w.__waiting = new Promise(resolve => { w.__resume = resolve })
    })
    await card.getByRole('button', { name: '+ 关注' }).click()
    assert.ok(await card.getByRole('button', { name: '+ 关注' }).isDisabled())
    assert.equal(await page.evaluate(() => (window as unknown as { __calls: string[] }).__calls.length), 1)
    await page.evaluate(() => (window as unknown as { __resume: () => void }).__resume())
    await card.getByRole('button', { name: '已关注' }).click()
    await card.getByRole('button', { name: '取消', exact: true }).click()
    assert.deepEqual(await page.evaluate(() => (window as unknown as { __calls: string[] }).__calls), ['POST'])
    await card.getByRole('button', { name: '已关注' }).click()
    await card.getByRole('button', { name: '取消关注' }).click()
    await card.getByRole('button', { name: '+ 关注' }).waitFor()
    await card.getByRole('button', { name: '关闭好友资料卡' }).click()
    assert.equal(await page.getByLabel('通讯录搜索').inputValue(), '原搜索词')
    await mount('NONE')
    await page.evaluate(() => { (window as unknown as { __reject: boolean }).__reject = true })
    await card.getByRole('button', { name: '+ 关注' }).click()
    await card.getByRole('alert').getByText('请稍后重试').waitFor()
    assert.equal(await card.getByRole('button', { name: '已关注' }).count(), 0)
    await mount('FOLLOW_BACK')
    if (output) await page.screenshot({ path: join(output, name + '-follow-back.png') })
    await card.getByRole('button', { name: '回关' }).click()
    await card.getByRole('button', { name: '发私信' }).click()
    assert.equal(await page.evaluate(() => (window as unknown as { __openedChat: number }).__openedChat), 1)
    if (output) await page.screenshot({ path: join(output, name + '-mutual.png') })
    await mount('NONE', 0, true)
    assert.equal(await card.locator('footer button').count(), 0)
    await mount('NONE', 0, false, true)
    assert.equal(await card.locator('footer button').count(), 0)
    assert.equal(await card.getByText('这是一段公开简介。', { exact: false }).count(), 0)
  } finally { await browser.close() }
})
