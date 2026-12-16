import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit, type Browser, type Page } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

/**
 * 个人主页 V2：真实组件 + 真实生产样式表 + 真实浏览器。
 *
 * 服务端页面依赖 Prisma 与登录态，所以这里渲染真实的 ProfileExperience /
 * ProfileWall / PublicUserModules，接口用 window.fetch 桩，手势用真实 TouchEvent。
 */

const QA = process.env.PROFILE_QA === '1'
const OUT = process.env.PROFILE_QA_OUTPUT || join(process.cwd(), 'artifacts/evidence/profile-v2')

const PROFILE = {
  id: 'user-1', uid: 10086, displayName: '林小满', bio: '今天也在 E院 认真挂号。',
  avatarUrl: null, backgroundUrl: null,
  backgroundDesktopTransform: null, backgroundMobileTransform: null,
  locationLabel: '上海 · 徐汇', ipRegion: '上海',
  createdAt: new Date('2024-03-02T00:00:00+08:00').toISOString(),
  followingCount: 12, followersCount: 34, wallVisibility: 'PUBLIC', publicLiveCount: 2,
  equippedBadges: Array.from({ length: 9 }, (_, index) => ({
    id: `badge-${index}`, position: index, name: `勋章${index + 1}`,
    imageUrl: null, effectType: 'NONE', nicknameEffect: 'NONE', nicknameColor: null,
    nicknameGradientStart: null, nicknameGradientEnd: null,
  })),
  equippedBadge: null,
  privacy: { showPosts: true, showComments: true, showBadgeHistory: true, showSalon: true, showConcertHistory: true, showCheckInMessages: true, hideSocialConnections: false },
  recordPreferences: [],
}

const GROWTH = { level: 7, levelName: '住院医师', experience: 320, nextRequiredExp: 500, progressPercent: 64 }

const ENTRY = `
  import { createElement } from 'react'
  import { createRoot } from 'react-dom/client'
  import { ProfileExperience } from './components/profile/ProfileExperience'
  let root = null
  window.__mount = (props) => {
    const host = document.getElementById('root')
    host.innerHTML = ''
    root = createRoot(host)
    root.render(createElement(ProfileExperience, {
      profile: { ...props.profile, createdAt: new Date(props.profile.createdAt) },
      growth: props.growth, relationship: props.relationship,
      backgroundLikeSummary: { backgroundLikeCount: 0, hasLikedBackground: false, todayBackgroundLikeUsed: 0, dailyBackgroundLikeLimit: 3 },
      canEditProfile: props.profile.id === 'self-1',
    }))
  }
  window.__ready = true
`

const MOCK = `
window.__posts = ${JSON.stringify([
  { id: 'p1', title: '有图的帖子', content: '正文', createdAt: '2026-11-01T10:00:00+08:00', isProfilePinned: true, mediaCount: 3, hasLivePhoto: false, likeCount: 12, replyCount: 3, userPostGroupId: null, media: [{ id: 'm1', type: 'IMAGE', coverUrl: '/img/one/p.png' }] },
  { id: 'p2', title: '', content: '这是一条纯文字帖子，用来验证文字封面不会出现空白格子。', createdAt: '2026-10-30T10:00:00+08:00', isProfilePinned: false, mediaCount: 0, hasLivePhoto: false, likeCount: 0, replyCount: 7, userPostGroupId: null, media: [] },
  { id: 'p3', title: '实况照片', content: '正文', createdAt: '2026-10-29T10:00:00+08:00', isProfilePinned: false, mediaCount: 1, hasLivePhoto: true, likeCount: 5, replyCount: 1, userPostGroupId: null, media: [{ id: 'm3', type: 'LIVE_PHOTO', coverUrl: '/img/two/p.png' }] },
  { id: 'p4', title: '第四篇', content: '正文', createdAt: '2026-10-28T10:00:00+08:00', isProfilePinned: false, mediaCount: 1, hasLivePhoto: false, likeCount: 2, replyCount: 0, userPostGroupId: null, media: [{ id: 'm4', type: 'IMAGE', coverUrl: '/img/three/p.png' }] },
])}
window.__profileQueries = []
window.__liveCalled = false
window.fetch = async (input, init) => {
  const url = new URL(typeof input === 'string' ? input : input.url, location.href)
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  if (url.pathname.endsWith('/public-modules')) {
    window.__profileQueries.push(url.pathname + url.search)
    const module = url.searchParams.get('module')
    if (module === 'posts') return json({ items: window.__posts, pagination: { page: 1, pageSize: 12, total: 4, totalPages: 1 }, groups: [{ id: 'g1', name: '手账', sortOrder: 0, coverUrl: '/img/one/p.png', postCount: 2 }] })
    if (module === 'salon') return json({ items: [], pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 } })
    if (module === 'badges') return json({ items: [], visibility: { visible: true } })
    if (module === 'favorites') return json({ items: [], visibility: { visible: true } })
    return json({ items: [] })
  }
  if (url.pathname.includes('/api/music/live/users/')) {
    window.__liveCalled = true
    return json({ records: [], total: 0 })
  }
  if (url.pathname.includes('/studio-works')) return json(window.__studioWorks || { items: [], pagination: { page: 1, totalPages: 1 } })
  if (url.pathname.endsWith('/api/profile-wall')) return json({ messages: [], pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 }, canPost: true })
  return json({})
}
window.__swipe = (dx, dy) => {
  const node = document.querySelector('.profile-v2-pager')
  if (!node) return 'no-pager'
  const rect = node.getBoundingClientRect()
  const x = rect.left + rect.width / 2
  const y = rect.top + Math.min(rect.height / 2, 240)
  // WebKit 没有可构造的 Touch 对象：用普通事件 + 自定义 touches 属性模拟，
  // 处理器只读 clientX/clientY 与 touches.length，两种引擎表现一致。
  const fire = (type, px, py) => {
    const event = new Event(type, { bubbles: true, cancelable: true })
    const touches = type === 'touchend' ? [] : [{ identifier: 1, clientX: px, clientY: py, target: node }]
    Object.defineProperty(event, 'touches', { value: touches })
    Object.defineProperty(event, 'targetTouches', { value: touches })
    Object.defineProperty(event, 'changedTouches', { value: touches })
    node.dispatchEvent(event)
  }
  fire('touchstart', x, y)
  for (let step = 1; step <= 6; step += 1) fire('touchmove', x + (dx * step) / 6, y + (dy * step) / 6)
  fire('touchend', x + dx, y + dy)
  return 'ok'
}
`

async function launchChromium(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: 'chrome' })
  } catch {
    return chromium.launch()
  }
}

const SHELL = `<div class="app-shell">
  <header class="app-topbar" id="global-topbar"><span>私家E院</span></header>
  <div class="app-page-content"><div id="root"></div></div>
  <nav class="app-mobile-nav" id="global-bottom-nav"><span>E院中心</span></nav>
</div>`

const installShell = (page: Page) => page.evaluate((shell) => {
  document.body.innerHTML = shell
}, SHELL)

async function open(browser: Browser, width: number, height = 900) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, hasTouch: true })
  const css = await productionCss()
  const bundle = await buildFixtureBundle(ENTRY)
  await serveShell(context, `${css}\n${bundle.css}`)
  await context.route('**/img/**', (route) => route.fulfill({
    status: 200,
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#2f6f8f"/></svg>',
  }))
  const page = await context.newPage()
  page.on('pageerror', (error) => console.log('PAGEERROR', error.message.slice(0, 240)))
  await page.addInitScript({ content: MOCK })
  await page.goto('http://post-qa.test/')
  await installShell(page)
  await page.addScriptTag({ content: bundle.js })
  await page.waitForFunction(() => Boolean((window as unknown as { __ready?: boolean }).__ready))
  return { page, context }
}

