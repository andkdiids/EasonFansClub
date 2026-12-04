import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { chromium, webkit, type Browser, type Page } from 'playwright'

/**
 * 真实浏览器验收：顺大师「不使用道具」勾选 + 系统深色模式兼容 + 滚动位置保持。
 *
 * 页面用 esbuild 直接打包真实组件（ShunMasterClient + shun.module.css +
 * app/globals.css），接口全部由 window.fetch 桩提供，因此不需要数据库或
 * Next.js 服务；CSS 类名按恒等映射注入，computed style 与线上一致。
 *
 * 系统深色模式用 `emulateMedia({ colorScheme })` 真实切换（不是 UA 伪造），
 * 网页主题用 `:root[data-theme='midnight']`（与线上 E院黑夜完全同一条规则）。
 */

const QA = process.env.SHUN_UX_QA === '1'
const OUT = process.env.SHUN_UX_QA_OUTPUT || join(process.cwd(), 'artifacts/evidence/shun-skip-items')

const BOX = {
  enabled: true, total: 3, items: [
    { code: 'TARGET_FRIEND', name: '任我顺', description: '指定一位好友顺取', icon: 'M12 2v4', rarity: '稀有', enabled: true, available: 2, pending: 0 },
    { code: 'DOUBLE_AMOUNT', name: '碌卡', description: '本次金额翻倍', icon: 'M3 6h18', rarity: '普通', enabled: true, available: 1, pending: 0 },
    { code: 'EXTRA_SUSPECT', name: '十面埋伏', description: '抓捕多一个嫌疑人', icon: 'M12 3v18', rarity: '珍藏', enabled: true, available: 1, pending: 0 },
  ],
  history: [],
  guide: { dailyMain: true, weekly: {}, community: true, dailyMax: 3, drops: {}, giftsReceived: 0, extraAttempts: 0, commentMinChars: 5, giftEnabled: true, giftPool: [] },
}

const STATUS = {
  enabled: true, optedOut: false, balance: 128, remaining: 5, received: 1, attempts: 7, victimCap: 4,
  goldenMinutes: 10, serverNow: new Date().toISOString(),
  openHours: { openHoursEnabled: false, openTime: '00:00', closeTime: '23:59', label: '', open: true, nextOpenAt: null },
}

const round = (id: string, over: Record<string, unknown> = {}) => ({
  id, amount: 6, recovered: 0, result: null, createdAt: new Date().toISOString(),
  goldenUntil: new Date(Date.now() + 600_000).toISOString(),
  person: { uid: 1001, nickname: '幸运EF', avatarUrl: null },
  canCapture: true, hasLetter: false, bonusAwarded: 0, hasCaptureLetter: false, itemOutcomes: [], usedItems: [],
  ...over,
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
        const root = createRoot(document.getElementById('root'))
        let account = 'u-1'
        let nonce = 0
        const mount = () => root.render(createElement(ShunMasterClient, {
          key: account + ':' + nonce, sessionUserId: account, initialSide: 'out', initialGuest: false }))
        window.__account = (next) => { account = next; nonce += 1; mount() }
        window.__remount = () => { nonce += 1; mount() }
        mount()
      `,
    },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    alias: { '@': process.cwd(), 'next/link': './tests/fixtures/memoir-browser-link.tsx' },
    // 浏览器里没有 process：lib/shun-item-config 会读 process.env.SHUN_ITEMS_ENABLED，
    // 这里把 process.env 定义成常量对象，等价于 Next.js 在构建期做的内联替换。
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.SHUN_ITEMS_ENABLED': '"true"',
    },
    // 其余 process.env.* 读取由这段 prelude 兜底（浏览器里没有 process）。
    banner: { js: 'var process = { env: { NODE_ENV: "production", SHUN_ITEMS_ENABLED: "true" } };' },
    plugins: [{
      name: 'css-modules',
      setup(build: { onLoad(options: { filter: RegExp }, callback: (args: { path: string }) => Promise<unknown>): void }) {
        // 类名恒等映射：注入的样式表里就是这些类名，computed style 与线上同源。
        build.onLoad({ filter: /\.module\.css$/ }, async (args) => {
          css.push(await readFile(args.path, 'utf8'))
          return {
            contents: 'export default new Proxy({}, { get: (_t, key) => (typeof key === "string" ? key : "") })',
            loader: 'js',
          }
        })
      },
    }],
  })
  bundle = { js: result.outputFiles[0].text, css: css.join('\n') }
  return bundle
}

const MOCK = `
window.__qa = { attempts: 0, notifies: 0, letters: 0, captures: 0, guesses: 0, items: 0, bodies: [], delay: 0 }
const json = (body, status) => new Response(JSON.stringify(body), { status: status || 200, headers: { 'content-type': 'application/json' } })
const wait = () => window.__qa.delay ? new Promise((done) => setTimeout(done, window.__qa.delay)) : Promise.resolve()
window.__setRecords = (rows) => { window.__qa.records = rows }
window.__setPending = (codes) => { window.__qa.pending = codes }
window.fetch = async (input, init) => {
  const qa = window.__qa
  await wait()
  const url = new URL(typeof input === 'string' ? input : input.url, location.href)
  const path = url.pathname
  if (qa.failAll) return json({ message: '网络连接中断，请重试。' }, 503)
  if (path.endsWith('/shun-master/status')) return json(qa.status || ${JSON.stringify(STATUS)})
  if (path.endsWith('/shun-master/items')) {
    qa.items += 1
    const box = JSON.parse(${JSON.stringify(JSON.stringify(BOX))})
    if (qa.pending) for (const item of box.items) if (qa.pending.includes(item.code)) { item.pending = 1; item.available = Math.max(0, item.available - 1) }
    return json(box)
  }
  if ((path.endsWith('/records') || path.endsWith('/record-pages'))) {
    const seeded = qa.records || window.__seedRecords || []
    const side = url.searchParams.get('side')
    const investigation = url.searchParams.get('investigation')
    const rows = side === 'in' && investigation ? seeded.filter(row => investigation === 'investigated' ? row.result : !row.result) : seeded
    return json({ records: rows, focused: null, page: 1, maxPage: 1, nextCursor: null, windowAt: new Date().toISOString() })
  }
  if (path.endsWith('/attempt')) {
    qa.attempts += 1
    qa.bodies.push(JSON.parse((init && init.body) || '{}'))
    return json(${JSON.stringify(round('round-1'))})
  }
  if (path.includes('/notify')) { qa.notifies += 1; return json({ status: 'NOTIFIED' }) }
  if (path.includes('/letter')) { qa.letters += 1; return json({ status: 'SENT_LETTER' }) }
  if (path.includes('/capture/') && path.endsWith('/start')) {
    qa.captures += 1
    return json({ mode: 3, candidates: [{ uid: 2001, nickname: '嫌疑人甲', avatarUrl: null }, { uid: 2002, nickname: '嫌疑人乙', avatarUrl: null },
      { uid: 2003, nickname: '嫌疑人丙', avatarUrl: null }], serverNow: new Date().toISOString(),
      goldenUntil: new Date(Date.now() + 600_000).toISOString() })
  }
  if (path.includes('/capture/') && path.endsWith('/guess')) {
    qa.guesses += 1
    const id = path.split('/').at(-2)
    const records = qa.records || window.__seedRecords || []
    const original = records.find(row => row.id === id)
    const outcome = { amount: 6, createdAt: new Date().toISOString(), ...original, id, result: 'SUCCESS', recovered: 6 }
    qa.records = records.map(row => row.id === id ? outcome : row)
    return json({ record: outcome })
  }
  if (path.endsWith('/opt-out')) return json({ optedOut: true })
  return json({ message: 'not mocked: ' + path }, 404)
}
`

async function open(browser: Browser, options: { viewport?: { width: number; height: number }; theme?: 'light' | 'midnight'; colorScheme?: 'light' | 'dark'; records?: unknown[]; reduced?: boolean } = {}) {
  const { js, css } = await build()
  const globals = await readFile(join(process.cwd(), 'app/globals.css'), 'utf8')
  const width = options.viewport?.width ?? 390
  const context = await browser.newContext({
    viewport: options.viewport ?? { width, height: 844 },
    colorScheme: options.colorScheme ?? 'light',
    reducedMotion: options.reduced === false ? 'no-preference' : 'reduce',
  })
  const page = await context.newPage()
  // 挂在 context 上：刷新、新标签页（模拟「重进」）都要有同一套接口桩。
  await context.addInitScript({ content: MOCK })
  if (options.records) await page.addInitScript(`window.__seedRecords = ${JSON.stringify(options.records)}`)
  await context.route('http://shun-qa.test/', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <style>${globals}</style><style>${css}</style><body><main id="host"><div id="root"></div></main></body>`,
  }))
  await page.goto('http://shun-qa.test/')
  await page.evaluate((theme) => { if (theme === 'midnight') document.documentElement.dataset.theme = 'midnight' }, options.theme ?? 'light')
  await page.addScriptTag({ content: js })
  await page.getByRole('button', { name: '顺一手' }).waitFor()
  return { page, context }
}

