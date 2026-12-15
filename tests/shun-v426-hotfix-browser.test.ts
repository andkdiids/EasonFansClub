import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { chromium, webkit, type Browser, type BrowserContext, type Page } from 'playwright'

/**
 * V4.2.6 真实浏览器验收（Chromium + WebKit）。
 * 与 V4.2.5 相同的 harness：组件由 esbuild 从真实源码打包，CSS Module 用恒等
 * 类名映射，网络由页面内 fetch 桩提供；不依赖数据库。真机微信无法在本机
 * 执行，交付报告如实标 NOT_RUN。
 */
const QA = process.env.SHUN_V426_QA === '1'
const OUT = process.env.SHUN_V426_QA_OUTPUT || join(process.cwd(), 'artifacts/evidence/shun-v426-hotfix')

const ITEMS = [
  { code: 'EXTRA_ATTEMPT', name: '顺手牵羊', description: '增加一次今天的主动顺取机会。', icon: 'M4 12h16', rarity: '普通', enabled: true, available: 1, pending: 0 },
  { code: 'FRIEND_GIFT', name: '天使的礼物', description: '随机送给一位通讯录好友一份礼物，你也将收到一份随机回礼。', icon: 'M3 9h18', rarity: '稀有', enabled: true, available: 2, pending: 0 },
  { code: 'EXTRA_SUSPECT', name: '十面埋伏', description: '抓捕多一个嫌疑人', icon: 'M12 3h18', rarity: '珍藏', enabled: true, available: 1, pending: 0 },
  { code: 'REVENGE', name: '最佳损友', description: '反向顺取一位好友', icon: 'M20 5v7', rarity: '普通', enabled: true, available: 1, pending: 0 },
  { code: 'TARGET_FRIEND', name: '任我顺', description: '指定一位好友顺取', icon: 'M12 2v4', rarity: '稀有', enabled: true, available: 2, pending: 0 },
  { code: 'DOUBLE_AMOUNT', name: '碌卡', description: '本次金额翻倍', icon: 'M3 6h18', rarity: '普通', enabled: true, available: 1, pending: 0 },
  { code: 'RETRY_CAPTURE', name: '时光倒流', description: '重掷一次抓捕结果', icon: 'M5 9a8 8', rarity: '珍藏', enabled: true, available: 0, pending: 0 },
]
const boxData = () => ({
  enabled: true, total: ITEMS.reduce((sum, item) => sum + item.available + item.pending, 0),
  items: ITEMS, history: [],
  guide: { dailyMain: true, weekly: {}, community: true, dailyMax: 3, drops: {}, giftsReceived: 0, extraAttempts: 0, commentMinChars: 5, giftEnabled: true, giftPool: [] },
})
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
const FRIENDS = Array.from({ length: 40 }, (_, index) => ({
  id: `f-${String(index + 1).padStart(3, '0')}`, uid: index + 1,
  nickname: `好友${index + 1}`, displayName: `好友${index + 1}`,
  remark: null, avatarUrl: null,
}))

let bundle: { js: string; css: string } | null = null
async function build() {
  if (bundle) return bundle
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
  }
  const cssChunks: string[] = []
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
          cssChunks.push(await readFile(args.path, 'utf8'))
          return { contents: 'export default new Proxy({}, { get: (_t, key) => (typeof key === "string" ? key : "") })', loader: 'js' }
        })
      },
    }],
  })
  bundle = { js: result.outputFiles[0].text, css: cssChunks.join('\n') }
  return bundle
}