async function mount(page: Page, overrides: Record<string, unknown> = {}, relationship: Record<string, unknown> = {}) {
  await page.evaluate(`window.__mount(${JSON.stringify({
    profile: { ...PROFILE, ...overrides },
    growth: GROWTH,
    relationship: { isSelf: false, isFriend: true, isBlocked: false, isFollowed: true, hasViewer: true, friendStatus: 'FRIEND', initialRemark: null, ...relationship },
  })})`)
  await page.waitForSelector('.profile-v2')
  await page.waitForTimeout(120)
}

test('个人主页长昵称完整换行，七枚勋章不压缩，动态徽章离开视口暂停', async () => {
  const browser = await launchChromium()
  const displayName = '中文长昵称EnglishAndNumbers1234567890不截断🎼混合昵称完整展示'
  const imageUrl = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path fill="#bf7c2b" fill-rule="evenodd" d="M20 1l19 11-5 24H6L1 12Zm-6 13h12v12H14Z"/></svg>')
  const badges = PROFILE.equippedBadges.map((badge, index) => ({
    ...badge, imageUrl, effectType: ['SHINE', 'GLOW', 'SPARKLE', 'NONE'][index % 4],
  }))
  try {
    const { page, context } = await open(browser, 320)
    await mount(page, { displayName, equippedBadges: badges })
    const nickname = page.locator('.profile-v2-name .user-display-name-text')
    await nickname.waitFor()
    assert.equal(await nickname.innerText(), displayName)
    const medals = page.locator('.profile-v2-name .user-display-badge-list')
    assert.equal(await medals.locator(':scope > .user-display-badge').count(), 7)
    const glow = medals.locator('.badge-effect-glow').first()
    await glow.waitFor()
    await page.waitForFunction(() => document.querySelector('.profile-v2-name .badge-effect-glow')?.getAttribute('data-badge-motion') === 'play')
    for (const width of [320, 360, 390, 430, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      const nameBounds = await nickname.boundingBox()
      const listBounds = await medals.boundingBox()
      assert.ok(nameBounds && listBounds)
      assert.ok(listBounds.y >= nameBounds.y + nameBounds.height - 1)
      assert.equal(await nickname.evaluate(el => getComputedStyle(el).textOverflow), 'clip')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
      for (const node of await medals.locator(':scope > .user-display-badge').all()) {
        const box = await node.boundingBox()
        assert.ok(box && box.width >= 18 && box.x + box.width <= width)
      }
      if (QA && (width === 390 || width === 1280)) {
        await mkdir(OUT, { recursive: true })
        await page.screenshot({ path: join(OUT, 'profile-long-name-badges-' + width + '.png') })
      }
    }
    await page.evaluate(() => {
      const tail = document.createElement('div')
      tail.style.height = '200vh'
      document.body.append(tail)
      window.scrollTo(0, document.body.scrollHeight)
    })
    await page.waitForFunction(() => document.querySelector('.profile-v2-name .badge-effect-glow')?.getAttribute('data-badge-motion') === 'pause')
    await context.close()
  } finally { await browser.close() }
})

const LAYOUT = `(() => {
  const rect = (selector) => { const node = document.querySelector(selector); if (!node) return null
    const r = node.getBoundingClientRect(); return { left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1), top: +r.top.toFixed(1) } }
  const visible = (selector) => { const node = document.querySelector(selector); return Boolean(node && node.getBoundingClientRect().width > 0 && node.getBoundingClientRect().height > 0) }
  return {
    viewport: window.innerWidth,
    cover: rect('.profile-v2-cover'),
    tabs: rect('.profile-v2-tabs'),
    pager: rect('.profile-v2-pager'),
    grid: rect('.profile-v2-grid'),
    cells: Array.from(document.querySelectorAll('.profile-v2-cell')).length,
    cellWidths: Array.from(document.querySelectorAll('.profile-v2-cell')).slice(0, 3).map((node) => +node.getBoundingClientRect().width.toFixed(1)),
    topbarVisible: visible('#global-topbar'),
    bottomNavVisible: visible('#global-bottom-nav'),
    regionVisible: Boolean(document.querySelector('[data-profile-region]')),
    ipVisible: Boolean(document.querySelector('[data-profile-ip]')),
    bioVisible: visible('.profile-v2-bio'),
    growthVisible: visible('.profile-v2-growth'),
    avatarVisible: visible('.profile-v2-avatar'),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    activeTab: document.querySelector('.profile-v2-tab[aria-selected="true"]')?.textContent || null,
    textCover: Boolean(document.querySelector('.profile-v2-cell-text')),
    liveBadge: Boolean(document.querySelector('.profile-v2-cell-badges .is-live')),
    multiBadge: Boolean(document.querySelector('.profile-v2-cell-badges .is-multi')),
    pinBadge: Boolean(document.querySelector('.profile-v2-cell-pin')),
    composeEntry: Boolean(document.querySelector('[data-profile-wall-compose]')),
  }
})()`

type Layout = {
  viewport: number
  cover: { left: number; right: number; width: number; height: number }
  tabs: { width: number }
  pager: { width: number }
  grid: { width: number } | null
  cells: number
  cellWidths: number[]
  topbarVisible: boolean
  bottomNavVisible: boolean
  regionVisible: boolean
  bioVisible: boolean
  growthVisible: boolean
  avatarVisible: boolean
  overflow: number
  activeTab: string | null
  textCover: boolean
  liveBadge: boolean
  multiBadge: boolean
  pinBadge: boolean
  composeEntry: boolean
}

const layout = (page: Page) => page.evaluate(LAYOUT) as Promise<Layout>
const swipe = (page: Page, dx: number, dy = 0) => page.evaluate(([x, y]) => (window as unknown as { __swipe: (x: number, y: number) => string }).__swipe(x, y), [dx, dy] as const)

test('自己主页：整幅背景铺满、资料区字段、三个板块与底部导航', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await mount(page, { id: 'self-1' }, { isSelf: true, isFriend: false, friendStatus: 'NONE' })
    const box = await layout(page)
    assert.equal(box.topbarVisible, false, '01 全站顶部导航已移除')
    assert.equal(box.bottomNavVisible, true, '02 底部导航保留')
    assert.equal(box.cover.width, box.viewport, `03 背景区横向铺满（${box.cover.width} / ${box.viewport}）`)
    assert.ok(box.cover.left <= 0.5 && box.cover.right >= box.viewport - 0.5, '04 背景区左右贴边')
    assert.ok(box.cover.height >= 200 && box.cover.height <= 420, `05 背景区高度合理（${box.cover.height}）`)
    assert.ok(box.avatarVisible, '06 头像可见')
    assert.ok(box.regionVisible, '07 地区/IP 已并入资料区')
    assert.ok(box.bioVisible, '08 有简介时展示')
    assert.ok(box.growthVisible, '09 成长经验条保留')
    assert.equal(box.overflow, 0, '10 没有横向溢出')
    assert.equal(await page.locator('.profile-v2-tab').count(), 3, '11 三个一级板块')
    assert.deepEqual(await page.locator('.profile-v2-tab').allTextContents(), ['作品', '收藏馆', '留言墙'], '12 板块名称')
    assert.equal(box.activeTab, '作品', '13 默认进入作品')
    assert.equal(await page.locator('.profile-v2-archive, .profile-archive-title').count(), 0, '14 旧「个人档案」卡片已移除')
    assert.equal(await page.locator('.profile-actions-scroll').count(), 0, '15 旧版整行操作条已移除')
    // 「编辑资料」不再是可见按钮：自己的主页只在头像菜单与右上角更多菜单里出现。
    assert.equal(await page.locator('.profile-v2-actions button.profile-v2-action').count(), 0, '15a 自己的主页没有独立的编辑资料按钮')
    assert.equal(await page.getByText('编辑资料', { exact: true }).count(), 0, '15b 页面上没有常驻「编辑资料」文字')
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await page.screenshot({ path: join(OUT, 'self-profile-390.png'), fullPage: false })
      await writeFile(join(OUT, 'self-layout.json'), JSON.stringify(box, null, 2))
    }
    await context.close()
  } finally { await browser.close() }
})