const pickWindow = (page: Page) => page.locator('[aria-labelledby="shun-pick-title"]')
const resultDialog = (page: Page) => page.locator('dialog[aria-labelledby="shun-result-title"]')
const skipBox = (page: Page) => page.locator('.skipItems input[type="checkbox"]')
const skipVisual = (page: Page) => page.locator('.skipItems .skipBox')
// 原生 input 透明且不接收指针，用户实际点击的是 label / 自绘方框。
const toggleSkip = (page: Page, box = false) => box
  ? page.locator('.skipItems').click({ position: { x: 9, y: 18 } })
  : page.locator('.skipLabel').click()
const attempts = (page: Page) => page.evaluate(() => (window as unknown as { __qa: { attempts: number } }).__qa.attempts)
const notifies = (page: Page) => page.evaluate(() => (window as unknown as { __qa: { notifies: number } }).__qa.notifies)
const waitNotify = async (page: Page, expected: number) => {
  for (let index = 0; index < 60; index++) {
    if (await notifies(page) >= expected) return
    await page.waitForTimeout(50)
  }
  throw new Error('notify 未被调用')
}

const launch = async (engine: 'chromium' | 'webkit') => {
  if (engine === 'webkit') return webkit.launch()
  return chromium.launch(process.env.SHUN_UX_BROWSER_PATH
    ? { executablePath: process.env.SHUN_UX_BROWSER_PATH }
    : { channel: (process.env.SHUN_UX_BROWSER_CHANNEL || 'chrome') as 'chrome' })
}

// 这些脚本必须以字符串形式传给 page.evaluate：tsx 会把内联箭头函数包成 __name(...)，
// 在 WebKit 的隔离世界里没有 __name，会直接 ReferenceError。
const LUMINANCE = `
  const parse = (value) => (value.match(/[\\d.]+/g) || ['0','0','0']).slice(0, 3).map(Number)
  const linear = (channel) => { const c = channel / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
  const luminance = (rgb) => 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
  const ratio = (a, b) => { const x = luminance(parse(a)); const y = luminance(parse(b))
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const effective = (selector) => { let node = document.querySelector(selector)
    while (node && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)') node = node.parentElement
    return node ? getComputedStyle(node).backgroundColor : 'rgb(255, 255, 255)' }
`

const ratioScript = (selector: string, against = '') => `(() => {${LUMINANCE}
  const node = document.querySelector(${JSON.stringify(selector)})
  if (!node) return -1
  const style = getComputedStyle(node)
  const other = ${against ? `effective(${JSON.stringify(against)})` : 'null'}
  return ratio(style.color, other || effective(${JSON.stringify(selector)}))
})()`

