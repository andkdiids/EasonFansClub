import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'

/**
 * 顺大师本轮三项：
 * 1. 顺手牵羊二次确认的两个按钮都是直角四边形；
 * 2. 勾选 / 取消「不使用道具」时页面不滚动、不刷新记录、不发起顺取；
 * 3. 只有「当前可用的攻击性道具」才弹道具选择窗。
 *
 * 页面用 esbuild 打包真实组件 + 真实 shun.module.css + 真实 globals.css，
 * 接口由 window.fetch 桩提供；交互全部由真实点击驱动。
 */

const QA = process.env.SHUN_UX_QA === '1'
const OUT = process.env.SHUN_UX_QA_OUTPUT || join(process.cwd(), 'artifacts/evidence/shun-round3')

const STATUS = {
  enabled: true, optedOut: false, balance: 128, remaining: 5, received: 1, attempts: 7, victimCap: 4,
  goldenMinutes: 10, serverNow: new Date().toISOString(),
  openHours: { openHoursEnabled: false, openTime: '00:00', closeTime: '23:59', label: '', open: true, nextOpenAt: null },
}

const item = (code: string, name: string, available = 1, extra: Record<string, unknown> = {}) => ({
  code, name, description: name, icon: code, rarity: '普通', enabled: true, available, pending: 0, ...extra,
})

const GUIDE = {
  dailyMain: true, weekly: {}, community: true, dailyMax: 3, drops: {}, giftsReceived: 0,
  extraAttempts: 0, commentMinChars: 5, giftEnabled: true, giftPool: [],
}

const round = (id: string, over: Record<string, unknown> = {}) => ({
  id, amount: 6, recovered: 0, result: 'FAILED', createdAt: new Date(Date.now() - Number(id.split('-')[1] || 0) * 60_000).toISOString(),
  goldenUntil: new Date(Date.now() + 600_000).toISOString(),
  person: { uid: 3000, nickname: '院友', avatarUrl: null },
  canCapture: false, hasLetter: false, bonusAwarded: 0, hasCaptureLetter: false, itemOutcomes: [], usedItems: [], side: 'out',
  ...over,
})

const BOX_TEMPLATE = JSON.stringify({ enabled: true, total: 3, items: [], history: [], guide: GUIDE })

const ENTRY = `
  import { createElement } from 'react'
  import { createRoot } from 'react-dom/client'
  import { ShunMasterClient } from './app/shun-master/ShunMasterClient'
  const root = createRoot(document.getElementById('root'))
  root.render(createElement(ShunMasterClient, { sessionUserId: 'u-1', initialSide: 'out', initialGuest: false }))
`

const MOCK = `
window.__qa = { attempts: 0, itemReads: 0, recordReads: 0, extraUses: 0, delay: 0, box: null, records: null }
const json = (body, status) => new Response(JSON.stringify(body), { status: status || 200, headers: { 'content-type': 'application/json' } })
const wait = () => window.__qa.delay ? new Promise((done) => setTimeout(done, window.__qa.delay)) : Promise.resolve()
window.fetch = async (input, init) => {
  const qa = window.__qa
  const url = new URL(typeof input === 'string' ? input : input.url, location.href)
  const path = url.pathname
  const method = (init && init.method) || 'GET'
  await wait()
  if (path.endsWith('/shun-master/status')) return json(qa.status || ${JSON.stringify(STATUS)})
  if (path.endsWith('/shun-master/items')) {
    qa.itemReads += 1
    return json(qa.box || ${BOX_TEMPLATE})
  }
  if ((path.endsWith('/records') || path.endsWith('/record-pages'))) {
    qa.recordReads += 1
    return json({ records: qa.records || [], focused: null, nextCursor: null, windowAt: new Date().toISOString() })
  }
  if (path.endsWith('/extra-attempt')) {
    qa.extraUses += 1
    return json({ ok: true, remaining: 6 })
  }
  if (path.endsWith('/attempt')) {
    qa.attempts += 1
    return json({ id: 'r1', amount: 6, person: { uid: 1, nickname: 'x', avatarUrl: null }, result: null,
      createdAt: new Date().toISOString(), goldenUntil: new Date(Date.now() + 60000).toISOString() })
  }
  if (method === 'POST') return json({ ok: true })
  return json({})
}
`

let bundle: { js: string; css: string } | null = null