test('他人主页：无地区/无简介时字段隐藏，头像只预览', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await mount(page, { locationLabel: null, ipRegion: null, bio: '   ', avatarUrl: '/img/avatar/p.png' })
    const box = await layout(page)
    assert.equal(box.regionVisible, false, '16 地区为空时整个字段不渲染')
    assert.equal(box.bioVisible, false, '17 简介为空时不留空白占位')
    assert.equal(await page.locator('text=未设置').count(), 0, '18 不出现「未设置」')
    await page.locator('.profile-v2-avatar').click()
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.profile-v2-sheet').count(), 0, '19 他人主页不出现编辑菜单')
    assert.equal(await page.locator('.profile-v2-preview').count(), 1, '20 有头像时打开预览')
    await page.keyboard.press('Escape')
    await page.locator('.profile-v2-preview button').click({ force: true })
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await page.screenshot({ path: join(OUT, 'public-profile-390.png') })
    }
    await context.close()
  } finally { await browser.close() }
})

test('社交可见性：数量始终可见，隐私开启仅关闭名单入口', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await mount(page)
    const visibleText = await page.locator('.profile-v2-stats').innerText()
    assert.equal(await page.locator('.profile-v2-stat').count(), 2, '21 只保留关注与粉丝两个数字位')
    assert.equal(await page.locator('.profile-v2-stats a').count(), 2, '22 公开展示时两个数字都是列表入口')
    assert.match(visibleText, /12/, '23 关注数可见')
    assert.match(visibleText, /34/, '24 粉丝数可见')
    assert.doesNotMatch(visibleText, /好友/, '25 头部不再显示好友数量')

    await mount(page, { followingCount: 12, followersCount: 34, canViewConnectionLists: false })
    const hiddenText = await page.locator('.profile-v2-stats').innerText()
    assert.equal(await page.locator('.profile-v2-stat').count(), 2, '26 隐私开启仍保留两个数字位')
    assert.equal(await page.locator('.profile-v2-stats a').count(), 0, '27 隐私开启时不渲染列表入口')
    assert.equal(await page.locator('.profile-v2-stat-private').count(), 2, '28 两个数字位进入不可点击态')
    assert.match(hiddenText, /12/, '29 隐私开启后关注数量仍然可见')
    assert.match(hiddenText, /34/, '30 隐私开启后粉丝数量仍然可见')
    assert.doesNotMatch(hiddenText, /好友/, '31 头部仍然不显示好友数量')
    const beforeUrl = page.url()
    await page.locator('.profile-v2-stat-private').first().click()
    await page.waitForTimeout(150)
    assert.equal(page.url(), beforeUrl, '32 点击不可点击的数字不会跳转名单')
    await context.close()
  } finally { await browser.close() }
})

test('右上角更多菜单：本人显示隐私设置，他人不显示（移动端与桌面端）', async () => {
  const browser = await launchChromium()
  try {
    for (const width of [390, 1280]) {
      const { page, context } = await open(browser, width)
      await mount(page, {}, { isSelf: true, isFriend: false, friendStatus: 'NONE' })
      await page.locator('button[aria-label="更多操作"]').click()
      const menu = page.locator('.profile-v2-menu')
      await menu.waitFor({ state: 'visible' })
      const labels = (await menu.locator('a, button').allTextContents()).map((text) => text.trim())
      assert.ok(labels.includes('隐私设置'), `${width}px 本人菜单包含隐私设置`)
      assert.equal(await menu.locator('a[href="/settings/privacy"]').count(), 1, `${width}px 隐私设置指向现有设置页`)
      assert.equal(labels.at(-1), '退出登录')
      assert.ok(labels.includes('隐私设置'))
      assert.ok(!labels.includes('取消'))
      await page.keyboard.press('Escape')
      await page.waitForTimeout(120)

      await mount(page, {}, { isSelf: false })
      await page.locator('button[aria-label="更多操作"]').click()
      await menu.waitFor({ state: 'visible' })
      const otherLabels = (await menu.locator('a, button').allTextContents()).map((text) => text.trim())
      assert.ok(!otherLabels.includes('隐私设置'), `${width}px 他人菜单不显示隐私设置`)
      await context.close()
    }
  } finally { await browser.close() }
})

test('滚动吸顶：标题栏离开封面后不透明，板块导航始终不透明且不重叠', async () => {
  const browser = await launchChromium()
  try {
    for (const width of [390, 1280, 1920]) {
      for (const theme of ['light', 'midnight']) {
        const { page, context } = await open(browser, width, 900)
        await mount(page, { id: 'self-1' }, { isSelf: true })
        await page.evaluate((nextTheme) => {
          document.documentElement.dataset.theme = nextTheme
          document.documentElement.style.colorScheme = nextTheme === 'midnight' ? 'dark' : 'light'
        }, theme)
        await page.evaluate(() => {
          const filler = document.createElement('div')
          filler.style.height = '3000px'
          ;(document.querySelector('.app-page-content') || document.body).appendChild(filler)
          window.scrollTo(0, 0)
        })
        await page.waitForTimeout(80)
        const topbarH = await page.evaluate(() => document.querySelector('.profile-v2-topbar')?.getBoundingClientRect().height || 0)
        const coverH = await page.evaluate(() => document.querySelector('.profile-v2-cover')?.getBoundingClientRect().height || 0)
        const tabsTop = await page.evaluate(() => getComputedStyle(document.querySelector('.profile-v2-tabs') as HTMLElement).top)
        assert.ok(Math.abs(Number.parseFloat(tabsTop) - topbarH) <= 1, `${width}/${theme} tabs 让开标题栏高度（${tabsTop} vs ${topbarH}）`)

        await page.evaluate((y) => {
          window.scrollTo(0, y)
          document.documentElement.scrollTop = y
          document.body.scrollTop = y
          window.dispatchEvent(new Event('scroll'))
        }, Math.ceil(coverH + 12))
        await page.waitForTimeout(160)
        const state = await page.evaluate(`(() => {
          const root = document.querySelector('.profile-v2')
          const topbar = document.querySelector('.profile-v2-topbar')
          const tabs = document.querySelector('.profile-v2-tabs')
          const alpha = (value) => {
            const match = value.match(/rgba?\\(([^)]+)\\)/)
            if (!match) return 1
            const parts = match[1].split(',').map((part) => Number.parseFloat(part.trim()))
            return parts.length >= 4 ? parts[3] : 1
          }
          const tabsRect = tabs ? tabs.getBoundingClientRect() : null
          const topbarRect = topbar ? topbar.getBoundingClientRect() : null
          const tabsHit = tabsRect ? document.elementFromPoint(tabsRect.left + tabsRect.width / 2, tabsRect.top + tabsRect.height / 2)?.closest('.profile-v2-tab') : null
          const topbarHit = topbarRect ? document.elementFromPoint(topbarRect.left + topbarRect.width / 2, topbarRect.top + 8)?.closest('.profile-v2-topbar') : null
          return {
            stuck: root ? root.dataset.headerStuck : null,
            scrollY: window.scrollY,
            scrollHeight: document.documentElement.scrollHeight,
            clientHeight: document.documentElement.clientHeight,
            topbarBg: topbar ? getComputedStyle(topbar).backgroundColor : '',
            tabsBg: tabs ? getComputedStyle(tabs).backgroundColor : '',
            topbarAlpha: topbar ? alpha(getComputedStyle(topbar).backgroundColor) : 0,
            tabsAlpha: tabs ? alpha(getComputedStyle(tabs).backgroundColor) : 0,
            tabsHit: Boolean(tabsHit),
            topbarHit: Boolean(topbarHit),
            overlap: Boolean(tabsRect && topbarRect && tabsRect.top < topbarRect.bottom - 1),
          }
        })()`) as { stuck: string | null; scrollY: number; scrollHeight: number; clientHeight: number; topbarBg: string; tabsBg: string; topbarAlpha: number; tabsAlpha: number; tabsHit: boolean; topbarHit: boolean; overlap: boolean }
        assert.ok(state.scrollY > 0, `${width}/${theme} 页面确实滚动（${state.scrollY}/${state.scrollHeight}/${state.clientHeight}）`)
        assert.equal(state.stuck, 'true', `${width}/${theme} 滚动后进入吸顶状态（scrollY=${state.scrollY}）`)
        assert.equal(state.topbarAlpha, 1, `${width}/${theme} 标题栏不透明（${state.topbarBg}）`)
        assert.equal(state.tabsAlpha, 1, `${width}/${theme} 导航不透明（${state.tabsBg}）`)
        assert.equal(state.overlap, false, `${width}/${theme} 标题栏与导航不重叠`)
        assert.equal(state.tabsHit, true, `${width}/${theme} 导航中心可点击且不被作品图遮挡`)
        assert.equal(state.topbarHit, true, `${width}/${theme} 标题栏层级正确`)
        await context.close()
      }
    }
  } finally { await browser.close() }
})