const READ_THEME = `(() => {${LUMINANCE}
  const read = (selector) => { const node = document.querySelector(selector)
    if (!node) return null
    const style = getComputedStyle(node)
    return { background: style.backgroundColor, color: style.color, border: style.borderTopColor,
      borderWidth: style.borderTopWidth, scheme: style.colorScheme } }
  const primary = read('.resultActions .primary')
  const plain = read('.resultActions button:not(.primary)')
  const label = read('.skipItems')
  return {
    rootScheme: getComputedStyle(document.documentElement).colorScheme,
    modal: read('dialog[aria-labelledby="shun-result-title"]'),
    body: read('.modalBody'), primary, plain, close: read('.modalClose'),
    checkbox: read('.skipItems .skipBox'), label,
    contrast: { plain: ratio(plain.color, plain.background), primary: ratio(primary.color, primary.background),
      border: ratio(plain.border, plain.background), label: ratio(label.color, effective('.skipItems')) },
  }
})()`

const AUDIT = `(() => {${LUMINANCE}
  const rows = []
  const push = (selector) => { const node = document.querySelector(selector)
    if (!node) return
    const style = getComputedStyle(node)
    rows.push({ selector, background: style.backgroundColor, color: style.color,
      scheme: style.colorScheme, ratio: ratio(style.color, effective(selector)) }) }
  for (const selector of ['.pickCard', '.pickCard h2', '.pickCard button.primary', '.pickCard button:not(.primary)']) push(selector)
  return rows
})()`

async function contrast(page: Page, selector: string, against = '') {
  return page.evaluate(ratioScript(selector, against)) as Promise<number>
}

test('「不使用道具」勾选框：位置、文案、默认值、点击命中与统一入口', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page, context } = await open(browser)
    const label = page.locator('.skipItems')
    assert.ok(await label.isVisible(), '01 勾选框必须可见')
    assert.equal((await label.innerText()).trim(), '不使用道具', '02 文案只有「不使用道具」四个字')
    assert.equal(await skipBox(page).isChecked(), false, '03 默认未勾选')

    // 04 位置：道具快捷入口（百宝箱按钮）下方、「顺一手」按钮上方。
    const [toggle, box, primary] = await Promise.all([
      page.locator('.itemToggle').boundingBox(), label.boundingBox(), page.getByRole('button', { name: '顺一手' }).boundingBox(),
    ])
    assert.ok(toggle && box && primary)
    assert.ok(toggle.y < box.y, '04 位于道具快捷入口下方')
    assert.ok(box.y < primary.y, '05 位于「顺一手」按钮上方')

    // 06 方形自绘复选框：18×18、圆角 3px、非系统蓝色填充。
    const boxStyle = await skipVisual(page).evaluate((node) => {
      const style = getComputedStyle(node)
      const rect = node.getBoundingClientRect()
      return { width: rect.width, height: rect.height, radius: style.borderTopLeftRadius,
        background: style.backgroundColor, border: style.borderTopColor, borderWidth: style.borderTopWidth }
    })
    // 原生 input 保留语义与键盘行为，但不可见、不接收指针：可见方框完全自绘。
    const inputStyle = await skipBox(page).evaluate((node) => {
      const style = getComputedStyle(node)
      return { opacity: style.opacity, pointerEvents: style.pointerEvents, width: getComputedStyle(node).width }
    })
    assert.deepEqual([boxStyle.width, boxStyle.height], [18, 18], '06 复选框 18×18')
    assert.equal(boxStyle.radius, '3px', '07 方形圆角 3px')
    // 原生 input 只保留语义：透明、不接收指针、叠在自绘方框上。
    // 指针点击 label 时由组件自己切换状态并取消默认激活，浏览器不会为了显示
    // 被聚焦的控件而滚动页面；键盘仍可聚焦并按空格切换。
    assert.deepEqual(inputStyle, { opacity: '0', pointerEvents: 'none', width: '18px' }, '08 原生控件透明、不接收指针（不出现系统蓝）')
    assert.equal(boxStyle.border, 'rgb(155, 124, 82)', '09 金色/深棕描边')
    assert.equal(boxStyle.background, 'rgb(251, 246, 234)', '10 未勾选为牛皮纸底')

    // 11 点击方框切换；12 点击文字同样切换。
    await toggleSkip(page, true)
    assert.equal(await skipBox(page).isChecked(), true, '11 点击方框可勾选')
    await toggleSkip(page)
    assert.equal(await skipBox(page).isChecked(), false, '12 点击文字可取消勾选')
    await toggleSkip(page)
    assert.equal(await skipBox(page).isChecked(), true, '13 点击文字可勾选')
    await page.mouse.move(1, 1)
    const checked = await skipVisual(page).evaluate((node) => {
      const style = getComputedStyle(node)
      return { background: style.backgroundColor, border: style.borderTopColor, mark: getComputedStyle(node, '::after').opacity }
    })
    assert.deepEqual(checked, { background: 'rgb(23, 23, 23)', border: 'rgb(23, 23, 23)', mark: '1' }, '14 勾选后深棕底 + 白色对勾')

    await mkdir(OUT, { recursive: true })
    await page.mouse.move(1, 1)
    await page.locator('.panel').first().screenshot({ path: join(OUT, 'skip-items-checked-390.png') })
    await toggleSkip(page)
    await page.mouse.move(1, 1)
    await page.locator('.panel').first().screenshot({ path: join(OUT, 'skip-items-unchecked-390.png') })
    await toggleSkip(page)

    // 15 勾选后「顺一手」不再弹道具窗，直接结算。
    await page.getByRole('button', { name: '顺一手' }).click()
    await resultDialog(page).waitFor({ state: 'visible' })
    assert.equal(await pickWindow(page).count(), 0, '15 勾选后不弹道具选择窗')
    assert.equal(await attempts(page), 1, '16 只结算一次')
    assert.equal(await page.getByRole('heading', { name: '顺走啦！' }).count(), 1, '17 直接进入顺取成功弹窗')

    // 18 「不留言并再顺一手」沿用同一入口。
    await page.getByRole('button', { name: '不留言并再顺一手' }).click()
    await waitNotify(page, 1)
    await page.waitForFunction(() => (window as unknown as { __qa: { attempts: number } }).__qa.attempts === 2)
    assert.equal(await pickWindow(page).count(), 0, '18 不留言并再顺一手不弹道具窗')
    await resultDialog(page).waitFor({ state: 'visible' })

    // 19 右上角 X 关闭 = 不留言（完整通知），且不自动发起下一手。
    await page.locator('.modalClose').click()
    await waitNotify(page, 2)
    await page.waitForTimeout(300)
    assert.equal(await pickWindow(page).count(), 0, '19 X 关闭后再顺不弹道具窗')
    assert.equal(await attempts(page), 2, '20 X 关闭不会自动发起下一次顺取')

    // 21 留言后再顺：走同一入口。
    await page.getByRole('button', { name: '顺一手' }).click()
    await resultDialog(page).waitFor({ state: 'visible' })
    await page.getByRole('button', { name: '匿名留言' }).click()
    await page.getByRole('textbox', { name: '匿名留言内容' }).fill('今天也要顺顺利利')
    await page.getByRole('button', { name: '发送匿名留言' }).click()
    await page.getByRole('button', { name: '再顺一手' }).click()
    await page.waitForFunction(() => (window as unknown as { __qa: { attempts: number } }).__qa.attempts === 4)
    assert.equal(await pickWindow(page).count(), 0, '21 留言后再顺不弹道具窗')
    assert.equal(await attempts(page), 4, '22 四次入口四次结算，无重复扣次数')

    // 23 连续点击不并行：同一时刻只发一笔 attempt。
    await page.evaluate(() => { (window as unknown as { __qa: { delay: number } }).__qa.delay = 400 })
    await resultDialog(page).waitFor({ state: 'visible' })
    await page.locator('.modalClose').click()
    await waitNotify(page, 3)
    const before = await attempts(page)
    await page.getByRole('button', { name: '顺一手' }).click()
    await page.getByRole('button', { name: '顺一手' }).click({ force: true }).catch(() => undefined)
    await page.waitForFunction((count) => (window as unknown as { __qa: { attempts: number } }).__qa.attempts > count, before)
    await page.waitForTimeout(700)
    assert.equal(await attempts(page), before + 1, '23 连续多次点击不会并行、不会重复扣次数')
    assert.equal(await pickWindow(page).count(), 0, '24 连续多次同样不弹道具窗')

    // 25 取消勾选后立即恢复询问。
    await page.evaluate(() => { (window as unknown as { __qa: { delay: number } }).__qa.delay = 0 })
    await resultDialog(page).waitFor({ state: 'visible' })
    await page.locator('.modalClose').click()
    await waitNotify(page, 4)
    await toggleSkip(page)
    await page.getByRole('button', { name: '顺一手' }).click()
    await pickWindow(page).waitFor({ state: 'visible' })
    assert.equal(await page.getByRole('heading', { name: '要使用道具吗？' }).count(), 1, '25 取消勾选后立即恢复道具询问')

    if (process.env.SHUN_UX_QA_OUTPUT !== '') {
      await mkdir(OUT, { recursive: true })
      await page.getByRole('button', { name: '不使用道具' }).click()
      await resultDialog(page).waitFor({ state: 'visible' })
      await page.screenshot({ path: join(OUT, 'skip-items-result-dialog-390-light.png') })
    }
    await context.close()
  } finally {
    await browser.close()
  }
})