const MOCK = `
window.__qa = { gifts: 0, giftRequests: [], attempts: 0, friendQueries: [], delay: 0, failGift: false }
const json = (body, status) => new Response(JSON.stringify(body), { status: status || 200, headers: { 'content-type': 'application/json' } })
const wait = () => window.__qa.delay ? new Promise((done) => setTimeout(done, window.__qa.delay)) : Promise.resolve()
const ITEMS = ${JSON.stringify(ITEMS)}
const FRIENDS = ${JSON.stringify(FRIENDS)}
window.fetch = async (input, init) => {
  await wait()
  const qa = window.__qa
  const url = new URL(typeof input === 'string' ? input : input.url, location.href)
  const path = url.pathname
  if (path.endsWith('/shun-master/status')) return json(${JSON.stringify(STATUS)})
  if (path.endsWith('/shun-master/items')) return json(${JSON.stringify(boxData())})
  if ((path.endsWith('/records') || path.endsWith('/record-pages'))) return json({ records: [], focused: null, nextCursor: null, windowAt: new Date().toISOString() })
  if (path.endsWith('/target-friends')) {
    const q = url.searchParams.get('q') || ''
    qa.friendQueries.push(q)
    const matched = FRIENDS.filter((friend) => !q || friend.nickname.includes(q) || String(friend.uid).includes(q))
    const offset = Number(url.searchParams.get('cursor') || 0)
    const page = matched.slice(offset, offset + 30)
    return json({ friends: page, total: matched.length, nextCursor: offset + 30 < matched.length ? String(offset + 30) : null })
  }
  if (path.endsWith('/attempt')) { qa.attempts += 1; return json(${JSON.stringify(round('round-1'))}) }
  if (path.endsWith('/gift')) {
    qa.giftRequests.push(JSON.parse(init.body).requestId)
    if (qa.failGift) return json({ message: '赠礼服务暂时不可用，请稍后再试。' }, 503)
    qa.gifts += 1
    return json({ id: 'gift-' + qa.gifts, name: '十面埋伏', rewardName: '碌卡', receiver: { nickname: '幸运EF', avatarUrl: null } })
  }
  if (path.endsWith('/extra-attempt') || path.endsWith('/pending-item')) return json({ ok: true })
  if (path.includes('/notify')) return json({ status: 'NOTIFIED' })
  if (path.includes('/letter')) return json({ status: 'SENT_LETTER' })
  return json({ message: 'not mocked: ' + path }, 404)
}
`

async function launch(engine: 'chromium' | 'webkit') {
  return engine === 'webkit' ? webkit.launch() : chromium.launch()
}