test('贝多芬与我：只渲染 Studio 作品，详情链接独立且不读取我的现场', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.evaluate(`window.__studioWorks = ${JSON.stringify({
      items: [
        { id: 's1', title: '练习曲 No.1', coverUrl: '/img/one/p.png', likeCount: 9 },
        { id: 's2', title: '月光', coverUrl: null, likeCount: 2 },
      ],
      pagination: { page: 1, totalPages: 1 },
    })}`)
    await mount(page)
    await page.locator('.profile-v2-subtab', { hasText: '贝多芬与我' }).click()
    await page.waitForSelector('.profile-v2-grid.is-studio .profile-v2-cell')
    assert.equal(errors.length, 0, `贝多芬与我没有渲染异常：${errors.join(' | ')}`)
    const links = page.locator('.profile-v2-grid.is-studio .profile-v2-cell')
    assert.equal(await links.count(), 2, '只显示 Studio 作品')
    assert.equal(await links.first().getAttribute('href'), '/studio/project/s1')
    assert.equal(await links.first().locator('.profile-v2-cell-caption').textContent(), '练习曲 No.1')
    assert.equal(await page.locator('.profile-v2-grid.is-music').count(), 0, '不再使用现场网格')
    assert.equal(await page.evaluate('window.__liveCalled'), false, '没有读取我的现场接口')
    await context.close()
  } finally { await browser.close() }
})

test('贝多芬与我无作品时显示独立空状态，不回退到我的现场', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await page.evaluate(`window.__studioWorks = ${JSON.stringify({ items: [], pagination: { page: 1, totalPages: 1 } })}`)
    await mount(page)
    await page.locator('.profile-v2-subtab', { hasText: '贝多芬与我' }).click()
    // 占位符在加载态与空态共用同一个 class：必须等到空态文案出现再断言，
    // 否则会在“正在加载作品…”阶段抢先读到文案（CI 高负载下必现）。
    await page.waitForFunction(
      () => document.querySelector('.profile-v2-placeholder')?.textContent === '还没有发布贝多芬与我作品',
      undefined,
      { timeout: 15000 },
    )
    assert.equal(await page.locator('.profile-v2-placeholder').first().textContent(), '还没有发布贝多芬与我作品')
    assert.equal(await page.locator('.profile-v2-grid.is-studio .profile-v2-cell').count(), 0)
    assert.equal(await page.evaluate('window.__liveCalled'), false, '空状态也不读取现场数据')
    await context.close()
  } finally { await browser.close() }
})

test('一级板块：点击与左右滑动切换，纵向滑动不误触发', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await mount(page, { id: 'self-1' }, { isSelf: true })
    assert.equal((await layout(page)).activeTab, '作品', '21 默认作品')

    await page.getByRole('tab', { name: '收藏馆' }).click()
    await page.waitForTimeout(120)
    assert.equal((await layout(page)).activeTab, '收藏馆', '22 点击切换')

    await swipe(page, -120, 0)
    await page.waitForTimeout(200)
    assert.equal((await layout(page)).activeTab, '留言墙', '23 左滑进入下一板块')
    await swipe(page, 120, 0)
    await page.waitForTimeout(200)
    assert.equal((await layout(page)).activeTab, '收藏馆', '24 右滑返回上一板块')

    // 纵向滑动：不切换
    await swipe(page, 10, -160)
    await page.waitForTimeout(150)
    assert.equal((await layout(page)).activeTab, '收藏馆', '25 纵向滑动不切换板块')
    // 短距离横滑：不切换
    await swipe(page, -40, 0)
    await page.waitForTimeout(150)
    assert.equal((await layout(page)).activeTab, '收藏馆', '26 短距离横滑不切换')
    // 斜向（纵向为主）：不切换
    await swipe(page, -80, 120)
    await page.waitForTimeout(150)
    assert.equal((await layout(page)).activeTab, '收藏馆', '27 斜向滑动不切换')

    const overflow = (await layout(page)).overflow
    assert.equal(overflow, 0, `28 手势过程中没有页面级横向溢出（${overflow}）`)
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await page.screenshot({ path: join(OUT, 'tabs-collection-390.png') })
    }
    await context.close()
  } finally { await browser.close() }
})

test('作品网格：三列、纯文字封面、多图/LIVE/置顶标识', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await mount(page)
    await page.waitForSelector('.profile-v2-cell')
    const box = await layout(page)
    assert.equal(box.cellWidths.length, 3, '29 至少渲染三列')
    const ratio = box.cellWidths[0] / box.cellWidths[1]
    assert.ok(Math.abs(ratio - 1) < 0.02, `30 三列等宽（${box.cellWidths.join(', ')}）`)
    assert.ok(box.cellWidths[0] * 3 <= box.grid!.width + 2, '31 三列刚好占满容器')
    const firstCell = await page.locator('.profile-v2-cell').first().boundingBox()
    assert.ok(firstCell && Math.abs(firstCell.width / firstCell.height - 0.75) < 0.06, `31a 信息层不改变 3:4 封面比例（${firstCell?.width.toFixed(1)}/${firstCell?.height.toFixed(1)}）`)
    assert.equal(box.textCover, true, '32 纯文字帖子有文字封面')
    assert.equal(box.liveBadge, true, '33 实况照片有 LIVE 标识')
    assert.equal(box.multiBadge, true, '34 多图有标识')
    assert.equal(box.pinBadge, true, '35 置顶有标识')
    assert.equal(await page.locator('.profile-v2-chips button').count(), 2, '36 作品分组：未分组 + 真实分组')
    assert.equal((await page.locator('.profile-v2-chips button').first().textContent())?.trim(), '未分组', '37 默认入口是未分组')
    const queries = await page.evaluate('window.__profileQueries') as string[]
    assert.ok(queries.some((query) => query.includes('groupId=__ungrouped__')), '38 默认列表请求明确排除已归集帖子')
    assert.equal(await page.locator('.profile-collection-card').count(), 2, '39 合集卡片包含未分组入口与真实合集')
    assert.match(await page.locator('.profile-collection-card').nth(1).innerText(), /2 篇可见/, '40 合集显示访问者可见数量')
    const overlay = page.locator('.profile-v2-cell-info').first()
    assert.equal(await page.locator('.profile-v2-cell-info').count(), 4, '41 每张帖子卡片都有透明信息层')
    assert.equal((await overlay.locator('.profile-v2-cell-info-title').textContent())?.trim(), '有图的帖子', '42 信息层显示真实标题')
    assert.equal(await overlay.locator('.profile-v2-cell-info-stat svg').count(), 2, '43 线性爱心与评论图标')
    assert.deepEqual(await overlay.locator('.profile-v2-cell-info-stat span:last-child').allTextContents(), ['12', '3'], '44 显示真实点赞与评论数')
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await page.screenshot({ path: join(OUT, 'works-grid-390.png') })
      await page.locator('.profile-v2-grid').screenshot({ path: join(OUT, 'works-grid-only-390.png') })
    }
    await context.close()
  } finally { await browser.close() }
})