test('勾选状态按账号隔离持久化，跨刷新/重进/自然日保持，存储失败安全降级', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page, context } = await open(browser)
    const { js } = await build()

    await toggleSkip(page)
    assert.equal(await skipBox(page).isChecked(), true, '26 勾选写入')

    // 27 真实刷新后仍然是勾选状态。
    await page.reload()
    await page.evaluate(() => { if (!document.documentElement.dataset.theme) document.documentElement.removeAttribute('data-theme') })
    await page.addScriptTag({ content: js })
    await page.getByRole('button', { name: '顺一手' }).waitFor()
    assert.equal(await skipBox(page).isChecked(), true, '27 刷新后保持勾选')

    // 28 重开浏览器上下文（新标签、同源 localStorage）仍保持：用同一 context 新页面模拟「重进」。
    const reopened = await context.newPage()
    await reopened.goto('http://shun-qa.test/')
    await reopened.addScriptTag({ content: js })
    await reopened.getByRole('button', { name: '顺一手' }).waitFor()
    assert.equal(await skipBox(reopened).isChecked(), true, '28 重进页面保持勾选')
    await reopened.close()

    // 29 跨自然日不重置：key 里没有日期，只有显式写入才会改变。
    const stored = await page.evaluate(() => Object.entries(localStorage))
    assert.equal(stored.length, 1, '29 只写一个键')
    assert.match(stored[0][0], /^shun-skip-items:u-1$/, '30 键按账号隔离且不含日期')
    assert.equal(stored[0][1], '1', '31 存储值为显式 1')
    // 模拟「昨天勾选过」：直接改写为前一天写入的值，读取逻辑不依赖时间。
    await page.evaluate(() => localStorage.setItem('shun-skip-items:u-1', '1'))
    await page.reload()
    await page.addScriptTag({ content: js })
    await page.getByRole('button', { name: '顺一手' }).waitFor()
    assert.equal(await skipBox(page).isChecked(), true, '32 跨自然日不重置（读取不写回、不按天过期）')

    // 33 切换账号隔离。
    await page.evaluate(() => (window as unknown as { __account: (id: string) => void }).__account('u-2'))
    await page.getByRole('button', { name: '顺一手' }).waitFor()
    assert.equal(await skipBox(page).isChecked(), false, '33 切换账号后不继承他人选择')
    await toggleSkip(page)
    await page.evaluate(() => (window as unknown as { __account: (id: string) => void }).__account('u-1'))
    await page.getByRole('button', { name: '顺一手' }).waitFor()
    assert.equal(await skipBox(page).isChecked(), true, '34 切回原账号仍保留自己的选择')

    // 35 localStorage 抛错时降级为内存状态，顺大师仍可正常使用。
    await page.evaluate(() => {
      const proto = Object.getPrototypeOf(window.localStorage) as Storage
      const original = proto.getItem
      Object.defineProperty(proto, 'getItem', { configurable: true, value() { throw new Error('SecurityError') } })
      Object.defineProperty(proto, 'setItem', { configurable: true, value() { throw new Error('QuotaExceededError') } })
      ;(window as unknown as { __restoreStorage: () => void }).__restoreStorage = () => {
        Object.defineProperty(proto, 'getItem', { configurable: true, value: original })
      }
    })
    await page.evaluate(() => (window as unknown as { __account: (id: string) => void }).__account('u-3'))
    await page.getByRole('button', { name: '顺一手' }).waitFor()
    assert.equal(await skipBox(page).isChecked(), false, '35 读取失败降级为未勾选')
    await toggleSkip(page)
    assert.equal(await skipBox(page).isChecked(), true, '36 写入失败仍在内存中生效')
    await page.getByRole('button', { name: '顺一手' }).click()
    await resultDialog(page).waitFor({ state: 'visible' })
    assert.equal(await pickWindow(page).count(), 0, '37 存储失败不影响「不使用道具」生效')
    assert.equal(await attempts(page), 1, '38 存储失败不影响顺取结算')
    await context.close()
  } finally {
    await browser.close()
  }
})

