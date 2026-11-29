/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright 浏览器对象仅用于专项运行时测试 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const read = (path: string) => readFileSync(resolve(path), 'utf8')
const globals = read('app/globals.css')
const navClient = read('components/layout/MobileNavigation.tsx')
const commentDialog = read('components/activities/SingleCommentConfirmDialog.tsx')
const postDetailPage = read('app/posts/[postId]/page.tsx')

// ---------------------------------------------------------------------------
// 源码契约：层级制度与不透明背景
// ---------------------------------------------------------------------------

test('全局层级制度：导航栏低于遮罩、面板、弹窗与二级弹窗', () => {
  const layer = (name: string) => {
    const match = globals.match(new RegExp(`--layer-${name}:\\s*(\\d+)`))
    assert.ok(match, `缺少 --layer-${name}`)
    return Number(match[1])
  }
  const nav = layer('mobile-nav')
  assert.ok(nav > layer('sticky'), '导航栏应高于普通粘性内容')
  assert.ok(nav < layer('center-backdrop'), '导航栏应低于 E院中心遮罩')
  assert.ok(nav < layer('overlay'), '导航栏应低于全局遮罩')
  assert.ok(nav < layer('friend-window'), '导航栏应低于活跃症面板')
  assert.ok(nav < layer('center-sheet'), '导航栏应低于 E院中心面板')
  assert.ok(nav < layer('dialog'), '导航栏应低于普通弹窗')
  assert.ok(layer('dialog') < layer('friend-profile'), '二级弹窗应高于普通弹窗')
  assert.ok(layer('image-viewer') > layer('dialog'), '大图预览应高于普通弹窗')
  assert.doesNotMatch(globals, /--layer-mobile-nav:\s*99999/)
  assert.doesNotMatch(globals, /z-index:\s*99999/)
})