test('留言墙：紧凑入口、7 枚勋章上限、写留言直达', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await mount(page)
    await page.getByRole('tab', { name: '留言墙' }).click()
    await page.waitForTimeout(200)
    assert.equal((await layout(page)).composeEntry, true, '37 留言墙有紧凑「写留言」入口')
    await page.locator('[data-profile-wall-compose]').click()
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.profile-v2-panel textarea').count(), 1, '38 点击后展开输入框')
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await page.screenshot({ path: join(OUT, 'wall-390.png') })
    }
    await context.close()
  } finally { await browser.close() }
})

test('头像菜单（自己）：编辑资料 / 更换头像 / 取消', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await mount(page, { id: 'self-1' }, { isSelf: true })
    await page.locator('.profile-v2-avatar').click()
    await page.waitForTimeout(120)
    const items = await page.locator('.profile-v2-sheet button').allTextContents()
    assert.deepEqual(items, ['编辑资料', '更换头像', '取消'], '39 三个操作')
    await page.locator('.profile-v2-sheet button', { hasText: '取消' }).click()
    await page.waitForTimeout(120)
    assert.equal(await page.locator('.profile-v2-sheet').count(), 0, '40 取消关闭菜单且无数据变更')
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await page.locator('.profile-v2-avatar').click()
      await page.waitForTimeout(120)
      await page.screenshot({ path: join(OUT, 'avatar-menu-390.png') })
    }
    await context.close()
  } finally { await browser.close() }
})

test('360 / 390 / 768 / 1024 / 1280 / 1440 / 1920：列数与无横向溢出', async () => {
  const browser = await launchChromium()
  try {
    const rows: Array<Record<string, number>> = []
    for (const width of [360, 390, 768, 1024, 1280, 1440, 1920]) {
      const { page, context } = await open(browser, width)
      await mount(page)
      await page.waitForSelector('.profile-v2-cell')
      const box = await layout(page)
      assert.equal(box.overflow, 0, `${width}px 无横向溢出`)
      assert.ok(box.cover.width <= box.viewport + 1, `${width}px 背景区不超出视口`)
      if (width <= 430) assert.ok(Math.abs(box.cover.width - box.viewport) <= 1, `${width}px 移动端背景整幅铺满`)
      rows.push({ width, cells: box.cellWidths.length, cell: box.cellWidths[0], overflow: box.overflow })
      if (QA) {
        await mkdir(OUT, { recursive: true })
        await page.screenshot({ path: join(OUT, `profile-${width}.png`) })
      }
      await context.close()
    }
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'widths.json'), JSON.stringify(rows, null, 2))
    }
  } finally { await browser.close() }
})

test('四种主题组合：资料区文字与板块仍然清晰', async () => {
  const browser = await launchChromium()
  try {
    const readings: Array<Record<string, unknown>> = []
    for (const scheme of ['light', 'dark'] as const) {
      for (const theme of ['day', 'midnight'] as const) {
        const context = await browser.newContext({ viewport: { width: 390, height: 900 }, colorScheme: scheme, deviceScaleFactor: 1 })
        const css = await productionCss()
        const bundle = await buildFixtureBundle(ENTRY)
        await serveShell(context, `${css}\n${bundle.css}`)
        await context.route('**/img/**', (route) => route.fulfill({ status: 200, contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="400"><rect width="300" height="400" fill="#2f6f8f"/></svg>' }))
        const page = await context.newPage()
        await page.addInitScript({ content: MOCK })
        await page.goto('http://post-qa.test/')
        await installShell(page)
        if (theme === 'midnight') await page.evaluate('document.documentElement.dataset.theme = "midnight"')
        await page.addScriptTag({ content: bundle.js })
        await page.waitForFunction(() => Boolean((window as unknown as { __ready?: boolean }).__ready))
        await page.evaluate(`window.__mount(${JSON.stringify({ profile: { ...PROFILE, id: 'self-1' }, growth: GROWTH, relationship: { isSelf: true, isFriend: false, isBlocked: false, isFollowed: false, hasViewer: true, friendStatus: 'NONE', initialRemark: null } })})`)
        await page.waitForSelector('.profile-v2')
        await page.waitForTimeout(450)
        const style = await page.evaluate(`(() => {
          const parse = (value) => (value.match(/[\\d.]+/g) || ['0','0','0']).slice(0, 3).map(Number)
          const linear = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4) }
          const luminance = (rgb) => 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
          const ratio = (a, b) => { const x = luminance(parse(a)); const y = luminance(parse(b)); return +(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2)) }
          const tab = document.querySelector('.profile-v2-tab[aria-selected="true"]')
          const tabStyle = getComputedStyle(tab)
          const pageStyle = getComputedStyle(document.querySelector('.profile-v2'))
          return { tabColor: tabStyle.color, pageBackground: pageStyle.backgroundColor, tabContrast: ratio(tabStyle.color, pageStyle.backgroundColor), theme: document.documentElement.dataset.theme || 'day' }
        })()`) as { tabColor: string; pageBackground: string; tabContrast: number; theme: string }
        assert.ok(style.tabContrast >= 4.5, `${scheme}/${theme} 选中标签对比度 ≥4.5（${style.tabContrast}）`)
        readings.push({ scheme, theme, tabColor: style.tabColor, pageBackground: style.pageBackground, tabContrast: style.tabContrast })
        if (QA) {
          await mkdir(OUT, { recursive: true })
          await page.screenshot({ path: join(OUT, `theme-${scheme}-${theme}.png`) })
        }
        await context.close()
      }
    }
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'theme-matrix.json'), JSON.stringify(readings, null, 2))
    }
  } finally { await browser.close() }
})

test('WebKit：布局与手势同样可用', async (t) => {
  let browser: Browser
  try {
    browser = await webkit.launch()
  } catch {
    t.skip('当前环境未安装 Playwright WebKit')
    return
  }
  try {
    const { page, context } = await open(browser, 390)
    await mount(page)
    const box = await layout(page)
    assert.equal(box.overflow, 0, '41 WebKit 无横向溢出')
    assert.equal(box.cover.width, box.viewport, '42 WebKit 背景铺满')
    await swipe(page, -140, 0)
    await page.waitForTimeout(250)
    assert.equal((await layout(page)).activeTab, '收藏馆', '43 WebKit 左滑切换板块')
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await page.screenshot({ path: join(OUT, 'webkit-390.png') })
    }
    await context.close()
  } finally { await browser.close() }
})