test('不使用道具不影响百宝箱、主动使用道具与已待生效的道具', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page, context } = await open(browser)
    await page.evaluate(() => (window as unknown as { __setPending: (codes: string[]) => void }).__setPending(['DOUBLE_AMOUNT']))
    await page.evaluate(() => (window as unknown as { __remount: () => void }).__remount())
    await page.getByRole('button', { name: '顺一手' }).waitFor()

    await toggleSkip(page)
    assert.equal(await skipBox(page).isChecked(), true, '39 勾选不使用道具')

    // 40 百宝箱入口仍然可用。
    await page.locator('.itemToggle').click()
    const itemBox = page.locator('[aria-labelledby="shun-item-title"]')
    await itemBox.waitFor({ state: 'visible' })
    assert.ok(await itemBox.getByRole('button', { name: '碌卡 详情' }).isVisible(), '40 勾选后百宝箱仍可打开并看到道具')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(200)

    // 41 待生效道具仍然带入本次顺取，不被静默丢弃。
    await page.getByRole('button', { name: '顺一手' }).click()
    await resultDialog(page).waitFor({ state: 'visible' })
    assert.equal(await pickWindow(page).count(), 0, '41 勾选后不弹窗')
    const body = await page.evaluate(() => (window as unknown as { __qa: { bodies: { items: string[] }[] } }).__qa.bodies.at(-1))
    assert.deepEqual(body?.items, ['DOUBLE_AMOUNT'], '42 待生效道具随顺取一并提交，未被清除')
    await context.close()
  } finally {
    await browser.close()
  }
})

test('结果弹窗：横向等宽等高、无说明文字、X 关闭可用，360/390/PC 均不换行', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    for (const viewport of [{ width: 360, height: 780 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]) {
      const { page, context } = await open(browser, { viewport })
      await toggleSkip(page)
      await page.getByRole('button', { name: '顺一手' }).click()
      await resultDialog(page).waitFor({ state: 'visible' })

      assert.equal(await page.getByText('要不要给 TA 留一句匿名的话？不留言也可以。').count(), 0, '43 说明文字已删除')
      assert.equal(await page.getByText('不留言也可以').count(), 0, '44 不再出现「不留言也可以」')
      assert.equal(await page.locator('.modalClose').count(), 1, '45 右上角 X 关闭按钮存在')

      const geometry = await page.locator('.resultActions button').evaluateAll((nodes) => nodes.map((node) => {
        const rect = node.getBoundingClientRect()
        const style = getComputedStyle(node)
        return { left: rect.left, right: rect.right, top: rect.top, width: rect.width, height: rect.height,
          whiteSpace: style.whiteSpace, scrollWidth: node.scrollWidth, clientWidth: node.clientWidth }
      }))
      assert.equal(geometry.length, 2, '46 结果弹窗只有两个横向动作')
      assert.equal(Math.round(geometry[0].top), Math.round(geometry[1].top), `47 ${viewport.width}px 两个按钮同一行`)
      assert.ok(Math.abs(geometry[0].width - geometry[1].width) <= 0.5, `48 ${viewport.width}px 两个按钮等宽`)
      assert.ok(Math.abs(geometry[0].height - geometry[1].height) <= 0.5, `49 ${viewport.width}px 两个按钮等高`)
      assert.ok(geometry.every((item) => item.height >= 44), `50 ${viewport.width}px 触控高度 ≥44px`)
      assert.ok(geometry.every((item) => item.whiteSpace === 'nowrap'), `51 ${viewport.width}px 文案不换行`)
      assert.ok(geometry.every((item) => item.scrollWidth <= item.clientWidth + 1), `52 ${viewport.width}px 文案未被截断`)
      assert.ok(geometry[1].right <= viewport.width + 0.5 && geometry[0].left >= 0, `53 ${viewport.width}px 按钮不溢出视口`)

      // 标题仍然居中（X 不占位、不把标题挤偏）。
      const head = await page.evaluate(() => {
        const title = document.querySelector('.modalHead h2')!.getBoundingClientRect()
        const body = document.querySelector('.modalBody')!.getBoundingClientRect()
        return { titleCenter: title.left + title.width / 2, bodyCenter: body.left + body.width / 2 }
      })
      assert.ok(Math.abs(head.titleCenter - head.bodyCenter) <= 1, `54 ${viewport.width}px 标题保持居中`)

      if (viewport.width === 390) await page.screenshot({ path: join(OUT, 'result-dialog-390.png') })
      if (viewport.width === 360) await page.screenshot({ path: join(OUT, 'result-dialog-360.png') })
      if (viewport.width === 1280) await page.screenshot({ path: join(OUT, 'result-dialog-1280.png') })
      await context.close()
    }
    await mkdir(OUT, { recursive: true })
  } finally {
    await browser.close()
  }
})