test('底部导航三套实现均不再硬编码超高层级', () => {
  assert.match(globals, /\.mobile-bottom-nav \{[\s\S]{0,400}?z-index:var\(--layer-mobile-nav\)/)
  assert.match(globals, /\.app-mobile-nav \{ position:fixed; z-index:var\(--layer-mobile-nav\)/)
  assert.match(globals, /\.community-mobile-nav \{ position:fixed; z-index:var\(--layer-mobile-nav\)/)
  assert.match(globals, /\.site-mobile-nav \{ z-index:var\(--layer-mobile-nav\)/)
  assert.match(globals, /\.app-mobile-nav \{[\s\S]{0,700}?isolation:isolate;/)
})

test('底部导航背景为不透明主题色，不依赖 color-mix / rgba / 毛玻璃', () => {
  const appNav = globals.match(/\.app-mobile-nav \{ position:fixed;[\s\S]*?\}/)?.[0] || ''
  const communityNav = globals.match(/\.community-mobile-nav \{ position:fixed;[\s\S]*?\.community-mobile-nav>a/)?.[0] || ''
  const siteNav = globals.match(/\.site-mobile-nav \{ z-index:var\(--layer-mobile-nav\)[^}]*\}/)?.[0] || ''
  assert.match(appNav, /background-color:var\(--surface-elevated\)/)
  assert.doesNotMatch(appNav, /color-mix|backdrop-filter|rgba\(|transparent/)
  assert.match(communityNav, /background-color:var\(--surface\)/)
  assert.doesNotMatch(communityNav, /color-mix|backdrop-filter|rgba\(|transparent/)
  assert.match(siteNav, /background-color:var\(--surface\)/)
  assert.doesNotMatch(siteNav, /background[^;]*color-mix|background[^;]*rgba\(|background[^;]*transparent|backdrop-filter/)
  assert.match(globals, /--surface-elevated:\s*#fff/)
  assert.match(globals, /--surface-elevated:\s*#171f2a/)
})

test('旧版导航层级 workaround 已改用标准弹窗层级', () => {
  assert.doesNotMatch(globals, /calc\(var\(--layer-mobile-nav\)/)
  for (const selector of ['.badge-detail-backdrop', '.admin-feedback-detail-backdrop[data-open=', '.growth-fee-history-backdrop']) {
    assert.ok(globals.includes(`${selector}`), `缺少 ${selector}`)
  }
  assert.doesNotMatch(commentDialog, /max\(var\(--layer-dialog/)
  assert.match(commentDialog, /calc\(var\(--layer-dialog, 120\) \+ 3\)/)
})

test('E院中心按钮本体仍位于导航栏 DOM 内，菜单与帖子详情逻辑未被改写', () => {
  assert.match(navClient, /<nav[\s\S]*?className="mobile-bottom-nav app-mobile-nav"[\s\S]*?<button type="button" className="mobile-center-button"/)
  assert.match(navClient, /<span className="mobile-center-icon">/)
  assert.match(navClient, /createPortal\([\s\S]*?mobile-center-backdrop[\s\S]*?mobile-center-sheet/)
  assert.match(navClient, /onClick=\{centerOpen \? closeCenter : openCenter\}/)
  assert.match(globals, /body:has\(\.forum-discovery-detail-shell\) \.app-topbar,\s*body:has\(\.forum-discovery-detail-shell\) \.app-mobile-nav \{ display:none/)
  assert.match(postDetailPage, /forum-discovery-detail-shell/)
})

// ---------------------------------------------------------------------------
// 真实 WebKit / Chromium 运行时验证：computed style + 层叠顺序 + 点击命中。
// 不伪造 UA；真实 iOS 微信仍需用户手动验收。
// ---------------------------------------------------------------------------

let webkit: any = null
let chromium: any = null
try {
  const require = createRequire(`${process.cwd()}/`)
  const playwright = require('playwright')
  webkit = playwright.webkit
  chromium = playwright.chromium
} catch {
  /* 未安装 Playwright 时跳过运行时用例，源码契约仍执行。 */
}

const webkitPath = (() => { try { return webkit ? webkit.executablePath() : '' } catch { return '' } })()
const bundledChromiumPath = (() => { try { return chromium ? chromium.executablePath() : '' } catch { return '' } })()
const systemChromePath = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((path) => existsSync(path)) || ''
const chromiumPath = bundledChromiumPath && existsSync(bundledChromiumPath) ? bundledChromiumPath : systemChromePath
const webkitAvailable = Boolean(webkitPath && existsSync(webkitPath))
const chromiumAvailable = Boolean(chromium && chromiumPath)
const screenshotDir = process.env.NAV_SCREENSHOT_DIR || mkdtempSyncFake()
function mkdtempSyncFake() { return join(tmpdir(), 'mobile-nav-') }
mkdirSync(screenshotDir, { recursive: true })

function stripModernCss(css: string): string {
  const forbidden = /(?:dvh|svh|\bmin\(|\bmax\(|\bclamp\(|color-mix\()/i
  return css.replace(/([;{]\s*)([-\w-]+)\s*:\s*([^;}]+)(?=[;}])/g, (match, prefix: string, _prop: string, value: string) => {
    return forbidden.test(value) ? prefix : match
  })
}

type FixtureOptions = {
  overlay?: 'friend-dock' | 'center-menu' | 'dialog' | 'secondary' | null
  transformedAncestor?: boolean
}

function fixtureHtml(css: string, options: FixtureOptions = {}): string {
  const overlay = options.overlay || null
  const dock = overlay === 'friend-dock' ? `
    <div class="friend-dock" data-friend-dock-open="true"><div class="friend-dock-modal-root">
      <div class="friend-dock-backdrop"></div>
      <section class="friend-dock-panel is-list" style="height:692px;max-height:692px;--friend-dock-viewport-height:844px;--friend-dock-viewport-top:0px">
        <header class="friend-dock-header"><strong>活跃症</strong><span>24个病友</span><div class="friend-dock-header-actions"><a>通知中心</a><button>×</button></div></header>
        <div class="friend-dock-body"><nav class="friend-dock-primary-tabs"><button>好友</button></nav><div class="friend-list-layout"><div class="friend-dock-list-region"><div class="friend-dock-list"><p>病友列表内容</p><p>病友列表内容</p></div></div></div></div>
      </section>
    </div></div>` : ''
  const center = overlay === 'center-menu' ? `
    <button class="mobile-center-backdrop"></button>
    <section class="mobile-center-sheet"><h2>E院中心</h2><button>顺大师</button></section>` : ''
  const dialog = overlay === 'dialog' ? `<div class="clinic-dialog-backdrop"><div class="clinic-dialog"><h2>确认弹窗</h2></div></div>` : ''
  const secondary = overlay === 'secondary' ? `<div class="friend-profile-card-layer"><div class="friend-profile-card">资料卡</div></div>` : ''
  const nav = `
    <nav data-mobile-main-nav data-center-open="${overlay === 'center-menu'}" class="mobile-bottom-nav app-mobile-nav" aria-label="移动端导航">
      <a href="/"><svg></svg><span>首页</span></a><a href="/forum"><svg></svg><span>广场</span></a>
      <button type="button" class="mobile-center-button" aria-label="E院中心"><span class="mobile-center-icon"><svg></svg></span><span>E院中心</span></button>
      <a href="/shun-master"><svg></svg><span>顺大师</span></a><a href="/profile"><svg></svg><span>我的</span></a>
    </nav>`
  const chrome = options.transformedAncestor ? `<div class="transformed-ancestor">${nav}</div>` : nav
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>${css}</style></head><body>
    <div class="app-shell"><main class="app-page-content site-page-main"><h1>私家E院</h1><p>页面背景内容，页面背景内容</p></main></div>
    ${chrome}${dock}${center}${dialog}${secondary}
  </body></html>`
}

const measureScript = `(() => {
  const pick = (selector) => {
    const el = document.querySelector(selector)
    if (!el) return null
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return {
      top: Math.round(r.top), bottom: Math.round(r.bottom), height: Math.round(r.height),
      width: Math.round(r.width),
      zIndex: cs.zIndex, background: cs.backgroundColor, backgroundImage: cs.backgroundImage,
      backdropFilter: cs.backdropFilter, opacity: cs.opacity, isolation: cs.isolation,
      position: cs.position, pointerEvents: cs.pointerEvents
    }
  }
  const nav = document.querySelector('.app-mobile-nav')
  const icon = document.querySelector('.mobile-center-icon')
  const navRect = nav.getBoundingClientRect()
  const iconRect = icon.getBoundingClientRect()
  const hit = (x, y) => {
    const el = document.elementFromPoint(x, y)
    if (!el) return null
    return (typeof el.className === 'string' ? el.className : el.tagName) + '|' + el.tagName
  }
  return {
    capabilities: { colorMix: CSS.supports('color', 'color-mix(in srgb, red, blue)'), dvh: CSS.supports('height', '100dvh') },
    nav: pick('.app-mobile-nav'),
    center: pick('.mobile-center-button'),
    icon: pick('.mobile-center-icon'),
    backdrop: pick('.friend-dock-backdrop') || pick('.mobile-center-backdrop') || pick('.clinic-dialog-backdrop') || pick('.friend-profile-card-layer'),
    panel: pick('.friend-dock-panel') || pick('.mobile-center-sheet') || pick('.clinic-dialog') || pick('.friend-profile-card'),
    body: pick('.friend-dock-body'),
    hits: {
      centerIcon: hit(iconRect.x + iconRect.width / 2, iconRect.y + iconRect.height / 2),
      navLink: hit(navRect.x + 24, navRect.y + navRect.height / 2)
    }
  }
})()`

function parseAlpha(color: string): number {
  const match = color.match(/^rgba\([^)]*?,\s*([\d.]+)\)$/)
  if (match) return Number(match[1])
  const srgb = color.match(/color\(srgb[^/]*\/\s*([\d.]+)\)/)
  if (srgb) return Number(srgb[1])
  return 1
}

function assertOpaqueNav(result: any, theme: string) {
  assert.ok(result.nav, '底部导航应挂载')
  assert.equal(parseAlpha(result.nav.background), 1, `${theme} 下导航背景不应透明：${result.nav.background}`)
  assert.doesNotMatch(result.nav.backgroundImage, /gradient|image/i)
  assert.equal(result.nav.backdropFilter, 'none', '导航不应依赖毛玻璃')
  assert.equal(result.nav.isolation, 'isolate', '导航应创建独立层叠上下文')
  assert.ok(result.icon.top < result.nav.top + 8, '中心按钮应视觉上突出导航栏')
}

async function openPage(browser: any, css: string, options: FixtureOptions = {}, theme?: string) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  await page.setContent(fixtureHtml(css, options), { waitUntil: 'load' })
  if (theme) await page.evaluate((value: string) => { document.documentElement.dataset.theme = value }, theme)
  await page.waitForTimeout(120)
  return page
}

test('WebKit：正常页面导航不透明且中心按钮可点击（浅色 / 深色 / 旧 CSS 能力）', { skip: !webkitAvailable }, async () => {
  const browser = await webkit.launch({ headless: true })
  try {
    for (const [label, css] of [['modern', globals], ['legacy', stripModernCss(globals)]] as const) {
      for (const theme of ['light', 'midnight']) {
        const page = await openPage(browser, css, {}, theme)
        const result = await page.evaluate(measureScript)
        assert.equal(result.capabilities.colorMix, true, '测试浏览器支持现代 CSS；legacy 用例仅禁用声明')
        assertOpaqueNav(result, `${label}/${theme}`)
        assert.match(result.hits.centerIcon, /svg|mobile-center-icon/, '无弹窗时中心按钮应可点击')
        assert.match(result.hits.navLink, /^\|A$/, '无弹窗时导航链接应可点击')
        const expected = theme === 'midnight' ? 'rgb(23, 31, 42)' : 'rgb(255, 255, 255)'
        assert.equal(result.nav.background, expected, `${label}/${theme} 背景色应使用主题不透明值`)
        if (label === 'legacy' && theme === 'light') await page.screenshot({ path: join(screenshotDir, 'mobile-nav-normal-legacy-light.png') })
        if (label === 'modern' && theme === 'midnight') await page.screenshot({ path: join(screenshotDir, 'mobile-nav-normal-dark.png') })
        await page.close()
      }
    }
  } finally {
    await browser.close()
  }
})

test('WebKit：活跃症遮罩期间导航与中心按钮均被压在遮罩下，面板不受遮挡', { skip: !webkitAvailable }, async () => {
  const browser = await webkit.launch({ headless: true })
  try {
    for (const [label, css] of [['modern', globals], ['legacy', stripModernCss(globals)]] as const) {
      const page = await openPage(browser, css, { overlay: 'friend-dock' })
      const result = await page.evaluate(measureScript)
      assertOpaqueNav(result, label)
      assert.ok(Number(result.nav.zIndex) < Number(result.backdrop.zIndex), '导航必须低于遮罩')
      assert.ok(Number(result.backdrop.zIndex) < Number(result.panel.zIndex), '遮罩必须低于面板')
      assert.match(result.hits.centerIcon, /friend-dock-backdrop/, '中心按钮不得穿透遮罩')
      assert.match(result.hits.navLink, /friend-dock-backdrop/, '遮罩期间导航不得可点击')
      assert.ok(result.panel && result.panel.height > 400, '活跃症面板应完整显示')
      assert.ok(result.body && result.body.height > 200, '活跃症主体应完整显示')
      await page.screenshot({ path: join(screenshotDir, `mobile-nav-dock-open-${label}.png`) })
      await page.close()
    }
  } finally {
    await browser.close()
  }
})

test('WebKit：关闭活跃症后导航点击能力恢复；E院中心菜单与其他弹窗无穿透', { skip: !webkitAvailable }, async () => {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await openPage(browser, globals, { overlay: 'friend-dock' })
    await page.evaluate(() => { document.querySelector('.friend-dock')?.remove() })
    await page.waitForTimeout(80)
    const restored = await page.evaluate(measureScript)
    assert.match(restored.hits.centerIcon, /svg|mobile-center-icon/, '关闭后中心按钮应恢复可点击')
    assert.match(restored.hits.navLink, /^\|A$/, '关闭后导航链接应恢复可点击')
    await page.close()

    for (const overlay of ['center-menu', 'dialog', 'secondary'] as const) {
      const modalPage = await openPage(browser, globals, { overlay })
      const result = await modalPage.evaluate(measureScript)
      assert.ok(Number(result.nav.zIndex) < Number(result.backdrop.zIndex), `${overlay} 遮罩应高于导航`)
      assert.match(result.hits.centerIcon, /backdrop|friend-profile-card-layer/, `${overlay} 下中心按钮不得穿透`)
      assert.match(result.hits.navLink, /backdrop|friend-profile-card-layer/, `${overlay} 下导航不得可点击`)
      await modalPage.close()
    }
  } finally {
    await browser.close()
  }
})

test('WebKit：父级产生独立层叠上下文或页面滚动时导航仍在遮罩下且背景不透出', { skip: !webkitAvailable }, async () => {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await openPage(browser, globals, { overlay: 'friend-dock', transformedAncestor: true })
    await page.addStyleTag({ content: '.transformed-ancestor{transform:translateZ(0)}' })
    await page.evaluate(() => { window.scrollTo(0, 120) })
    await page.waitForTimeout(80)
    const result = await page.evaluate(measureScript)
    assert.equal(parseAlpha(result.nav.background), 1, '滚动与 transform 场景下导航背景仍应不透明')
    assert.match(result.hits.centerIcon, /friend-dock-backdrop/, 'transform 祖先下中心按钮仍不得穿透')
    await page.close()
  } finally {
    await browser.close()
  }
})

test('Chromium 引擎：导航层级与不透明背景仍正确', { skip: !chromiumAvailable }, async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(bundledChromiumPath && existsSync(bundledChromiumPath) ? {} : { executablePath: chromiumPath }),
  })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    await page.setContent(fixtureHtml(globals, { overlay: 'friend-dock' }), { waitUntil: 'load' })
    await page.waitForTimeout(120)
    const result = await page.evaluate(measureScript)
    assert.equal(parseAlpha(result.nav.background), 1)
    assert.ok(Number(result.nav.zIndex) < Number(result.backdrop.zIndex))
    assert.match(result.hits.centerIcon, /friend-dock-backdrop/)
    await page.screenshot({ path: join(screenshotDir, 'mobile-nav-chromium-dock-open.png') })
  } finally {
    await browser.close()
  }
})