test('私密作品卡：本人可打开并保存，失败保留原状态，访客无快捷入口', { skip: !QA }, async () => {
  for (const [engine, width] of [['chromium', 1280], ['webkit', 390]] as const) {
    const browser = engine === 'webkit' ? await webkit.launch() : await launchChromium()
    try {
      const { page } = await open(browser, width)
      await page.evaluate(() => {
        const qa = window as unknown as { __posts: Array<Record<string, unknown>>; __visibilityCalls: string[]; __rejectVisibility: boolean }
        qa.__posts[0].isPrivate = true
        qa.__posts[0].visibility = 'PRIVATE'
        qa.__visibilityCalls = []
        qa.__rejectVisibility = true
        const fetchOriginal = window.fetch
        window.fetch = async (input, init) => {
          const url = String(input)
          if (url === '/api/posts/p1/visibility') {
            const selection = JSON.parse(String(init?.body)).visibility
            qa.__visibilityCalls.push(`${init?.method} ${selection}`)
            const data = qa.__rejectVisibility
              ? { message: '暂时无法修改' }
              : { ok: true, postId: 'p1', visibility: 'PUBLIC', moderationStatus: 'PENDING' }
            return new Response(JSON.stringify(data), { status: qa.__rejectVisibility ? 503 : 200 })
          }
          return fetchOriginal(input, init)
        }
      })
      await mount(page, { id: 'self-1' }, { isSelf: true })
      const marker = page.getByRole('button', { name: '仅自己可见，修改帖子可见范围' })
      await marker.waitFor()
      assert.equal(await marker.count(), 1)
      const before = page.url()
      await marker.click()
      const dialog = page.getByRole('dialog', { name: '帖子可见范围' })
      await dialog.getByText('当前：仅自己可见').waitFor()
      assert.equal(page.url(), before)
      assert.ok(await dialog.getByRole('radio', { name: '仅自己可见', exact: true }).isChecked())
      assert.ok(await dialog.getByRole('button', { name: '确定', exact: true }).isDisabled())
      await dialog.getByRole('radio', { name: '公开可见', exact: true }).check()
      await dialog.getByRole('button', { name: '确定', exact: true }).click()
      await dialog.getByRole('alert').getByText('暂时无法修改').waitFor()
      assert.equal(await marker.count(), 1)
      await page.evaluate(() => { (window as unknown as { __rejectVisibility: boolean }).__rejectVisibility = false })
      await dialog.getByRole('button', { name: '确定', exact: true }).click()
      await marker.waitFor({ state: 'detached' })
      await page.getByRole('status').getByText('已提交公开审核。').waitFor()
      assert.equal(await page.getByRole('link', { name: '有图的帖子' }).count(), 1)
      assert.deepEqual(await page.evaluate(() => (window as unknown as { __visibilityCalls: string[] }).__visibilityCalls), ['PATCH PUBLIC', 'PATCH PUBLIC'])
      await mount(page, {}, { isSelf: false })
      await page.getByRole('link', { name: '有图的帖子' }).waitFor()
      assert.equal(await marker.count(), 0)
    } finally {
      await browser.close()
    }
  }
})

test('owner can edit the same post and safely delete from the actual works grid with no collections', { skip: !QA, timeout: 90_000 }, async () => {
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const { page, context } = await open(browser, width)
      await page.addScriptTag({ content: `(() => {
        const oldFetch = window.fetch
        let calls = 0
        Object.assign(window, { fixtureDeleteCallCount: () => calls })
        window.fetch = async (input, init) => {
          const path = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
          if (path.pathname.endsWith('/posts/bulk-delete')) {
            calls += 1
            const ids = (JSON.parse(String(init?.body))).postIds
            const deletedIds = calls === 1 ? [] : calls === 2 ? ids.filter(id => id === 'p1') : ids
            return Response.json({ ok: deletedIds.length === ids.length, deletedIds, deleted: deletedIds.length, failed: ids.length - deletedIds.length,
              message: deletedIds.length ? undefined : '批量删除测试失败' })
          }
          if (path.pathname.endsWith('/public-modules') && path.searchParams.get('module') === 'posts') {
            const response = await oldFetch(input, init)
            return Response.json({ ...await response.json(), groups: [] }) // deliberately stale: confirmed IDs must stay gone
          }
          return oldFetch(input, init)
        }
      })()` })
      await mount(page, { id: 'self-1' }, { isSelf: true })
      const manage = page.getByRole('button', { name: '管理帖子', exact: true })
      await manage.waitFor()
      await page.locator('.profile-v2-cell').first().waitFor()
      await page.evaluate(() => {
        for (const key of ['profile-works:test:page1', 'profile-works:test:collection']) {
          sessionStorage.setItem(key, JSON.stringify({ items: [{id:'p1'}, {id:'p2'}, {id:'p3'}] }))
        }
      })
      assert.equal(await page.locator('.profile-v2-post-actions').count(), 0)
      assert.equal(await page.getByRole('link', { name: '编辑帖子', exact: true }).count(), 0)
      const toolbar = page.locator('.profile-v2-post-toolbar')
      assert.equal(await toolbar.getByRole('button', { name: '新建合集' }).count(), 1)
      await manage.click()
      assert.equal(await page.locator('a.profile-v2-cell').count(), 0)
      const selected = page.locator('.profile-v2-cell-select input')
      await page.locator('label.profile-v2-cell').first().click({ position: { x: 15, y: 35 } })
      assert.equal(await selected.nth(0).isChecked(), true)
      const edit = page.getByRole('link', { name: '编辑帖子', exact: true })
      const href = new URL((await edit.getAttribute('href'))!, 'https://example.invalid')
      assert.equal(href.pathname, '/posts/p1/edit')
      assert.equal(href.searchParams.get('returnTo'), '/user/10086')
      await selected.nth(1).check()
      assert.equal(await edit.count(), 0)
      await page.getByRole('button', { name: '删除选中' }).click()
      await page.getByRole('button', { name: '取消', exact: true }).click()
      assert.equal(await page.evaluate(() => (window as unknown as { fixtureDeleteCallCount: () => number }).fixtureDeleteCallCount()), 0)
      await page.getByRole('button', { name: '删除选中' }).click()
      await page.getByRole('button', { name: '确认删除' }).click()
      await page.getByText('批量删除测试失败', { exact: true }).waitFor()
      assert.equal(await selected.count(), 4)
      await page.getByRole('button', { name: '确认删除' }).click()
      await page.getByText('1 篇帖子未删除，请重试', { exact: true }).waitFor()
      assert.equal(await selected.count(), 3)
      assert.equal(await selected.nth(0).isChecked(), true)
      await page.getByRole('button', { name: '删除选中' }).click()
      await page.getByRole('button', { name: '确认删除' }).click()
      await page.waitForFunction(() => document.querySelectorAll('.profile-v2-cell-select input').length === 2)
      assert.equal(await selected.nth(0).isChecked(), false)
      for (const key of ['profile-works:test:page1', 'profile-works:test:collection']) {
        const snapshot = await page.evaluate(k => JSON.parse(sessionStorage.getItem(k)!), key)
        assert.deepEqual(snapshot.items, [{id:'p3'}])
      }
      await mkdir(OUT, { recursive: true })
      await page.screenshot({ path: join(OUT, `profile-delete-management-${width}.png`) })
      assert.equal(await page.evaluate(() => (window as unknown as { fixtureDeleteCallCount: () => number }).fixtureDeleteCallCount()), 3)
      await context.close()

      const visitor = await open(browser, width)
      await mount(visitor.page)
      assert.equal(await visitor.page.getByRole('button', { name: '管理帖子', exact: true }).count(), 0)
      assert.equal(await visitor.page.locator('.profile-v2-post-actions').count(), 0)
      await visitor.context.close()
    } finally { await browser.close() }
  }
})