async function build() {
  if (bundle) return bundle
  const req = createRequire(createRequire(import.meta.url).resolve('tsx/package.json'))
  const esbuild = req('esbuild') as { build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> }
  const modules: string[] = []
  const result = await esbuild.build({
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: ENTRY },
    bundle: true, write: false, format: 'iife', platform: 'browser', jsx: 'automatic',
    alias: { '@': process.cwd(), 'next/link': './tests/fixtures/memoir-browser-link.tsx' },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env.SHUN_ITEMS_ENABLED': '"true"' },
    banner: { js: 'var process = { env: { NODE_ENV: "production", SHUN_ITEMS_ENABLED: "true" } };' },
    plugins: [{
      name: 'css-modules',
      setup(build: { onLoad(options: { filter: RegExp }, callback: (args: { path: string }) => Promise<unknown>): void }) {
        build.onLoad({ filter: /\.module\.css$/ }, async (args) => {
          modules.push(await readFile(args.path, 'utf8'))
          return {
            contents: 'export default new Proxy({}, { get: (_t, key) => (typeof key === "string" ? key : "") })',
            loader: 'js',
          }
        })
      },
    }],
  })
  bundle = { js: result.outputFiles[0].text, css: modules.join('\n') }
  return bundle
}

async function open(
  browser: Browser,
  width = 390,
  options: { colorScheme?: 'light' | 'dark'; theme?: 'day' | 'midnight'; box?: unknown[]; records?: unknown[] } = {},
) {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    colorScheme: options.colorScheme || 'light',
  })
  const built = await build()
  const globals = await readFile('app/globals.css', 'utf8')
  const prelude = [
    MOCK,
    options.box ? `window.__qa.box = ${JSON.stringify({ enabled: true, total: 3, items: options.box, history: [], guide: GUIDE })}` : '',
    options.records ? `window.__qa.records = ${JSON.stringify(options.records)}` : '',
  ].join('\n')
  await context.addInitScript({ content: prelude })
  await context.route('http://shun3-qa.test/', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">`
      + `<style>${globals}</style><style>${built.css}</style></head><body>`
      + `<div id="root"></div></body></html>`,
  }))
  const page = await context.newPage()
  page.on('pageerror', (error) => console.log('PAGEERROR', error.message.slice(0, 240)))
  await page.goto('http://shun3-qa.test/')
  if (options.theme === 'midnight') await page.evaluate('document.documentElement.dataset.theme = "midnight"')
  await page.addScriptTag({ content: built.js })
  await page.locator('.panel').first().waitFor()
  await page.waitForTimeout(200)
  return { page, context }
}

const counters = (page: Page) => page.evaluate(`({ ...window.__qa, box: undefined, records: undefined })`) as Promise<{
  attempts: number; itemReads: number; recordReads: number; extraUses: number
}>

const pickOpen = (page: Page) => page.locator('[aria-labelledby="shun-pick-title"]').count()