test('系统深色模式 × 网页主题四种组合：纸面配色一致、对比度达标、无强制反色', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const readings: Record<string, unknown>[] = []
    for (const colorScheme of ['light', 'dark'] as const) {
      for (const theme of ['light', 'midnight'] as const) {
        const { page, context } = await open(browser, { colorScheme, theme })
        const idle = await skipVisual(page).evaluate((node) => {
          const style = getComputedStyle(node)
          return { background: style.backgroundColor, border: style.borderTopColor }
        })
        assert.deepEqual(idle, { background: 'rgb(251, 246, 234)', border: 'rgb(155, 124, 82)' }, `63 ${colorScheme}/${theme} 未勾选时复选框为牛皮纸底 + 金色描边`)
        await toggleSkip(page)
        await page.getByRole('button', { name: '顺一手' }).click()
        await resultDialog(page).waitFor({ state: 'visible' })
        await page.waitForTimeout(150)

        const computed = await page.evaluate(READ_THEME) as {
          modal: { scheme: string; background: string }; body: { background: string; border: string }
          primary: { background: string; color: string }; plain: { background: string; color: string; border: string }
          close: { color: string }; checkbox: { background: string }; label: { color: string }
          rootScheme: string; contrast: { plain: number; primary: number; border: number; label: number }
        }
        const { plain, primary, label, border } = computed.contrast
        readings.push({ colorScheme, theme, ...computed, contrast: { plain, primary, label, border } })

        assert.ok(plain >= 4.5, `55 ${colorScheme}/${theme} 不留言文字对比度 ${plain.toFixed(2)} ≥ 4.5`)
        assert.ok(primary >= 4.5, `56 ${colorScheme}/${theme} 匿名留言文字对比度 ${primary.toFixed(2)} ≥ 4.5`)
        assert.ok(label >= 4.5, `57 ${colorScheme}/${theme} 勾选框文字对比度 ${label.toFixed(2)} ≥ 4.5`)
        assert.ok(border >= 3, `58 ${colorScheme}/${theme} 按钮描边对比度 ${border.toFixed(2)} ≥ 3`)
        assert.equal((computed.plain as { background: string }).background, 'rgb(251, 246, 234)', `59 ${colorScheme}/${theme} 次要按钮保持纸色底（深色模式不再消失）`)
        assert.equal((computed.plain as { border: string }).border, 'rgb(155, 124, 82)', `60 ${colorScheme}/${theme} 次要按钮描边可见`)
        assert.equal((computed.plain as { color: string }).color, 'rgb(23, 23, 23)', `61 ${colorScheme}/${theme} 次要按钮文字为深棕`)
        assert.equal((computed.modal as { scheme: string }).scheme, 'light', `62 ${colorScheme}/${theme} 弹窗声明 color-scheme:light`)
        assert.equal(computed.checkbox.background, 'rgb(23, 23, 23)', `63b ${colorScheme}/${theme} 勾选后为深棕底不影响可读性`)
        assert.equal(computed.body.background, 'rgb(241, 231, 213)', `63c ${colorScheme}/${theme} 纸面底色不变`)
        assert.equal(computed.body.border, 'rgb(155, 124, 82)', `63d ${colorScheme}/${theme} 纸面描边不变`)
        if (colorScheme === 'dark' && theme === 'midnight') await page.screenshot({ path: join(OUT, 'result-dialog-390-dark-midnight.png') })
        if (colorScheme === 'dark' && theme === 'light') await page.screenshot({ path: join(OUT, 'result-dialog-390-system-dark.png') })
        if (colorScheme === 'light' && theme === 'light') await page.screenshot({ path: join(OUT, 'result-dialog-390-system-light.png') })
        await context.close()
      }
    }
    // 64 四种组合必须完全一致：这是「切换 E院主题无效、只有关掉系统深色才恢复」的回归护栏。
    // <dialog> 外壳只做定位（纸面在 .modalBody 上），所以对比的是用户真正看到的层。
    const normalize = (row: Record<string, unknown>) => JSON.stringify({
      body: row.body, primary: row.primary, plain: row.plain, close: row.close, checkbox: row.checkbox, label: row.label,
      scheme: (row.modal as { scheme: string }).scheme,
    })
    await mkdir(OUT, { recursive: true })
    await writeFile(join(OUT, 'theme-matrix.json'), JSON.stringify(readings, null, 2))
    const signatures = new Set(readings.map(normalize))
    assert.equal(signatures.size, 1, '64 四种主题组合下纸面配色完全相同')
  } finally {
    await browser.close()
  }
})