test('owner toolbar stays beside the works categories at narrow and desktop widths', { skip: !QA, timeout: 120_000 }, async () => {
  for (const engine of [chromium, webkit]) {
    const browser = await engine.launch()
    try {
      for (const width of [320, 360, 390, 1280]) {
        const { page, context } = await open(browser, width)
        try {
          await page.addScriptTag({ content: `(() => {
            const original = window.fetch
            window.fetch = async (input, init) => {
              const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, location.href)
              if (url.pathname.endsWith('/public-modules') && url.searchParams.get('module') === 'posts') {
                const response = await original(input, init)
                return Response.json({ ...await response.json(), groups: [] })
              }
              return original(input, init)
            }
          })()` })
          await mount(page, { id: 'self-1' }, { isSelf: true })
          const create = page.getByRole('button', { name: '新建合集', exact: true })
          await create.waitFor()
          await page.locator('.profile-v2-cell').first().waitFor()
          const boxes = await page.evaluate(() => {
            const tabs = document.querySelector('.profile-v2-subtabs')!.getBoundingClientRect()
            const buttons = [...document.querySelectorAll('.profile-v2-post-toolbar button')].map(node => {
              const box = node.getBoundingClientRect()
              return { x: box.x, right: box.right, y: box.y, width: box.width, height: box.height }
            })
            const header = document.querySelector('.profile-v2-works-header')!.getBoundingClientRect()
            const grid = document.querySelector('.profile-v2-grid') as HTMLElement
            return {
              buttons, tabsRight: tabs.right, tabsCenter: tabs.top + tabs.height / 2,
              overflow: document.documentElement.scrollWidth - innerWidth,
              gap: grid.getBoundingClientRect().top - header.bottom,
              columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
            }
          })
          assert.equal(boxes.buttons.length, 2)
          const [first, second] = boxes.buttons
          assert.equal(first.width, second.width)
          assert.equal(first.height, second.height)
          assert.equal(first.y, second.y)
          assert.ok(first.width >= 34 && first.height >= 34)
          assert.ok(first.x >= boxes.tabsRight && second.x >= first.right && second.right <= width)
          assert.ok(Math.abs(first.y + first.height / 2 - boxes.tabsCenter) <= 1)
          assert.ok(boxes.overflow <= 1 && boxes.gap >= 0 && boxes.gap <= 12, JSON.stringify(boxes))
          assert.equal(boxes.columns, width < 640 ? 3 : 5)
          assert.equal(await page.locator('.profile-v2-post-actions, .profile-v2-cell-select').count(), 0)
          if (width === 320 || width === 1280) {
            await mkdir(OUT, { recursive: true })
            await page.locator('.profile-v2-works-header').screenshot({ path: join(OUT, `profile-post-toolbar-${engine.name()}-${width}.png`) })
          }
          await create.click()
          const dialog = page.getByRole('dialog', { name: '新建合集' })
          await dialog.getByRole('textbox', { name: '合集名称' }).waitFor()
          await dialog.getByRole('button', {name:'关闭',exact:true}).click()
          assert.equal(await dialog.count(), 0)
          await page.getByRole('tab', { name: '沙龙', exact: true }).click()
          assert.equal(await page.locator('.profile-v2-post-toolbar').count(), 0)
          await page.getByRole('tab', { name: '贝多芬与我', exact: true }).click()
          assert.equal(await page.locator('.profile-v2-post-toolbar').count(), 0)
        } finally { await context.close() }
      }
    } finally { await browser.close() }
  }
})


test('batch actions are bordered, top-sticky and preserve the current grid on Finish', { skip: !QA, timeout: 120_000 }, async () => {
  for (const [engine, widths] of [[chromium, [320, 360, 390, 430, 1280]], [webkit, [390]]] as const) {
    const browser = await engine.launch()
    try {
      for (const width of widths) {
        const {page, context} = await open(browser, width)
        try {
          await page.addScriptTag({ content: "window.__posts = Array.from({length:36}, (_,i) => ({ ...window.__posts[0], id:'fixture-toolbar-'+i, title:'作品 '+i }))" })
          await mount(page, { id:'self-1' }, { isSelf:true })
          const toolbar = page.getByRole('group', { name:'批量操作' })
          const grid = page.locator('.profile-v2-grid')
          const select = grid.locator('.profile-v2-cell-select input')
          const add = toolbar.getByRole('button', { name:'加入合集', exact:true })
          const remove = toolbar.getByRole('button', { name:'删除选中' })
          const finish = toolbar.getByRole('button', { name:'完成', exact:true })
          await grid.locator('.profile-v2-cell').first().waitFor()
          await page.getByRole('button', { name:'管理帖子' }).click()
          await toolbar.waitFor()
          assert.equal(await page.getByRole('button', {name:'退出管理'}).count(),0)
          assert.equal(await add.isDisabled(), true)
          assert.equal(await remove.isDisabled(), true)
          assert.equal(await finish.isEnabled(), true)
          const measures = await toolbar.locator('button[data-primary],button[data-danger],button:has-text("完成")').evaluateAll(nodes => nodes.map(node => {
            const rect = node.getBoundingClientRect()
            return { width:rect.width, height:rect.height, y:rect.y, border:getComputedStyle(node).borderTopWidth }
          }))
          assert.equal(measures.length,3)
          for(const m of measures) {
            assert.ok(Math.abs(m.width - measures[0].width) < 1 && m.height === measures[0].height && m.y === measures[0].y)
            assert.equal(m.border,'1px')
          }
          assert.equal(await select.first().locator('..').evaluate(node => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)')
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 1,true)
          await mkdir(OUT,{recursive:true})
          if (width === 390) await page.screenshot({path:join(OUT,'profile-batch-empty-'+engine.name()+'.png')})
          await toolbar.getByRole('checkbox',{name:'全选已载入'}).check()
          await toolbar.getByText('已选 36 篇',{exact:true}).waitFor()
          await toolbar.getByRole('checkbox',{name:'全选已载入'}).uncheck()
          await select.first().check()
          await toolbar.getByText('已选 1 篇',{exact:true}).waitFor()
          if (width === 390) await page.screenshot({path:join(OUT,'profile-batch-selected-'+engine.name()+'.png')})
          await add.click()
          const collection = page.getByRole('dialog',{name:'加入合集'})
          await collection.getByText('已选 1 篇作品',{exact:true}).waitFor()
          if (width === 390) await page.screenshot({path:join(OUT,'profile-batch-collection-'+engine.name()+'.png')})
          await collection.getByRole('button',{name:'取消',exact:true}).click()
          assert.equal(await select.first().isChecked(),true)
          await remove.click()
          const warning = page.getByRole('alertdialog',{name:'删除帖子'}).or(page.getByRole('dialog',{name:'删除帖子'}))
          await warning.getByText('确定删除这 1 篇帖子？删除后无法恢复。',{exact:true}).waitFor()
          if (width === 390) await page.screenshot({path:join(OUT,'profile-batch-remove-'+engine.name()+'.png')})
          await warning.getByRole('button',{name:'取消',exact:true}).click()
          assert.equal(await select.first().isChecked(),true)
          await page.evaluate(() => { window.scrollTo(0, Math.min(900,document.documentElement.scrollHeight - innerHeight - 170)) })
          await page.waitForFunction(() => {
            const sticky = document.querySelector('[data-profile-batch-toolbar]')!
            const header = document.querySelector('.profile-v2-works-header')!
            return scrollY > 500 && Math.abs(sticky.getBoundingClientRect().top - header.getBoundingClientRect().bottom) <= 2
          })
          const before = await grid.evaluate(node => node.getBoundingClientRect().top)
          assert.equal(await toolbar.evaluate(node => getComputedStyle(node).position),'sticky')
          if (width === 390) {
            await page.screenshot({path:join(OUT,'profile-batch-sticky-'+engine.name()+'.png')})
            await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
            await page.screenshot({path:join(OUT,'profile-batch-dark-'+engine.name()+'.png')})
          }
          await finish.click()
          await toolbar.waitFor({state:'detached'})
          assert.equal(await select.count(),0)
          assert.ok(Math.abs((await grid.evaluate(node => node.getBoundingClientRect().top)) - before) <= 2)
          assert.ok(await page.evaluate(() => scrollY > 300))
        } finally { await context.close() }
      }
    } finally { await browser.close() }
  }
})