test('顺手牵羊二次确认：确认使用与取消都是直角四边形、等宽等高、水平排列', async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const rows: Array<Record<string, unknown>> = []
    for (const scheme of ['light', 'dark'] as const) {
      for (const theme of ['day', 'midnight'] as const) {
        const { page, context } = await open(browser, 390, {
          colorScheme: scheme, theme, box: [item('EXTRA_ATTEMPT', '顺手牵羊')],
        })
        await page.getByRole('button', { name: /百宝箱 ·/ }).click()
        await page.getByRole('button', { name: '顺手牵羊 详情', exact: true }).click()
        await page.getByRole('button', { name: '使用', exact: true }).click()
        await page.getByText('增加一次今日主动顺取机会？').waitFor()
        const geometry = await page.evaluate(`(() => {
          const wrap = document.querySelector('[class*="extraConfirmActions"]')
          const buttons = Array.from(wrap ? wrap.querySelectorAll('button') : [])
          const box = (node) => { const r = node.getBoundingClientRect()
            return { left: +r.left.toFixed(1), top: +r.top.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) } }
          const style = (node) => { const s = getComputedStyle(node)
            return { radius: s.borderTopLeftRadius + ' ' + s.borderTopRightRadius, background: s.backgroundColor, color: s.color, borderColor: s.borderTopColor } }
          return { count: buttons.length, buttons: buttons.map(box), styles: buttons.map(style),
            primary: buttons[0] ? buttons[0].textContent : null, secondary: buttons[1] ? buttons[1].textContent : null }
        })()`) as {
          count: number
          buttons: Array<{ left: number; top: number; width: number; height: number }>
          styles: Array<{ radius: string; background: string; color: string; borderColor: string }>
          primary: string | null
          secondary: string | null
        }
        assert.equal(geometry.count, 2, `${scheme}/${theme} 二次确认只有两个按钮`)
        assert.equal(geometry.primary?.trim(), '确认使用', `${scheme}/${theme} 主操作仍是确认使用`)
        assert.equal(geometry.secondary?.trim(), '取消', `${scheme}/${theme} 次操作仍是取消`)
        for (const style of geometry.styles) {
          assert.equal(style.radius, '0px 0px', `${scheme}/${theme} 直角四边形（border-radius:0）`)
        }
        const [first, second] = geometry.buttons
        assert.ok(Math.abs(first.height - second.height) <= 0.5, `${scheme}/${theme} 两个按钮等高（${first.height} / ${second.height}）`)
        assert.ok(Math.abs(first.width - second.width) <= 0.5, `${scheme}/${theme} 两个按钮等宽（${first.width} / ${second.width}）`)
        assert.ok(Math.abs(first.top - second.top) <= 0.5, `${scheme}/${theme} 两个按钮水平排列`)
        const gap = second.left - (first.left + first.width)
        assert.ok(gap >= 4 && gap <= 16, `${scheme}/${theme} 按钮间距合理（${gap.toFixed(1)}px）`)
        assert.notEqual(geometry.styles[0].background, geometry.styles[1].background, `${scheme}/${theme} 主次操作仍有视觉区分`)
        rows.push({ scheme, theme, ...geometry })
        const shot = await page.locator('.panel').first().screenshot()
        if (QA) {
          await mkdir(OUT, { recursive: true })
          await writeFile(join(OUT, `extra-confirm-${scheme}-${theme}.png`), shot)
        }
        await context.close()
      }
    }
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'extra-confirm.json'), JSON.stringify(rows, null, 2))
    }
  } finally { await browser.close() }
})

test('勾选与取消「不使用道具」：页面不滚动、不刷新记录、不触发顺取', async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const records = Array.from({ length: 26 }, (_, index) => round(`record-${index}`))
    const { page, context } = await open(browser, 390, { records })
    await page.waitForTimeout(300)

    await page.evaluate(`(() => {
      window.__scrollCalls = []
      const wrap = function (name, fn) {
        return function () { window.__scrollCalls.push(name); return fn.apply(this, arguments) }
      }
      window.scrollTo = wrap('scrollTo', window.scrollTo.bind(window))
      window.scrollBy = wrap('scrollBy', window.scrollBy.bind(window))
      const original = Element.prototype.scrollIntoView
      Element.prototype.scrollIntoView = wrap('scrollIntoView', original)
    })()`)

    const positions: Array<{ at: number; before: number; after: number; calls: string[] }> = []
    // Layout can now move the checkbox. Exercise top and two partially scrolled positions while the real control is visible.
    const controlTop = await page.locator('.skipItems').evaluate(el => el.getBoundingClientRect().top + window.scrollY)
    assert.ok(controlTop >= 96, 'the control remains clear of the top navigation')
    for (const target of [0, Math.round(controlTop / 2), Math.max(0, Math.floor(controlTop - 16))]) {
      await page.evaluate((value) => window.scrollTo(0, value), target)
      await page.waitForTimeout(160)
      // 勾选框必须完整出现在视口里：这才是用户真实的点击场景。
      const rect = await page.evaluate(`(() => { const n = document.querySelector('.skipItems'); const r = n.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) } })()`) as { top: number; bottom: number }
      assert.ok(rect.top >= 0 && rect.bottom <= 900, `${target} 勾选框在视口内（${rect.top}–${rect.bottom}）`)
      const before = await page.evaluate('window.scrollY') as number
      const start = await counters(page)
      await page.evaluate('window.__scrollCalls.length = 0')
      await page.locator('.skipLabel').click()
      await page.waitForTimeout(250)
      const after = await page.evaluate('window.scrollY') as number
      const calls = await page.evaluate('window.__scrollCalls.slice()') as string[]
      const end = await counters(page)
      assert.equal(after, before, `${target} 勾选后 scrollY 不变（${before} → ${after}）`)
      assert.deepEqual(calls, [], `${target} 勾选过程中没有调用任何滚动 API`)
      assert.equal(end.recordReads, start.recordReads, `${target} 没有重新读取记录列表`)
      assert.equal(end.attempts, start.attempts, `${target} 没有发起顺取`)
      assert.equal(end.extraUses, start.extraUses, `${target} 没有消耗道具`)
      assert.equal(await page.locator('.skipItems input').isChecked(), true, `${target} 勾选立即生效（只切换一次）`)

      await page.locator('.skipLabel').click()
      await page.waitForTimeout(220)
      assert.equal(await page.evaluate('window.scrollY'), before, `${target} 取消勾选后 scrollY 同样不变`)
      assert.equal(await page.locator('.skipItems input').isChecked(), false, `${target} 取消勾选立即生效`)
      positions.push({ at: target, before, after, calls })
    }

    // 键盘：Tab 到原生复选框 + 空格仍能切换，且不产生滚动。
    await page.evaluate('window.scrollTo(0, 0)')
    await page.waitForTimeout(150)
    await page.evaluate('document.querySelector(".skipItems input").focus()')
    await page.evaluate('window.__scrollCalls.length = 0')
    await page.keyboard.press('Space')
    await page.waitForTimeout(200)
    assert.equal(await page.locator('.skipItems input').isChecked(), true, '键盘空格可以勾选')
    assert.deepEqual(await page.evaluate('window.__scrollCalls.slice()') as string[], [], '键盘操作不触发滚动')
    assert.equal(await page.evaluate('window.scrollY'), 0, '键盘操作后仍在页面顶部')

    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'skip-scroll.json'), JSON.stringify(positions, null, 2))
      await page.screenshot({ path: join(OUT, 'skip-scroll-page.png') })
    }
    await context.close()
  } finally { await browser.close() }
})