async function open(browser: Browser, options: {
  engine?: 'chromium' | 'webkit'
  width?: number; height?: number
  theme?: 'light' | 'midnight'; colorScheme?: 'light' | 'dark'
  legacyDialog?: boolean
} = {}) {
  const { js, css } = await build()
  const globals = await readFile(join(process.cwd(), 'app/globals.css'), 'utf8')
  const context: BrowserContext = await browser.newContext({
    viewport: { width: options.width ?? 390, height: options.height ?? 844 },
    colorScheme: options.colorScheme ?? 'light',
    reducedMotion: 'reduce',
  })
  await context.addInitScript({ content: MOCK })
  if (options.legacyDialog) {
    await context.addInitScript(() => {
      delete (HTMLDialogElement.prototype as { showModal?: () => void }).showModal
      delete (HTMLDialogElement.prototype as { close?: () => void }).close
    })
  }
  await context.route('http://shun-v426.test/', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <style>${globals}</style><style>${css}</style><body><main id="host"><div id="root"></div></main></body>`,
  }))
  const page = await context.newPage()
  await page.goto('http://shun-v426.test/')
  await page.evaluate((theme) => { if (theme === 'midnight') document.documentElement.dataset.theme = 'midnight' }, options.theme ?? 'light')
  await page.addScriptTag({ content: js })
  await page.locator('.panel').first().waitFor()
  return { page, context }
}

const qa = (page: Page) => page.evaluate(() => (window as unknown as {
  __qa: { gifts: number; giftRequests: string[]; attempts: number; friendQueries: string[]; delay: number; failGift: boolean }
}).__qa)
const boxDialog = (page: Page) => page.locator('dialog[aria-labelledby="shun-item-title"]')

/** 完整打开百宝箱并进入天使的礼物详情。 */
async function openGiftDetail(page: Page) {
  await page.getByRole('button', { name: /百宝箱/ }).first().click()
  const box = boxDialog(page)
  await box.getByRole('list', { name: '道具图鉴' }).waitFor()
  await box.getByRole('button', { name: '天使的礼物 详情' }).click()
  await box.getByRole('button', { name: '随机赠送' }).waitFor()
  return box
}

async function assertHorizontalPair(page: Page, first: import('playwright').Locator, second: import('playwright').Locator, label: string) {
  const a = await first.boundingBox()
  const b = await second.boundingBox()
  assert.ok(a && b, `${label} 两个按钮都可见`)
  assert.ok(Math.abs(a.width - b.width) < 1 && Math.abs(a.height - b.height) < 1, `${label} 等宽等高`)
  assert.ok(Math.abs(a.y - b.y) < 1, `${label} 横向排列`)
  assert.ok(a.height >= 44, `${label} 高度不小于 44`)
}

test('随机赠送立即进入二次确认；确认后送达并可返回百宝箱', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page, context } = await open(browser, { engine: 'chromium', width: 390, height: 844 })
    await mkdir(OUT, { recursive: true })
    const box = await openGiftDetail(page)
    await page.screenshot({ path: join(OUT, 'v426-gift-detail-chromium-390.png') })

    // 详情页两个动作按钮：随机赠送（主）/ 返回，横向等宽直角。
    await assertHorizontalPair(page,
      box.getByRole('button', { name: '随机赠送' }),
      box.getByRole('button', { name: '返回', exact: true }), '详情动作')

    // P0-1：点随机赠送必须立刻出现确认页，不需要再点返回。
    await box.getByRole('button', { name: '随机赠送' }).click()
    const confirmHeading = box.getByText('送出一份礼物，也为自己收获一份惊喜。')
    await confirmHeading.waitFor()
    assert.equal(await box.getByRole('button', { name: '随机赠送' }).count(), 0, '确认页不被详情页遮挡')
    assert.equal((await qa(page)).giftRequests.length, 0, '点击随机赠送本身不发请求、不扣库存')
    await page.screenshot({ path: join(OUT, 'v426-gift-confirm-chromium-390.png') })

    // 再想想 → 回到详情。
    await box.getByRole('button', { name: '再想想' }).click()
    await box.getByRole('button', { name: '随机赠送' }).waitFor()

    // 再次随机赠送 → 确认赠送 → 送达。
    await box.getByRole('button', { name: '随机赠送' }).click()
    await confirmHeading.waitFor()
    await assertHorizontalPair(page,
      box.getByRole('button', { name: '确认赠送' }),
      box.getByRole('button', { name: '再想想' }), '确认动作')
    await box.getByRole('button', { name: '确认赠送' }).click()
    await box.getByText('礼物已送达！').waitFor()
    assert.equal((await qa(page)).gifts, 1)
    await box.getByText('幸运EF').waitFor()
    await box.getByText('你也收到了').waitFor()
    await page.screenshot({ path: join(OUT, 'v426-gift-delivered-chromium-390.png') })

    // P0-2：结果页底部「返回百宝箱 / 关闭」横向等宽直角。
    await assertHorizontalPair(page,
      box.getByRole('button', { name: '返回百宝箱' }),
      box.getByRole('button', { name: '关闭', exact: true }), '结果动作')
    await box.getByRole('button', { name: '返回百宝箱' }).click()
    await box.getByRole('list', { name: '道具图鉴' }).waitFor()
    assert.equal(await box.getByText('礼物已送达！').count(), 0, '返回列表后不再显示旧结果')
    await page.screenshot({ path: join(OUT, 'v426-back-to-list-chromium-390.png') })

    // 连续第二次独立赠礼：新的幂等键，服务端记两笔。
    await box.getByRole('button', { name: '天使的礼物 详情' }).click()
    await box.getByRole('button', { name: '随机赠送' }).click()
    await confirmHeading.waitFor()
    await box.getByRole('button', { name: '确认赠送' }).click()
    await box.getByText('礼物已送达！').waitFor()
    assert.equal((await qa(page)).gifts, 2)
    const requests = (await qa(page)).giftRequests
    assert.equal(requests.length, 2)
    assert.notEqual(requests[0], requests[1], '两次独立赠礼使用不同幂等键')
    await context.close()
  } finally {
    await browser.close()
  }
})

test('赠送成功后关闭与 × 行为一致；重开默认我的道具且无残留', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page } = await open(browser, { engine: 'chromium', width: 390, height: 844 })
    const box = await openGiftDetail(page)
    await box.getByRole('button', { name: '随机赠送' }).click()
    await box.getByText('送出一份礼物，也为自己收获一份惊喜。').waitFor()

    // 列表头部只剩 ×，不再有重复「关闭」文字按钮。
    assert.equal(await box.getByRole('button', { name: '关闭', exact: true }).count(), 0, '列表视图无第二个关闭按钮')
    const closeX = box.getByRole('button', { name: '关闭百宝箱' })
    const xBox = await closeX.boundingBox()
    assert.ok(xBox && xBox.width >= 44 && xBox.height >= 44, '× 热区至少 44×44')

    // 结果页 → 底部关闭。
    await box.getByRole('button', { name: '确认赠送' }).click()
    await box.getByText('礼物已送达！').waitFor()
    await box.getByRole('button', { name: '关闭', exact: true }).click()
    await box.waitFor({ state: 'hidden' })

    // 重开：默认我的道具，无旧结果，可继续使用其他道具。
    await page.getByRole('button', { name: /百宝箱/ }).first().click()
    await box.getByRole('list', { name: '道具图鉴' }).waitFor()
    assert.equal(await box.getByText('礼物已送达！').count(), 0)
    await box.getByRole('button', { name: '碌卡 详情' }).click()
    await box.getByRole('button', { name: '设为待生效' }).waitFor()
    await box.getByRole('button', { name: '返回', exact: true }).click()

    // 第二轮：结果页 → 右上角 ×，行为一致。
    await box.getByRole('button', { name: '天使的礼物 详情' }).click()
    await box.getByRole('button', { name: '随机赠送' }).click()
    await box.getByText('送出一份礼物，也为自己收获一份惊喜。').waitFor()
    await box.getByRole('button', { name: '确认赠送' }).click()
    await box.getByText('礼物已送达！').waitFor()
    await closeX.click()
    await box.waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: /百宝箱/ }).first().click()
    await box.getByRole('list', { name: '道具图鉴' }).waitFor()
    assert.equal(await box.getByText('礼物已送达！').count(), 0)
    assert.equal(await box.getByRole('tab', { name: '我的道具' }).getAttribute('aria-selected'), 'true')
  } finally {
    await browser.close()
  }
})

test('请求中关闭与重新打开：陈旧响应不强切结果页，库存照常刷新', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page } = await open(browser, { engine: 'chromium', width: 390, height: 844 })
    const box = await openGiftDetail(page)
    await page.evaluate(() => { (window as unknown as { __qa: { delay: number } }).__qa.delay = 400 })
    await box.getByRole('button', { name: '随机赠送' }).click()
    await box.getByText('送出一份礼物，也为自己收获一份惊喜。').waitFor()
    await box.getByRole('button', { name: '确认赠送' }).click()
    await box.getByText('正在送出这份惊喜…').waitFor()
    // 请求期间关闭：不重复点击、不报错。
    await box.getByRole('button', { name: '关闭百宝箱' }).click()
    await box.waitFor({ state: 'hidden' })
    // 等响应落地（服务端已结算，但展示态被丢弃）。
    await page.waitForTimeout(900)
    await page.getByRole('button', { name: /百宝箱/ }).first().click()
    await box.getByRole('list', { name: '道具图鉴' }).waitFor()
    assert.equal(await box.getByText('礼物已送达！').count(), 0, '重开不得显示陈旧结果页')
    assert.equal((await qa(page)).gifts, 1, '服务端结算已完成一次')
    assert.equal(await box.getByRole('listitem').count(), 7, '库存列表完整刷新')
    // 确认页重复点击保护：延迟期间连点只发一笔。
    await page.evaluate(() => { (window as unknown as { __qa: { delay: number } }).__qa.delay = 250 })
    await box.getByRole('button', { name: '天使的礼物 详情' }).click()
    await box.getByRole('button', { name: '随机赠送' }).click()
    await box.getByText('送出一份礼物，也为自己收获一份惊喜。').waitFor()
    const confirm = box.getByRole('button', { name: '确认赠送' })
    await confirm.click()
    await confirm.click({ force: true }).catch(() => {})
    await page.waitForTimeout(600)
    assert.equal((await qa(page)).giftRequests.length, 2, '重复点击确认只提交一笔请求')
  } finally {
    await browser.close()
  }
})

test('赠礼失败：明确原因展示并恢复可操作状态，不扣库存', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page } = await open(browser, { engine: 'chromium', width: 390, height: 844 })
    const box = await openGiftDetail(page)
    await page.evaluate(() => { (window as unknown as { __qa: { failGift: boolean } }).__qa.failGift = true })
    await box.getByRole('button', { name: '随机赠送' }).click()
    await box.getByText('送出一份礼物，也为自己收获一份惊喜。').waitFor()
    await box.getByRole('button', { name: '确认赠送' }).click()
    await box.getByText('赠礼服务暂时不可用，请稍后再试。').waitFor()
    assert.equal((await qa(page)).gifts, 0, '失败不结算')
    // 恢复可操作：改 mock 后重试成功。
    await page.evaluate(() => { (window as unknown as { __qa: { failGift: boolean } }).__qa.failGift = false })
    await box.getByRole('button', { name: '确认赠送' }).click()
    await box.getByText('礼物已送达！').waitFor()
    assert.equal((await qa(page)).gifts, 1)
  } finally {
    await browser.close()
  }
})

test('七种道具视图回归与任我顺好友选择子页保持 V4.2.5 行为', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page } = await open(browser, { engine: 'chromium', width: 390, height: 844 })
    await page.getByRole('button', { name: /百宝箱/ }).first().click()
    const box = boxDialog(page)
    await box.getByRole('list', { name: '道具图鉴' }).waitFor()
    assert.equal(await box.getByRole('listitem').count(), 7)
    // 获取方式 / 历史记录两个 tab 正常。
    await box.getByRole('tab', { name: '获取方式' }).click()
    await box.getByText('好友赠礼').waitFor()
    await box.getByRole('tab', { name: '我的道具' }).click()
    // 任我顺：详情 → 选择好友独立子页 → 返回。
    await box.getByRole('button', { name: '任我顺 详情' }).click()
    await box.getByRole('button', { name: '选择好友' }).click()
    await box.getByRole('heading', { name: '选择好友' }).waitFor()
    await box.getByRole('textbox', { name: '搜索好友' }).fill('好友2')
    await box.getByRole('button', { name: /好友2/ }).first().waitFor()
    await box.getByRole('button', { name: '返回百宝箱' }).click()
    await box.getByRole('list', { name: '道具图鉴' }).waitFor()
    assert.equal(await box.getByRole('heading', { name: '选择好友' }).count(), 0, '返回后好友子页卸载')
    // 时光倒流/最佳损友：详情可打开、可返回，无状态残留。
    await box.getByRole('button', { name: '时光倒流 详情' }).click()
    await box.getByText('在符合条件的历史记录中使用').waitFor()
    await box.getByRole('button', { name: '返回', exact: true }).click()
    await box.getByRole('button', { name: '最佳损友 详情' }).click()
    await box.getByText('反向顺取一位好友').waitFor()
    await box.getByRole('button', { name: '返回', exact: true }).click()
    await box.getByRole('list', { name: '道具图鉴' }).waitFor()
  } finally {
    await browser.close()
  }
})

test('多视口与旧 WebKit dialog 降级：核心赠礼流程可用', { skip: !QA, timeout: 600000 }, async () => {
  const browser = await launch('chromium')
  try {
    for (const [engine, width, height, legacy] of [
      ['chromium', 360, 780, false], ['chromium', 430, 900, false],
      ['chromium', 1280, 900, false], ['chromium', 1440, 900, false],
      ['chromium', 390, 560, false], ['webkit', 390, 844, false], ['webkit', 390, 844, true],
    ] as const) {
      const engineBrowser = engine === 'webkit' ? await launch('webkit') : browser
      try {
        const { page } = await open(engineBrowser, {
          engine, width, height, legacyDialog: legacy,
          theme: width >= 1280 ? 'midnight' : 'light',
        })
        const box = await openGiftDetail(page)
        await box.getByRole('button', { name: '随机赠送' }).click()
        await box.getByText('送出一份礼物，也为自己收获一份惊喜。').waitFor()
        await box.getByRole('button', { name: '确认赠送' }).click()
        await box.getByText('礼物已送达！').waitFor()
        await box.getByRole('button', { name: '返回百宝箱' }).click()
        await box.getByRole('list', { name: '道具图鉴' }).waitFor()
        const fits = await box.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)
        assert.ok(fits, `${engine}/${width}${legacy ? '/legacy' : ''} 无横向溢出`)
      } finally {
        if (engine === 'webkit') await engineBrowser.close()
      }
    }
  } finally {
    await browser.close()
  }
})

test('深浅色四组合：纸面按钮文字始终可读', { skip: !QA, timeout: 600000 }, async () => {
  const browser = await launch('chromium')
  try {
    for (const theme of ['light', 'midnight'] as const) {
      for (const colorScheme of ['light', 'dark'] as const) {
        const { page } = await open(browser, { engine: 'chromium', width: 390, height: 844, theme, colorScheme })
        const box = await openGiftDetail(page)
        await box.getByRole('button', { name: '随机赠送' }).click()
        await box.getByText('送出一份礼物，也为自己收获一份惊喜。').waitFor()
        const style = await box.getByRole('button', { name: '确认赠送' }).evaluate((node) => {
          const computed = getComputedStyle(node)
          return { bg: computed.backgroundColor, color: computed.color, radius: computed.borderRadius }
        })
        assert.notEqual(style.bg, style.color, `${theme}/${colorScheme} 主按钮文字与背景不同色`)
        assert.equal(style.radius, '0px', `${theme}/${colorScheme} 直角按钮`)
        await page.screenshot({ path: join(OUT, `v426-confirm-${theme}-${colorScheme}.png`) })
      }
    }
  } finally {
    await browser.close()
  }
})

test('任我顺好友页不被 VisualViewport 瞬态异常高度压成暗屏金线', { skip: !QA, timeout: 300000 }, async () => {
  for (const engine of ['chromium', 'webkit'] as const) {
    const browser = await launch(engine)
    try {
      const { page, context } = await open(browser, { engine, width: 390, height: 844 })
      await page.getByRole('button', { name: /百宝箱/ }).first().click()
      const box = boxDialog(page)
      await box.getByRole('button', { name: '任我顺 详情' }).click()
      await box.getByRole('button', { name: '选择好友', exact: true }).click()
      await box.getByRole('heading', { name: '选择好友' }).waitFor()
      await box.getByRole('textbox', { name: '搜索好友' }).focus()
      for (const height of [0, 12, 48]) {
        const transient = await page.evaluate(height => {
          const viewport = window.visualViewport!
          Object.defineProperty(viewport, 'height', { configurable: true, value: height })
          viewport.dispatchEvent(new Event('resize'))
          const node = document.querySelector('dialog[aria-labelledby="shun-item-title"]')!
          return { height: node.getBoundingClientRect().height, open: node.hasAttribute('open') }
        }, height)
        assert.ok(transient.open && transient.height >= 160, `${engine}: sample ${height}px collapsed dialog to ${transient.height}px`)
      }
      const recovered = await page.evaluate(() => {
        Object.defineProperty(window.visualViewport!, 'height', { configurable: true, value: 420 })
        window.dispatchEvent(new Event('pageshow'))
        return document.getElementById('shun-master-v5')!.style.getPropertyValue('--shun-safe-height')
      })
      assert.equal(recovered, '420px', `${engine}: restored viewport must accept fresh geometry`)
      await box.getByRole('button', { name: '返回百宝箱' }).click()
      await box.getByRole('list', { name: '道具图鉴' }).waitFor()
      assert.equal((await qa(page)).attempts, 0)
      await context.close()
    } finally {
      await browser.close()
    }
  }
})


test('任我顺从顺一手进入：空搜索不提交，选定好友后连点仅提交一次', { skip: !QA, timeout: 300000 }, async () => {
  const browser = await launch('chromium')
  try {
    const { page } = await open(browser, { engine: 'chromium', width: 390, height: 844 })
    await page.getByRole('button', { name: '顺一手', exact: true }).click()
    const pick = page.locator('[aria-labelledby="shun-pick-title"]')
    await pick.getByRole('button', { name: '使用道具', exact: true }).click()
    await pick.getByRole('button', { name: /任我顺/ }).click()
    await pick.getByRole('button', { name: '选择好友', exact: true }).click()
    const search = pick.getByRole('textbox', { name: '搜索好友' })
    await search.fill('不存在的好友')
    await pick.getByText('没有找到符合条件的好友。').waitFor()
    const confirm = pick.getByRole('button', { name: '确认顺取' })
    assert.ok(await confirm.isDisabled())
    assert.equal((await qa(page)).attempts, 0)
    await search.fill('好友1')
    await pick.getByRole('button', { name: /好友1 UID/ }).first().click()
    await confirm.evaluate(button => {
      const target = button as HTMLButtonElement
      target.click()
      target.click()
    })
    await page.locator('dialog[aria-labelledby="shun-result-title"][open]').waitFor()
    assert.equal((await qa(page)).attempts, 1)
  } finally {
    await browser.close()
  }
})

test('任我顺好友弹窗保留可用高度：小正数、负偏移、键盘、原生与降级', { skip: !QA, timeout: 180000 }, async () => {
  for (const engine of ['chromium', 'webkit'] as const) {
    const browser = await launch(engine)
    try {
      for (const mode of ['box', 'legacy', 'combo'] as const) {
        const { page, context } = await open(browser, { engine, width: 390, height: 844, legacyDialog: mode === 'legacy' })
        try {
          const popup = mode === 'combo' ? page.locator('[aria-labelledby="shun-pick-title"]') : boxDialog(page)
          if (mode === 'combo') {
            await page.getByRole('button', { name: '顺一手', exact: true }).click()
            await popup.getByRole('button', { name: '使用道具', exact: true }).click()
            await popup.getByRole('button', { name: /任我顺/ }).click()
          } else {
            await page.getByRole('button', { name: /百宝箱/ }).first().click()
            await popup.getByRole('button', { name: '任我顺 详情' }).click()
          }
          await popup.getByRole('button', { name: '选择好友', exact: true }).click()
          await popup.getByRole('button', { name: /好友1 UID/ }).first().waitFor()
          const search = popup.getByRole('textbox', { name: '搜索好友' })
          await search.focus()
          for (const [height, offsetTop] of [[420, 0], [160, 0], [200, 0], [240, 0], [420, -160], [420, 700], [844, 0]]) {
            const accepted = await page.evaluate(([height, offsetTop]) => {
              const vv = window.visualViewport!
              Object.defineProperties(vv, { height: { configurable: true, value: height }, offsetTop: { configurable: true, value: offsetTop } })
              vv.dispatchEvent(new Event('resize'))
              return document.getElementById('shun-master-v5')!.style.getPropertyValue('--shun-safe-height')
            }, [height, offsetTop])
            assert.equal(accepted, height === 844 ? '844px' : '420px', engine + '/' + mode + '/' + height + '/' + offsetTop)
            const visible = await popup.evaluate(node => {
              const panel = node.querySelector('.pickCard') ?? node
              const box = panel.getBoundingClientRect()
              const list = panel.querySelector('.friendGrid,.friendList')!.getBoundingClientRect()
              const close = panel.querySelector('button[aria-label^="关闭"]')!.getBoundingClientRect()
              return { height: box.height, list: Math.min(list.bottom,box.bottom,innerHeight)-Math.max(list.top,box.top,0), close: close.top >= 0 && close.bottom <= innerHeight }
            })
            assert.ok(visible.height >= 190 && visible.list >= 58 && visible.close, JSON.stringify({engine,mode,sampleHeight:height,offsetTop,...visible}))
          }
          await popup.getByRole('button',{name:mode==='combo'?'关闭':'关闭百宝箱',exact:true}).click()
          assert.equal((await qa(page)).attempts,0)
        } finally { await context.close() }
      }
    } finally { await browser.close() }
  }
})