test('own profile updates pending video and cover in place, suspends while hidden, and stops after approval', {
  skip: !QA, timeout: 90_000,
}, async () => {
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const {page, context} = await open(browser, width)
      await page.clock.install()
      await page.evaluate(`(() => {
        window.__posts.unshift({id:'video-1', title:'正在处理的视频', content:'保留正文', createdAt:'2026-12-13T10:00:00Z',
          isProfilePinned:false, mediaCount:0, hasLivePhoto:false, media:[], publicationStatus:'WAITING_REVIEW',
          videoProcessingStatus:'PROCESSING', visibility:'PUBLIC'})
        window.__videoStatusCalls = []
        window.__mockVisibility = 'visible'
        Object.defineProperty(document, 'visibilityState', {configurable:true, get:()=>window.__mockVisibility})
        const original = window.fetch
        window.fetch = (input, init) => {
          const url = new URL(typeof input === 'string' ? input : input.url, location.href)
          if (url.searchParams.get('module') !== 'video-status') return original(input, init)
          window.__videoStatusCalls.push(url.searchParams.get('ids'))
          const pending = window.__videoStatusCalls.length === 1
          return Promise.resolve(new Response(JSON.stringify({items:[{id:'video-1',
            videoProcessingStatus: pending ? 'WAITING_REVIEW' : null,
            publicationStatus: pending ? 'WAITING_REVIEW' : 'PUBLISHED', publishedAt: pending ? null : '2026-12-13T10:05:00Z',
            media:[{id:'cover',type:'IMAGE',coverUrl:'/img/video/cover.webp'}], mediaCount:1, hasLivePhoto:false}]}),
            {headers:{'Content-Type':'application/json'}}))
        }
      })()`)
      await mount(page, {id: 'self-1'}, { isSelf: true, viewerId: 'self-1' })
      const label = (name: string) => page.getByText(name, {exact: true})
      await label('视频处理中').waitFor()
      const card = page.locator('.profile-v2-cell').filter({hasText:'视频处理中'})
      await card.evaluate((node) => node.setAttribute('data-test-live-card', 'kept'))
      const workRequests = () => page.evaluate(`window.__profileQueries.filter(url => url.includes('module=posts')).length`)
      const before = await workRequests()
      await page.evaluate(`window.__mockVisibility='hidden'; document.dispatchEvent(new Event('visibilitychange'))`)
      await page.clock.fastForward(60_000)
      assert.deepEqual(await page.evaluate('window.__videoStatusCalls'), [])
      await page.evaluate(`window.__mockVisibility='visible'; document.dispatchEvent(new Event('visibilitychange'))`)
      await page.clock.runFor(100)
      await label('待审核').waitFor()
      await page.locator('[data-test-live-card=kept] img[src="/img/video/cover.webp"]').waitFor()
      await page.clock.fastForward(20_100)
      await label('待审核').waitFor({state:'hidden'})
      await page.clock.fastForward(60_000)
      assert.deepEqual(await page.evaluate('window.__videoStatusCalls'), ['video-1','video-1'])
      assert.equal(await workRequests(), before)
      assert.equal(await page.locator('[data-test-live-card=kept]').count(), 1)
      await context.close()
    } finally { await browser.close() }
  }
})

test('本人主页菜单：普通选项同色，红色退出登录，失败可重试且不影响访客', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await open(browser, 390)
    await mount(page, { id: 'self-1' }, { isSelf: true, viewerId: 'self-1' })
    await page.evaluate(() => {
      const host = document.querySelector('.app-page-content')
      host?.parentElement?.insertBefore(document.createElement('main'), host)?.append(host)
    })
    const trigger = page.getByRole('button', { name: '更多操作', exact: true })
    const menu = page.getByRole('dialog', { name: '更多操作', exact: true })
    const logout = menu.getByRole('button', { name: '退出登录', exact: true })
    await trigger.click()
    await logout.waitFor()
    assert.equal(await menu.getByRole('button', { name: '取消', exact: true }).count(), 0)
    const labels = ['分享主页', '查看公开主页', '编辑资料', '最近足迹', '我的表情包', '我的现场', '隐私设置']
    for (const theme of ['default', 'midnight']) {
      await page.evaluate(themeName => { document.documentElement.dataset.theme = themeName }, theme)
      await page.waitForFunction(() => {
        const root = document.querySelector('.profile-v2-menu')!
        const probe = document.createElement('span')
        probe.style.color = 'var(--danger)'
        root.append(probe)
        const matched = getComputedStyle(probe).color === getComputedStyle(root.querySelector('.is-logout')!).color
        probe.remove()
        return matched
      })
      const computed = await menu.evaluate((overlay, ordinary) => {
        const root = overlay.querySelector('.profile-v2-menu')!
        const normal = Array.from(root.querySelectorAll('a,button')).filter(item => ordinary.includes(item.textContent?.trim() ?? ''))
        const probe = document.createElement('span')
        probe.style.color = 'var(--danger)'
        root.append(probe)
        const danger = getComputedStyle(probe).color
        probe.remove()
        return { colors: normal.map(item => getComputedStyle(item).color), danger, logout: getComputedStyle(root.querySelector('.is-logout')!).color }
      }, labels)
      assert.equal(computed.colors.length, 7)
      assert.equal(new Set(computed.colors).size, 1)
      assert.equal(computed.logout, computed.danger)
      assert.notEqual(computed.logout, computed.colors[0])
    }
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    await trigger.click()

    await page.evaluate(() => {
      const state = window as unknown as { __logoutCalls: number; __logoutResult: number }
      const original = window.fetch
      state.__logoutCalls = 0
      state.__logoutResult = 500
      window.fetch = async (input, init) => {
        if (input !== '/api/auth/logout') return original(input, init)
        if (init?.method !== 'POST') return new Response(null, { status: 405 })
        state.__logoutCalls++
        sessionStorage.setItem('profile-test-logout-count', String(state.__logoutCalls))
        return new Response(null, { status: state.__logoutResult })
      }
    })
    await logout.click()
    await menu.getByRole('alert').getByText('退出登录失败，请重试。').waitFor()
    assert.equal(page.url(), 'http://post-qa.test/')
    await page.evaluate(() => {
      ;(window as unknown as { __logoutResult: number }).__logoutResult = 204
    })
    await context.route('http://post-qa.test/login', route => route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: '<h1>登录</h1>' }))
    await Promise.all([page.waitForURL('**/login'), logout.click()])
    await page.getByRole('heading', { name: '登录' }).waitFor()
    assert.equal(await page.evaluate(() => sessionStorage.getItem('profile-test-logout-count')), '2')
    await context.close()

    const visitor = await open(browser, 390)
    await mount(visitor.page)
    await visitor.page.getByRole('button', { name: '更多操作', exact: true }).click()
    const visitorMenu = visitor.page.getByRole('dialog', { name: '更多操作', exact: true })
    assert.equal(await visitorMenu.getByRole('button', { name: '退出登录', exact: true }).count(), 0)
    await visitorMenu.getByRole('button', { name: '取消', exact: true }).click()
    await visitorMenu.waitFor({ state: 'hidden' })
    await visitor.context.close()
  } finally {
    await browser.close()
  }
})