test('抓捕与记录局部更新不再把页面拉回顶部', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const records = Array.from({ length: 24 }, (_, index) => round(`record-${index}`, {
      createdAt: new Date(Date.now() - index * 60_000).toISOString(),
      result: index === 20 ? null : 'FAILED',
      canCapture: index === 20,
      person: { uid: 3000 + index, nickname: `院友${index}`, avatarUrl: null },
    }))
    const { page, context } = await open(browser, { viewport: { width: 390, height: 640 }, records })
    await page.getByRole('button', { name: '谁顺了我' }).click()
    await page.locator('#shun-record-record-20').waitFor()

    // 滚到目标记录附近，再展开调查、确认抓捕。
    // 两处点击都用 DOM click：Playwright 的自动滚动会把锚点行带离原位，
    // 那样测到的就不是应用自身的滚动行为了。
    await page.evaluate(() => {
      const node = document.getElementById('shun-record-record-20')!
      window.scrollBy(0, node.getBoundingClientRect().top - 240)
    })
    const read = `(() => ({ scrollY: window.scrollY,
      top: document.getElementById('shun-record-record-20').getBoundingClientRect().top,
      rows: document.querySelectorAll('[id^="shun-record-"]').length }))()`
    const before = await page.evaluate(read) as { scrollY: number; top: number; rows: number }
    assert.ok(before.scrollY > 0, '65 已滚动到记录位置')

    await page.evaluate(() => (document.querySelector('#shun-record-record-20 button') as HTMLButtonElement).click())
    await page.locator('#shun-capture').waitFor({ state: 'visible' })
    const opened = await page.evaluate(read) as { scrollY: number; top: number; rows: number }
    assert.ok(Math.abs(opened.top - before.top) <= 1, `66 展开调查面板后锚点行位置不变（${opened.top.toFixed(1)} vs ${before.top.toFixed(1)}）`)
    assert.ok(Math.abs(opened.scrollY - before.scrollY) <= 1, '67 展开调查面板后不改变滚动位置')

    await page.evaluate(() => {
      (document.querySelector('#shun-capture input[type="radio"]') as HTMLInputElement).click()
    })
    await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('#shun-capture button'))
      ;(buttons.find((node) => node.textContent?.includes('确认抓捕')) as HTMLButtonElement).click()
    })
    await page.locator('#shun-caught').waitFor({ state: 'visible' })
    await page.waitForTimeout(250)
    const after = await page.evaluate(read) as { scrollY: number; top: number; rows: number }
    assert.ok(after.scrollY > 0, `68 确认抓捕后页面没有回到顶部（scrollY=${after.scrollY}）`)
    assert.ok(Math.abs(after.scrollY - before.scrollY) <= 1, `69 确认抓捕后滚动位置不变（${after.scrollY} vs ${before.scrollY}）`)
    assert.ok(Math.abs(after.top - before.top) <= 1, `70 确认抓捕后锚点行在视口中的位置不变（${after.top.toFixed(1)} vs ${before.top.toFixed(1)}）`)
    assert.equal(after.rows, before.rows, '71 记录列表没有被整块卸载（局部更新）')
    assert.ok(await page.locator('#shun-caught').isVisible(), '72 抓捕结果就地展开')

    // 72 用户主动滚动后不会被强制拉回。
    await page.evaluate(() => window.scrollBy(0, -180))
    const userScroll = await page.evaluate(() => window.scrollY)
    await page.waitForTimeout(900)
    assert.ok(Math.abs(await page.evaluate(() => window.scrollY) - userScroll) <= 1, '72 用户主动滚动后不被强制拉回')
    await page.screenshot({ path: join(OUT, 'scroll-position-after-capture.png') })
    await context.close()
  } finally {
    await browser.close()
  }
})

test('WebKit 实际渲染同样通过（勾选框、弹窗布局、系统深色）', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('webkit')
  try {
    for (const colorScheme of ['light', 'dark'] as const) {
      const { page, context } = await open(browser, { colorScheme, viewport: { width: 390, height: 844 } })
      assert.equal(await skipBox(page).isChecked(), false, `73 WebKit ${colorScheme} 默认未勾选`)
      const box = await skipVisual(page).evaluate((node) => {
        const style = getComputedStyle(node)
        const rect = node.getBoundingClientRect()
        return { width: rect.width, height: rect.height, background: style.backgroundColor, border: style.borderTopColor }
      })
      assert.deepEqual(box, { width: 18, height: 18, background: 'rgb(251, 246, 234)', border: 'rgb(155, 124, 82)' }, `74 WebKit ${colorScheme} 复选框纸面样式一致`)
      await toggleSkip(page)
      await page.getByRole('button', { name: '顺一手' }).click()
      await resultDialog(page).waitFor({ state: 'visible' })
      assert.equal(await pickWindow(page).count(), 0, `75 WebKit ${colorScheme} 勾选后不弹道具窗`)
      const geometry = await page.locator('.resultActions button').evaluateAll((nodes) => nodes.map((node) => {
        const rect = node.getBoundingClientRect()
        return { top: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height), right: rect.right }
      }))
      assert.equal(geometry[0].top, geometry[1].top, `76 WebKit ${colorScheme} 两个按钮同一行`)
      assert.equal(geometry[0].width, geometry[1].width, `77 WebKit ${colorScheme} 两个按钮等宽`)
      assert.ok(geometry[1].right <= 391, `78 WebKit ${colorScheme} 按钮不溢出视口`)
      assert.ok(await contrast(page, '.resultActions button:not(.primary)') >= 4.5, `79 WebKit ${colorScheme} 次要按钮文字对比度达标`)
      if (colorScheme === 'dark') await page.screenshot({ path: join(OUT, 'result-dialog-webkit-dark-390.png') })
      await context.close()
    }
  } finally {
    await browser.close()
  }
})

test('全站同类纸面控件在系统深色下不变色（弹窗、输入框、按钮审计）', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page, context } = await open(browser, { colorScheme: 'dark', theme: 'midnight' })
    await page.getByRole('button', { name: '顺一手' }).click()
    await pickWindow(page).waitFor({ state: 'visible' })
    const audit = await page.evaluate(AUDIT) as { selector: string; background: string; color: string; scheme: string; ratio: number }[]
    for (const row of audit) {
      assert.notEqual(row.background, 'rgb(15, 20, 27)', `80 ${row.selector} 不应被黑夜主题改成深色底`)
      const ratio = await contrast(page, row.selector)
      assert.ok(ratio >= 4.5, `81 ${row.selector} 对比度 ${ratio.toFixed(2)} ≥ 4.5`)
    }
    await page.screenshot({ path: join(OUT, 'pick-dialog-system-dark.png') })
    await context.close()
  } finally {
    await browser.close()
  }
})

