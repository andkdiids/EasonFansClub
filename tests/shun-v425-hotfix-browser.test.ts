import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { chromium, webkit, type Browser, type BrowserContext, type Page } from 'playwright'

/**
 * V4.2.5 真实浏览器验收（Chromium + WebKit）。
 * 组件由 esbuild 从真实源码打包，CSS Module 用恒等类名映射，网络由页面内 fetch 桩
 * 提供；不依赖数据库，也不把源码契约测试冒充浏览器行为。
 * 真机微信（Android/iOS）无法在本机执行，报告里如实标 NOT_RUN。
 */
const QA = process.env.SHUN_V425_QA === '1'
const OUT = process.env.SHUN_V425_QA_OUTPUT || join(process.cwd(), 'artifacts/evidence/shun-v425-hotfix')

const BOX = {
  enabled: true, total: 3, items: [
    { code: 'TARGET_FRIEND', name: '任我顺', description: '指定一位好友顺取', icon: 'M12 2v4', rarity: '稀有', enabled: true, available: 2, pending: 0 },
    { code: 'DOUBLE_AMOUNT', name: '碌卡', description: '本次金额翻倍', icon: 'M3 6h18', rarity: '普通', enabled: true, available: 1, pending: 0 },
    { code: 'EXTRA_SUSPECT', name: '十面埋伏', description: '抓捕多一个嫌疑人', icon: 'M12 3h18', rarity: '珍藏', enabled: true, available: 1, pending: 0 },
  ],
  history: [],
  guide: { dailyMain: true, weekly: {}, community: true, dailyMax: 3, drops: {}, giftsReceived: 0, extraAttempts: 0, commentMinChars: 5, giftEnabled: true, giftPool: [] },
}
const STATUS = {
  enabled: true, optedOut: false, balance: 128, remaining: 5, received: 1, attempts: 7, victimCap: 4,
  goldenMinutes: 10, serverNow: new Date().toISOString(),
  openHours: { openHoursEnabled: false, openTime: '00:00', closeTime: '23:59', label: '', open: true, nextOpenAt: null },
}
const round = (id: string) => ({
  id, amount: 6, recovered: 0, result: null, createdAt: new Date().toISOString(),
  goldenUntil: new Date(Date.now() + 600_000).toISOString(),
  person: { uid: 2001, nickname: '幸运EF', avatarUrl: null },
  canCapture: true, hasLetter: false, bonusAwarded: 0, hasCaptureLetter: false, itemOutcomes: [], usedItems: [],
})

let bundle: { js: string; css: string } | null = null
async function build() {
  if (bundle) return bundle
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
  }
  const css: string[] = []
  const result = await esbuild.build({
    stdin: {
      loader: 'tsx', resolveDir: process.cwd(), contents: `
        import { createElement } from 'react'
        import { createRoot } from 'react-dom/client'
        import { ShunMasterClient } from './app/shun-master/ShunMasterClient'
        createRoot(document.getElementById('root')).render(createElement(ShunMasterClient, {
          sessionUserId: 'qa-user', initialSide: 'out', initialGuest: false }))
      `,
    },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    alias: { '@': process.cwd(), 'next/link': './tests/fixtures/memoir-browser-link.tsx' },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.SHUN_ITEMS_ENABLED': '"true"' },
    banner: { js: 'var process = { env: { NODE_ENV: "production", SHUN_ITEMS_ENABLED: "true" } };' },
    plugins: [{
      name: 'css-modules',
      setup(b: { onLoad(options: { filter: RegExp }, callback: (args: { path: string }) => Promise<unknown>): void }) {
        b.onLoad({ filter: /\.module\.css$/ }, async (args) => {
          css.push(await readFile(args.path, 'utf8'))
          return { contents: 'export default new Proxy({}, { get: (_t, key) => (typeof key === "string" ? key : "") })', loader: 'js' }
        })
      },
    }],
  })
  bundle = { js: result.outputFiles[0].text, css: css.join('\n') }
  return bundle
}