test('攻击性道具询问矩阵：只有当前可用的任我顺/碌卡/十面埋伏才弹窗', async () => {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const cases: Array<{ name: string; items: unknown[]; expectPrompt: boolean }> = [
      { name: '没有任何道具', items: [], expectPrompt: false },
      { name: '只有顺手牵羊', items: [item('EXTRA_ATTEMPT', '顺手牵羊')], expectPrompt: false },
      { name: '只有天使的礼物', items: [item('FRIEND_GIFT', '天使的礼物')], expectPrompt: false },
      { name: '只有最佳损友', items: [item('REVENGE', '最佳损友')], expectPrompt: false },
      { name: '只有时光倒流', items: [item('RETRY_CAPTURE', '时光倒流')], expectPrompt: false },
      { name: '有任我顺', items: [item('TARGET_FRIEND', '任我顺')], expectPrompt: true },
      { name: '有碌卡', items: [item('DOUBLE_AMOUNT', '碌卡')], expectPrompt: true },
      { name: '有十面埋伏', items: [item('EXTRA_SUSPECT', '十面埋伏')], expectPrompt: true },
      { name: '攻击性道具全部不可用', items: [
        item('TARGET_FRIEND', '任我顺', 0), item('DOUBLE_AMOUNT', '碌卡', 0), item('EXTRA_SUSPECT', '十面埋伏', 0),
        item('EXTRA_ATTEMPT', '顺手牵羊'),
      ], expectPrompt: false },
      { name: '攻击性道具被后台停用', items: [
        item('TARGET_FRIEND', '任我顺', 3, { enabled: false }), item('DOUBLE_AMOUNT', '碌卡', 2, { enabled: false }),
      ], expectPrompt: false },
    ]
    const results: Array<{ name: string; prompted: boolean; attempts: number }> = []
    for (const row of cases) {
      const { page, context } = await open(browser, 390, { box: row.items })
      await page.getByRole('button', { name: '顺一手' }).waitFor()
      await page.waitForTimeout(120)
      await page.getByRole('button', { name: '顺一手' }).click()
      await page.waitForTimeout(300)
      const prompted = (await pickOpen(page)) > 0
      const stats = await counters(page)
      assert.equal(prompted, row.expectPrompt, `${row.name} → ${row.expectPrompt ? '弹窗' : '直接顺取'}`)
      if (!row.expectPrompt) assert.ok(stats.attempts >= 1, `${row.name} 直接顺取确实发起了请求`)
      else assert.equal(stats.attempts, 0, `${row.name} 弹窗时还没有发起顺取`)
      results.push({ name: row.name, prompted, attempts: stats.attempts })
      await context.close()
    }
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'attack-matrix.json'), JSON.stringify(results, null, 2))
    }
  } finally { await browser.close() }
})