test('记录标签切换时从长列表到空列表也不会闪回上方', { skip: !QA, timeout: 90000 }, async () => {
  const browser = await launch('chromium')
  try {
    for (const width of [360, 390, 430, 1366]) {
      const records = Array.from({ length: 13 }, (_, i) => round('tab-record-' + i, { result: 'SUCCESS', recovered: 6 }))
      const { page, context } = await open(browser, { viewport: { width, height: 720 }, records })
      const outgoing = page.getByRole('button', { name: '我顺了谁' })
      const incoming = page.getByRole('button', { name: '谁顺了我' })
      await page.locator('#shun-record-tab-record-0').waitFor()
      await page.evaluate(() => {
        const records = document.getElementById('shun-records')!
        window.scrollBy({ top: records.getBoundingClientRect().top - 24, behavior: 'instant' })
      })
      const sample = () => page.evaluate(() => ({ y: window.scrollY,
        top: document.getElementById('shun-records')!.getBoundingClientRect().top }))
      const before = await sample()
      assert.ok(before.y > 130)
      await page.evaluate(() => { (window as unknown as { __qa: { delay: number } }).__qa.delay = 320 })
      // DOM click avoids Playwright's intentional auto-scroll, and each real
      // frame is sampled during fetching to detect even a transient clamp.
      const collect = page.evaluate(async () => {
        const points: number[] = []
        for (let frame = 0; frame < 36; frame++) {
          await new Promise(requestAnimationFrame)
          points.push(window.scrollY)
        }
        return points
      })
      await incoming.evaluate(el => (el as HTMLButtonElement).click())
      await page.getByText('暂时没有需要调查的记录。').waitFor()
      const points = await collect
      const empty = await sample()
      assert.ok(Math.abs(empty.top - before.top) < 2, 'empty page anchors the tabs ' + JSON.stringify({ width, before, empty }))
      assert.ok(points.every(y => Math.abs(y - before.y) < 2), 'no frame flashes the upper page ' + JSON.stringify({ width, before, points }))
      await outgoing.evaluate(el => (el as HTMLButtonElement).click())
      await page.locator('#shun-record-tab-record-0').waitFor()
      assert.ok(Math.abs((await sample()).top - before.top) < 2, 'scroll remains stable on returning to populated tab')
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
      assert.equal((await sample()).y, 0, 'manual return to top is not blocked')
      await context.close()
    }
  } finally {
    await browser.close()
  }
})


test('顺一手结果弹窗在手机可视区域居中且四角边框完整', { skip: !QA, timeout: 120000 }, async () => {
  for (const engine of ['chromium', 'webkit'] as const) {
    const browser = await launch(engine)
    try {
      for (const [width, theme] of [[360, 'light'], [390, 'midnight'], [430, 'light']] as const) {
        const { page, context } = await open(browser, { viewport: { width, height: 720 }, theme,
          colorScheme: theme === 'midnight' ? 'dark' : 'light', reduced: true })
        await toggleSkip(page)
        await page.getByRole('button', { name: '顺一手', exact: true }).click()
        const dialog = resultDialog(page)
        await dialog.waitFor()
        const geometry = await dialog.evaluate(el => {
          const b = el.getBoundingClientRect(), css = getComputedStyle(el)
          return { x: b.left + b.width / 2, y: b.top + b.height / 2, sw: innerWidth, sh: innerHeight,
            top: b.top, bottom: b.bottom,
            border: [css.borderTopWidth, css.borderRightWidth, css.borderBottomWidth, css.borderLeftWidth],
            radii: [css.borderTopLeftRadius, css.borderTopRightRadius, css.borderBottomLeftRadius, css.borderBottomRightRadius],
          }
        })
        assert.ok(Math.abs(geometry.x - geometry.sw / 2) < 2 && Math.abs(geometry.y - geometry.sh / 2) < 2, JSON.stringify({ engine, width, theme, geometry }))
        assert.ok(geometry.top >= 10 && geometry.bottom <= geometry.sh - 10)
        assert.deepEqual(geometry.border, ['1px', '1px', '1px', '1px'])
        assert.deepEqual(geometry.radii, ['13px', '13px', '13px', '13px'])
        if (engine === 'chromium' && width === 390) await page.screenshot({ path: join(OUT, 'take-result-centered-390-midnight.png') })
        await context.close()
      }
    } finally {
      await browser.close()
    }
  }
})


test('百宝箱居中且原生和降级模式均可点击遮罩关闭', { skip: !QA, timeout: 120000 }, async () => {
  for (const engine of ['chromium', 'webkit'] as const) {
    const browser = await launch(engine)
    try {
      for (const fallback of [false, true]) {
        const { page, context } = await open(browser, { viewport: { width: 390, height: 720 }, theme: 'midnight', colorScheme: 'dark', reduced: true })
        if (fallback) await page.evaluate(() => {
          Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { value: undefined, configurable: true })
        })
        const launchBox = page.getByRole('button', { name: /百宝箱 ·/ })
        const dialog = page.locator('dialog[aria-labelledby="shun-item-title"]')
        await launchBox.click()
        await dialog.waitFor()
        const pos = await dialog.evaluate(el => {
          const b = el.getBoundingClientRect()
          return { x: b.left + b.width / 2 - innerWidth / 2, y: b.top + b.height / 2 - innerHeight / 2,
            above: b.top, legacy: el.getAttribute('data-dialog-fallback') === 'true' }
        })
        assert.ok(Math.abs(pos.x) < 2 && Math.abs(pos.y) < 2 && pos.above > 10, JSON.stringify({ engine, fallback, pos }))
        assert.equal(pos.legacy, fallback)
        await dialog.getByRole('button', { name: '任我顺 详情', exact: true }).click()
        assert.equal(await dialog.isVisible(), true, 'inside selection does not dismiss')
        await page.mouse.click(4, 4)
        await dialog.waitFor({ state: 'hidden' })
        await launchBox.click()
        await dialog.getByRole('button', { name: '关闭百宝箱', exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
        await context.close()
      }
    } finally {
      await browser.close()
    }
  }
})