let sidebarBundle: string | null = null
async function buildSidebar() {
  if (sidebarBundle) return sidebarBundle
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
  }
  const stub = './tests/fixtures/sidebar-stubs.tsx'
  const result = await esbuild.build({
    stdin: {
      loader: 'tsx', resolveDir: process.cwd(), contents: `
        import { createElement } from 'react'
        import { createRoot } from 'react-dom/client'
        import { Sidebar } from './components/layout/Sidebar'
        import { mergeEcenterFeatureSettings } from './lib/ecenter-features'
        const user = { id: 'qa-user', uid: 1, username: 'qa', nickname: 'QA', role: 'USER', avatarUrl: null }
        createRoot(document.getElementById('root')).render(createElement(Sidebar, {
          user, growth: {}, logoUrl: null, unreadCount: null, canAccessAdmin: false,
          ecenterFeatures: mergeEcenterFeatureSettings(),
        }))
      `,
    },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    alias: {
      '@': process.cwd(),
      'next/link': './tests/fixtures/memoir-browser-link.tsx',
      'next/navigation': stub,
      '@/components/BrandMark': stub,
      '@/components/ThemeToggle': stub,
      '@/components/UiIcon': stub,
      '@/components/UserProfileSummary': stub,
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    banner: { js: 'var process = { env: { NODE_ENV: "production" } };' },
  })
  sidebarBundle = result.outputFiles[0].text
  return sidebarBundle
}

const FRIENDS = Array.from({ length: 100 }, (_, index) => ({
  id: `f-${String(index + 1).padStart(3, '0')}`, uid: index + 1,
  nickname: `好友${index + 1}`, displayName: index === 14 ? '陈奕迅' : `好友${index + 1}`,
  remark: index === 14 ? '老朋友' : null, avatarUrl: null,
}))
const MOCK = `
window.__qa = { attempts: 0, notifies: 0, letters: 0, friendQueries: [], delay: 0 }
const json = (body, status) => new Response(JSON.stringify(body), { status: status || 200, headers: { 'content-type': 'application/json' } })
const wait = () => window.__qa.delay ? new Promise((done) => setTimeout(done, window.__qa.delay)) : Promise.resolve()
const FRIENDS = ${JSON.stringify(FRIENDS)}
function matches(friend, q) {
  if (!q) return true
  if ([friend.nickname, friend.displayName, friend.remark, friend.id, String(friend.uid)]
    .some((value) => typeof value === 'string' && value.toLowerCase().includes(q.toLowerCase()))) return true
  const digits = q.replace(/^0+(?=\\d)/, '')
  return /^\\d+$/.test(digits) && friend.uid === Number(digits)
}
window.fetch = async (input, init) => {
  await wait()
  const qa = window.__qa
  const url = new URL(typeof input === 'string' ? input : input.url, location.href)
  const path = url.pathname
  if (path.endsWith('/shun-master/status')) return json(qa.status || ${JSON.stringify(STATUS)})
  if (path.endsWith('/shun-master/items')) return json(${JSON.stringify(BOX)})
  if ((path.endsWith('/records') || path.endsWith('/record-pages'))) return json({ records: [], focused: null, nextCursor: null, windowAt: new Date().toISOString() })
  if (path.endsWith('/target-friends')) {
    const q = url.searchParams.get('q') || ''
    qa.friendQueries.push(q)
    const matched = FRIENDS.filter((friend) => matches(friend, q))
    const offset = Number(url.searchParams.get('cursor') || 0)
    const page = matched.slice(offset, offset + 30)
    return json({ eligibleIds: FRIENDS.map((f) => f.id), friends: page, total: matched.length,
      nextCursor: offset + 30 < matched.length ? String(offset + 30) : null })
  }
  if (path.endsWith('/attempt')) { qa.attempts += 1; return json(${JSON.stringify(round('round-1'))}) }
  if (path.includes('/notify')) { qa.notifies += 1; return json({ status: 'NOTIFIED' }) }
  if (path.includes('/letter')) { qa.letters += 1; return json({ status: 'SENT_LETTER' }) }
  return json({ message: 'not mocked: ' + path }, 404)
}
`

async function launch(engine: 'chromium' | 'webkit') {
  return engine === 'webkit' ? webkit.launch() : chromium.launch({ channel: 'chrome' })
}

async function open(browser: Browser, options: {
  engine?: 'chromium' | 'webkit'
  width?: number; height?: number
  theme?: 'light' | 'midnight'; colorScheme?: 'light' | 'dark'
  legacyDialog?: boolean; remaining?: number
} = {}) {
  const { js, css } = await build()
  const globals = await readFile(join(process.cwd(), 'app/globals.css'), 'utf8')
  const context: BrowserContext = await browser.newContext({
    viewport: { width: options.width ?? 390, height: options.height ?? 844 },
    colorScheme: options.colorScheme ?? 'light',
    reducedMotion: 'reduce',
  })
  await context.addInitScript({ content: MOCK })
  if (options.remaining !== undefined) {
    const status = { ...STATUS, remaining: options.remaining }
    await context.addInitScript({ content: `window.__qa.status = ${JSON.stringify(status)}` })
  }
  if (options.legacyDialog) {
    await context.addInitScript(() => {
      // 旧 iOS WebKit 降级路径：仅移除原生能力，保留真实组件与真实 CSS。
      delete (HTMLDialogElement.prototype as { showModal?: () => void }).showModal
      delete (HTMLDialogElement.prototype as { close?: () => void }).close
    })
  }
  await context.route('http://shun-v425.test/', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <style>${globals}</style><style>${css}</style><body><main id="host"><div id="root"></div></main></body>`,
  }))
  const page = await context.newPage()
  await page.goto('http://shun-v425.test/')
  await page.evaluate((theme) => { if (theme === 'midnight') document.documentElement.dataset.theme = 'midnight' }, options.theme ?? 'light')
  await page.addScriptTag({ content: js })
  await page.locator('.panel').first().waitFor()
  return { page, context }
}

const qa = (page: Page) => page.evaluate(() => (window as unknown as { __qa: { attempts: number; notifies: number; letters: number; friendQueries: string[] } }).__qa)
const resultDialog = (page: Page) => page.locator('dialog[aria-labelledby="shun-result-title"]')
const pickPanel = (page: Page) => page.locator('[aria-labelledby="shun-pick-title"]')
const boxDialog = (page: Page) => page.locator('dialog[aria-labelledby="shun-item-title"]')

async function sendLetter(page: Page) {
  await page.getByRole('button', { name: '匿名留言', exact: true }).click()
  await page.getByRole('textbox', { name: '匿名留言内容' }).fill('今天也要顺顺利利')
  await page.getByRole('button', { name: '发送匿名留言' }).click()
  await page.getByRole('heading', { name: '留言成功！' }).waitFor()
}

test('连续顺取：留言成功后 X 与两个横向按钮可用，再顺一手不再无响应', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page, context } = await open(browser, { engine: 'chromium', width: 390, height: 844 })
    await mkdir(OUT, { recursive: true })
    // 未勾选「不使用道具」且有攻击道具：先进入道具选择，再进入结果。
    await page.getByRole('button', { name: '顺一手' }).click()
    await pickPanel(page).waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '使用道具', exact: true }).click()
    await page.getByRole('button', { name: /碌卡/ }).click()
    await page.getByRole('button', { name: '确认使用并顺取' }).click()
    await resultDialog(page).waitFor({ state: 'visible' })
    assert.equal((await qa(page)).attempts, 1)

    await sendLetter(page)
    const dialog = resultDialog(page)
    const closeX = dialog.getByRole('button', { name: '关闭并结束本次顺取' })
    assert.ok(await closeX.isVisible(), '留言成功后 X 必须可见')
    const xBox = await closeX.boundingBox()
    assert.ok(xBox && xBox.width >= 44 && xBox.height >= 44, 'X 点击区域至少 44×44')
    const [again, close] = await Promise.all([
      dialog.getByRole('button', { name: '再顺一手' }).boundingBox(),
      dialog.getByRole('button', { name: '关闭', exact: true }).boundingBox(),
    ])
    assert.ok(again && close)
    assert.ok(Math.abs(again.width - close.width) < 1 && Math.abs(again.height - close.height) < 1, '两个按钮等宽等高')
    assert.ok(Math.abs(again.y - close.y) < 1, '两个按钮横向排列')
    assert.equal((await qa(page)).letters, 1)
    await page.screenshot({ path: join(OUT, 'v425-message-success-chromium-390.png') })

    // 用户报告的死点：这里必须真的进入下一次道具选择，而不是弹窗挡住后沉默。
    await dialog.getByRole('button', { name: '再顺一手' }).click()
    await pickPanel(page).waitFor({ state: 'visible' })
    assert.equal((await qa(page)).attempts, 1, '打开选择器本身不结算')
    await page.getByRole('button', { name: '不使用道具' }).click()
    await page.waitForFunction(() => (window as unknown as { __qa: { attempts: number } }).__qa.attempts === 2)
    assert.equal((await qa(page)).letters, 1, '不得重复提交留言')
    assert.equal((await qa(page)).notifies, 0, '留言已送达不得再发普通通知')

    // 不留言并再顺一手：异步 busy 旧闭包不能吞掉这一笔。
    await page.getByRole('button', { name: '不留言并再顺一手' }).click()
    await page.waitForFunction(() => (window as unknown as { __qa: { notifies: number } }).__qa.notifies === 1)
    await pickPanel(page).waitFor({ state: 'visible' })
    assert.equal((await qa(page)).attempts, 2, '通知完成后先进入选择窗口，不抢先扣次数')
    await page.getByRole('button', { name: '不使用道具' }).click()
    await page.waitForFunction(() => (window as unknown as { __qa: { attempts: number } }).__qa.attempts === 3)
    await resultDialog(page).waitFor({ state: 'visible' })

    // X 关闭只结束展示，不主动再顺。
    await resultDialog(page).getByRole('button', { name: '关闭并结束本次顺取' }).click()
    await page.waitForFunction(() => (window as unknown as { __qa: { notifies: number } }).__qa.notifies === 2)
    assert.equal((await qa(page)).attempts, 3)

    await context.close()
  } finally {
    await browser.close()
  }
})

test('任我顺好友选择器：两列卡片、服务端搜索、滚动分页与返回恢复', { skip: !QA, timeout: 300000 }, async () => {
  for (const engine of ['chromium', 'webkit'] as const) {
    const browser = await launch(engine)
    try {
      const { page, context } = await open(browser, { engine, width: 390, height: 780 })
      await mkdir(OUT, { recursive: true })
      await page.getByRole('button', { name: /百宝箱/ }).click()
      const box = boxDialog(page)
      await box.waitFor({ state: 'visible' })
      await box.getByRole('button', { name: '任我顺 详情' }).click()
      await box.getByRole('button', { name: '选择好友', exact: true }).click()
      await box.getByRole('heading', { name: '选择好友' }).waitFor()
      assert.equal(await box.getByRole('tablist').count(), 0, '好友子页隐藏三个分类标签')
      assert.equal(await box.getByRole('list', { name: '道具图鉴' }).count(), 0, '好友子页隐藏道具列表')
      const search = box.getByRole('textbox', { name: '搜索好友' })
      assert.ok(await search.isVisible())
      assert.equal(await search.getAttribute('placeholder'), '搜索好友昵称、UID或备注')
      await box.locator('.friendGrid li').first().waitFor()

      const xBox = await box.getByRole('button', { name: '关闭百宝箱' }).boundingBox()
      assert.ok(xBox && xBox.width >= 44 && xBox.height >= 44)
      const metric = await box.locator('.friendGrid').evaluate((node) => {
        const style = getComputedStyle(node)
        const tracks = style.gridTemplateColumns.split(' ').filter(Boolean)
        return { overflow: style.overflowY, tracks: tracks.length,
          equal: tracks.length === 2 && Math.abs(Number.parseFloat(tracks[0]) - Number.parseFloat(tracks[1])) < 1,
          scrollable: node.scrollHeight > node.clientHeight + 10, clientHeight: node.clientHeight }
      })
      assert.equal(metric.overflow, 'auto')
      assert.equal(metric.tracks, 2)
      assert.ok(metric.equal, '两列等宽')
      assert.ok(metric.clientHeight > 0 && metric.scrollable, '好友列表可见且可滚动')

      // 触摸/滚轮只滚列表：Windows 上 wheel 事件等价于触控板滚动。
      await box.locator('.friendGrid').hover()
      await page.mouse.wheel(0, 600)
      await page.waitForTimeout(100)
      const scrolled = await box.locator('.friendGrid').evaluate((node) => node.scrollTop)
      assert.ok(scrolled > 0, '好友列表应真实滚动')
      const backgroundScroll = await page.evaluate(() => window.scrollY)
      assert.equal(backgroundScroll, 0, '背景页不得跟随滚动')

      // 前导零 UID 的服务端搜索；选中状态在后续搜索/分页中保持。
      await search.fill('00015')
      await page.waitForFunction(() => (window as unknown as { __qa: { friendQueries: string[] } }).__qa.friendQueries.includes('00015'))
      await page.waitForFunction(() => document.querySelectorAll('.friendGrid li').length === 1)
      await box.getByText('UID 00015').waitFor()
      await box.locator('.friendGrid button').first().click()
      await box.getByText('已选：陈奕迅').waitFor()
      await search.fill('好友')
      await page.waitForFunction(() => (window as unknown as { __qa: { friendQueries: string[] } }).__qa.friendQueries.includes('好友'))
      await box.getByText('已选：陈奕迅').waitFor()
      const before = await box.locator('.friendGrid li').count()
      await box.locator('.friendGrid').evaluate((node) => { node.scrollTop = node.scrollHeight })
      await page.waitForTimeout(400)
      const after = await box.locator('.friendGrid li').count()
      assert.ok(after > before, '接近底部应加载下一批')
      await box.getByText('已选：陈奕迅').waitFor()
      await page.screenshot({ path: join(OUT, `v425-friend-selector-${engine}-390.png`) })

      await box.getByRole('button', { name: '返回百宝箱' }).click()
      await box.getByRole('heading', { name: /百宝箱/ }).waitFor()
      assert.equal((await qa(page)).attempts, 0, '选择/返回/关闭均不得发起顺取')
      await context.close()
    } finally {
      await browser.close()
    }
  }
})

test('旧 WebKit dialog 降级与深浅色四组合保持可用', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('webkit')
  try {
    await mkdir(OUT, { recursive: true })
    for (const [theme, colorScheme] of [
      ['light', 'light'], ['midnight', 'light'], ['light', 'dark'], ['midnight', 'dark'],
    ] as const) {
      const { page, context } = await open(browser, { engine: 'webkit', theme, colorScheme, legacyDialog: true, width: 390, height: 780 })
      await page.getByRole('button', { name: '顺一手' }).click()
      await pickPanel(page).waitFor({ state: 'visible' })
      await page.getByRole('button', { name: '不使用道具' }).click()
      await resultDialog(page).waitFor({ state: 'visible' })
      assert.equal(await resultDialog(page).getAttribute('data-dialog-fallback'), 'true')
      await sendLetter(page)
      assert.ok(await resultDialog(page).getByRole('button', { name: '关闭并结束本次顺取' }).isVisible())
      await page.screenshot({ path: join(OUT, `v425-theme-${theme}-system-${colorScheme}-webkit.png`) })
      await context.close()
    }
  } finally {
    await browser.close()
  }
})

test('剩余次数为 0：主入口显示收工文案且不提供可点击的再顺一手', { skip: !QA, timeout: 180000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page, context } = await open(browser, { engine: 'chromium', remaining: 0, width: 390, height: 780 })
    const finished = page.getByRole('button', { name: '今日收工，明天继续！' })
    await finished.waitFor({ timeout: 10000 }).catch(async () => {
      throw new Error('收工文案未出现，页面文本：' + (await page.locator('body').innerText()).slice(0, 600))
    })
    assert.equal(await finished.isDisabled(), true)
    assert.equal(await page.getByRole('button', { name: '顺一手', exact: true }).count(), 0)
    assert.equal((await qa(page)).attempts, 0)
    await mkdir(OUT, { recursive: true })
    await page.screenshot({ path: join(OUT, 'v425-zero-remaining-chromium-390.png') })
    await context.close()
  } finally {
    await browser.close()
  }
})

test('桌面主导航：顺大师位于娱乐天空与歌·颂之间，高亮正确且低高度可滚动', { skip: !QA, timeout: 180000 }, async () => {
  const browser = await launch('chromium')
  try {
    const js = await buildSidebar()
    const globals = await readFile(join(process.cwd(), 'app/globals.css'), 'utf8')
    const context = await browser.newContext({ viewport: { width: 1440, height: 520 }, colorScheme: 'light' })
    await context.route('http://shun-nav.test/', (route) => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><meta charset="utf-8"><style>${globals}</style><body><div id="root"></div></body>`,
    }))
    const page = await context.newPage()
    await page.goto('http://shun-nav.test/')
    await page.addScriptTag({ content: js })
    const primary = page.getByRole('navigation', { name: '主要导航' })
    await primary.getByRole('link', { name: '顺大师' }).waitFor()
    const labels = await primary.getByRole('link').evaluateAll((links) => links.map((link) => link.textContent?.trim()))
    const at = (label: string) => labels.indexOf(label)
    assert.ok(at('娱乐天空') >= 0 && at('顺大师') > at('娱乐天空') && at('顺大师') < at('歌·颂'))
    const shun = primary.getByRole('link', { name: '顺大师' })
    assert.equal(await shun.getAttribute('href'), '/shun-master')
    assert.equal(await shun.getAttribute('aria-current'), 'page')
    assert.equal(await primary.getByRole('link', { name: '顺大师' }).count(), 1)

    const scroller = page.locator('.app-sidebar-scroll')
    const scroll = await scroller.evaluate((node) => {
      const style = getComputedStyle(node)
      return { overflow: style.overflowY, scrollable: node.scrollHeight > node.clientHeight + 10 }
    })
    assert.equal(scroll.overflow, 'auto')
    assert.ok(scroll.scrollable, '低高度屏幕下主导航应可独立滚动')
    await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
    await mkdir(OUT, { recursive: true })
    await page.screenshot({ path: join(OUT, 'v425-desktop-nav-shun-master.png') })
    await context.close()
  } finally {
    await browser.close()
  }
})
