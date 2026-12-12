/* eslint-disable @typescript-eslint/no-explicit-any -- Playwright 浏览器对象仅用于专项运行时测试 */
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

const read = (path: string) => readFileSync(resolve(path), 'utf8')
const globals = read('app/globals.css')
const client = read('components/FriendDock.tsx')
const boundary = read('components/FriendDockBodyBoundary.tsx')
const layoutTool = read('lib/friend-dock-layout.ts')
const diagnostics = read('lib/friend-dock-diagnostics.ts')
const postDetailPage = read('app/posts/[postId]/page.tsx')
const appShell = read('components/layout/AppShell.tsx')

// ---------------------------------------------------------------------------
// 源码契约：根因与修复结构
// ---------------------------------------------------------------------------

test('面板主体始终挂载：顶部操作栏之外不存在主体条件卸载', () => {
  assert.match(client, /<div className="friend-dock-body">/)
  assert.match(client, /<FriendDockBodyBoundary[\s\S]*?<div className="friend-dock-body">/)
  assert.match(client, /<\/div>\s*<\/FriendDockBodyBoundary>/)
  assert.match(boundary, /friend-dock-body-fallback/)
})

test('移动端面板高度保留 100vh / vh 传统回退，且不再以 dvh 单独决定主体空间', () => {
  assert.match(globals, /height:82vh;\s*max-height:calc\(100vh - 120px\);\s*height:82dvh;/)
  assert.match(globals, /height:min\(82vh,calc\(var\(--friend-dock-viewport-height,100vh\) - 120px\)\)/)
  assert.match(globals, /height:82vh;\s*max-height:calc\(100vh - 120px\);[\s\S]{0,80}?height:82dvh;/)
  assert.match(globals, /\.friend-dock-backdrop \{[^}]*height:100vh;\s*height:100dvh;/)
})

test('父容器具有确定高度：视觉视口高度驱动像素级兜底', () => {
  assert.match(layoutTool, /export function getFriendDockPanelHeight\(viewportHeight: number\): number/)
  assert.match(layoutTool, /viewportHeight \* 0\.82/)
  assert.match(layoutTool, /viewportHeight - 120/)
  assert.match(client, /const panelFallbackHeight = isMobileDrawer \? getFriendDockPanelHeight\(viewport\.height\) : 0/)
  assert.match(client, /height: `\$\{panelFallbackHeight\}px`, maxHeight: `\$\{panelFallbackHeight\}px`/)
  assert.match(globals, /\.friend-dock-body \{[^}]*min-height:0; flex:1/)
})

test('打开动画失败不会隐藏内容：动画完成状态被诊断，主体不依赖动画结束事件', () => {
  assert.match(client, /onAnimationStart=\{\(\) => recordFriendDockDiag\('animation-start'\)\}/)
  assert.match(client, /onAnimationEnd=\{\(\) => recordFriendDockDiag\('animation-end'\)\}/)
  assert.doesNotMatch(client, /onAnimationEnd[\s\S]{0,200}set[A-Z][A-Za-z]*\(true\)/)
  assert.match(globals, /animation:friend-dock-drawer-in 180ms ease-out/)
})

test('加载 / 空数据 / 请求失败 / 渲染异常均有不塌陷的主体状态', () => {
  assert.match(client, /loadingList && !visibleUsers\.length && \(isSearchMode \|\| !friendListReady\) \? <p className="friend-dock-empty">加载中…<\/p>/)
  assert.match(client, /friend-dock-state is-error/)
  assert.match(client, /好友列表加载失败/)
  assert.match(client, /没有找到匹配用户|暂无好友/)
  assert.match(client, /friend-chat-list-error/)
  assert.match(boundary, /活跃症内容暂时无法显示/)
  assert.match(boundary, /recordFriendDockDiag\('render-error'/)
})

test('好友列表、通知中心、未读数量与关闭逻辑未被改写', () => {
  assert.match(client, /<Link[\s\S]*?href="\/notifications"[\s\S]*?通知中心/)
  assert.match(client, /friend-dock-notification-badge/)
  assert.match(client, /notifications: notificationUnreadCount,[\s\S]*?deriveFriendDockUnread\(unreadSummary, unreadSummaryAvailable,/)
  assert.match(client, /\{notificationUnreadCount \? \([\s\S]*?notificationUnreadCount > 99 \? '99\+' : notificationUnreadCount[\s\S]*?\) : null\}/)
  assert.match(client, /data-scroll-boundary=\{isMobileDrawer \|\| hasCoarsePrimaryPointer \? "modal" : "panel"\}/)
  assert.doesNotMatch(client, /(?:root|body|documentElement)\.style\.(?:overflow|position)\s*=\s*['"](?:hidden|fixed)['"]/)
  const shared = read('components/layout/OverlayScrollBoundaries.tsx')
  assert.match(shared, /:is\(\[role="dialog"\],\s*\[role="alertdialog"\]\)\[aria-modal="true"\]/)
  assert.match(shared, /scrollOrigin = \[window\.scrollX, window\.scrollY\]/)
  assert.match(shared, /if \(sameLocation && \(window\.scrollX !== scrollOrigin\[0\] \|\| window\.scrollY !== scrollOrigin\[1\]\)\)/)
  assert.match(shared, /window\.scrollTo\(\{ left: scrollOrigin\[0\], top: scrollOrigin\[1\], behavior: 'instant' \}\)/)
  assert.match(shared, /root\.removeAttribute\(mark\)/)
  assert.match(appShell, /<FriendDock /)
  assert.doesNotMatch(appShell, /pathname[^>]*<FriendDock/)
  assert.match(client, /onClick=\{closeDock\}/)
  assert.match(client, /aria-label="关闭活跃症窗口"/)
  assert.match(client, /新建分组/)
  assert.match(client, /<FriendSwipePager\b/)
  assert.match(read('components/FriendSwipePager.tsx'), /className="friend-dock-primary-tabs friend-swipe-tabs"[^>]*role="tablist"/)
})

test('活跃症的共享顶部在默认任务页保留通知入口，单人会话不显示入口', () => {
  const header = client.match(/<header className="friend-dock-header">[\s\S]*?<\/header>/)?.[0]
  assert.ok(header)
  assert.match(header, /\{!chatFriend \? \(\s*<Link\s+className="friend-dock-notifications-link"\s+href="\/notifications"/)
  assert.equal((header.match(/className="friend-dock-notifications-link"/g) ?? []).length, 1)
  assert.match(client, /defaultView: GrowthDockView \| null = 'today'/)
})

test('受控诊断只记录能力 / 尺寸 / 状态，不记录好友内容或凭据', () => {
  assert.match(diagnostics, /FRIEND_DOCK_DIAG_STAGES/)
  assert.match(diagnostics, /body-collapsed/)
  assert.match(diagnostics, /supportsDvh/)
  assert.match(diagnostics, /viewportHeight/)
  assert.match(client, /recordFriendDockDiag\('measure'/)
  assert.match(client, /recordFriendDockDiag\('friends-loading'/)
  assert.match(client, /recordFriendDockDiag\('friends-error'/)
  assert.match(boundary, /recordFriendDockDiag\('render-error'/)
  const diagnosticsCode = diagnostics.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(diagnosticsCode, /\b(nickname|avatarUrl|token|cookie|Authorization|privateMessage)\b/i)
})

test('帖子详情页沉浸式布局仍不隐藏活跃症面板或主体', () => {
  assert.match(globals, /body:has\(\.forum-discovery-detail-shell\) \.app-topbar,[^}]*display:none !important/)
  assert.doesNotMatch(globals, /body:has\(\.forum-discovery-detail-shell\)[^{}]*\.friend-dock-panel[^{}]*display:none/)
  assert.doesNotMatch(globals, /body:has\(\.forum-discovery-detail-shell\)[^{}]*\.friend-dock-body[^{}]*display:none/)
  assert.match(postDetailPage, /ForumDiscoveryDetailTopbar|forum-discovery-detail-shell/)
})

// ---------------------------------------------------------------------------
// 真实 WebKit 运行时验证：以生产 CSS 构建 DOM，并禁用现代尺寸声明模拟旧 WebKit。
// 不伪造 UA；真实 iOS 微信仍标记 NOT_RUN，等待用户手动验收。
// ---------------------------------------------------------------------------

let webkit: any = null
let chromium: any = null
try {
  const require = createRequire(`${process.cwd()}/`)
  const playwright = require('playwright')
  webkit = playwright.webkit
  chromium = playwright.chromium
} catch {
  /* 未安装 Playwright 时，运行时用例跳过；源码契约仍执行。 */
}

const webkitPath = (() => {
  try { return webkit ? webkit.executablePath() : '' } catch { return '' }
})()
const bundledChromiumPath = (() => {
  try { return chromium ? chromium.executablePath() : '' } catch { return '' }
})()
const systemChromePath = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find((path) => existsSync(path)) || ''
const chromiumPath = bundledChromiumPath && existsSync(bundledChromiumPath) ? bundledChromiumPath : systemChromePath
const webkitAvailable = Boolean(webkitPath && existsSync(webkitPath))
const chromiumAvailable = Boolean(chromium && chromiumPath)
const screenshotDir = process.env.ACTIVITY_DOCK_SCREENSHOT_DIR || mkdtempSync(join(tmpdir(), 'activity-dock-'))

function stripModernCss(css: string): string {
  const forbidden = /(?:dvh|svh|\bmin\(|\bmax\(|\bclamp\(|color-mix\()/i
  return css.replace(/([;{]\s*)([-\w-]+)\s*:\s*([^;}]+)(?=[;}])/g, (match, prefix: string, _prop: string, value: string) => {
    return forbidden.test(value) ? prefix : match
  })
}

function fixtureHtml(css: string): string {
  const rows = Array.from({ length: 24 }, (_, index) => `
    <section class="friend-dock-alpha-section" data-friend-section="${String.fromCharCode(65 + (index % 6))}">
      <h3 class="friend-dock-alpha-header">${String.fromCharCode(65 + (index % 6))}</h3>
      <div class="friend-chat-row"><div class="friend-chat-row-avatar"></div><div class="friend-chat-row-copy"><strong>病友 ${index + 1}</strong><small>在线</small></div></div>
    </section>`).join('')
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><style>${css}</style></head><body>
    <div class="app-shell"><main class="app-page-content site-page-main"><h1>私家E院</h1><p>页面背景内容</p></main></div>
    <div class="friend-dock" data-friend-dock-open="true"><div class="friend-dock-modal-root">
      <div class="friend-dock-backdrop"></div>
      <section class="friend-dock-panel is-list" style="--friend-dock-viewport-height:844px;--friend-dock-viewport-top:0px;height:692px;max-height:692px">
        <header class="friend-dock-header"><strong class="friend-dock-title">活跃症</strong><span class="friend-dock-count">24个病友</span><div class="friend-dock-header-actions"><a class="friend-dock-notifications-link"><span>通知中心</span><b class="friend-dock-notification-badge">12</b></a><button>×</button></div></header>
        <div class="friend-dock-body">
          <nav class="friend-dock-primary-tabs"><button class="is-active">好友</button><button>通讯录</button><button>今天只做一件事</button><button>新生活</button></nav>
          <div class="friend-list-layout">
            <div class="friend-dock-search"><input placeholder="搜索好友或其他用户"></div>
            <div class="friend-dock-group-toolbar"><div class="friend-dock-view-switch"><button class="is-active">A-Z</button><button>分组</button></div><button>新建分组</button></div>
            <div class="friend-dock-list-region"><div class="friend-dock-list">${rows}</div></div>
          </div>
        </div>
      </section>
    </div></div>
  </body></html>`
}

async function measure(page: any) {
  // 以字符串注入，避免 tsx/esbuild 的 __name 辅助函数进入 page.evaluate 序列化上下文。
  return page.evaluate(`(() => {
    function pick(selector) {
      const el = document.querySelector(selector);
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        height: Math.round(rect.height),
        width: Math.round(rect.width),
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
        computedHeight: cs.height,
        overflowY: cs.overflowY,
        opacity: cs.opacity,
        visibility: cs.visibility,
        position: cs.position,
        zIndex: cs.zIndex,
        backgroundColor: cs.backgroundColor
      };
    }
    return {
      viewport: { width: innerWidth, height: innerHeight },
      ua: navigator.userAgent,
      capabilities: {
        dvh: CSS.supports('height', '100dvh'),
        svh: CSS.supports('height', '100svh'),
        min: CSS.supports('height', 'min(82vh, 100vh)'),
        colorMix: CSS.supports('color', 'color-mix(in srgb, red, blue)')
      },
      panel: pick('.friend-dock-panel'),
      header: pick('.friend-dock-header'),
      body: pick('.friend-dock-body'),
      tabs: pick('.friend-dock-primary-tabs'),
      list: pick('.friend-dock-list'),
      badge: pick('.friend-dock-notification-badge')
    };
  })()`)
}

function assertVisible(result: any) {
  assert.ok(result.panel, '面板应挂载')
  assert.ok(result.header, '顶部操作栏应挂载')
  assert.ok(result.body, '主体应挂载')
  assert.ok(result.list, '好友列表应挂载')
  assert.ok(result.panel.height > 400, `面板高度异常：${result.panel.height}`)
  assert.ok(result.header.height > 40, `顶部操作栏高度异常：${result.header.height}`)
  assert.ok(result.body.height > 200, `主体高度异常：${result.body.height}`)
  assert.ok(result.tabs.height > 30, `栏目栏高度异常：${result.tabs.height}`)
  assert.ok(result.list.height > 100, `好友列表高度异常：${result.list.height}`)
  assert.ok(result.list.scrollHeight > result.list.clientHeight, '好友列表应可独立纵向滚动')
  assert.equal(result.body.visibility, 'visible')
  assert.notEqual(result.body.opacity, '0')
  assert.ok(result.badge && result.badge.height >= 16, '未读数量徽标应显示')
}

test('WebKit：禁用 dvh/min/color-mix 后，面板主体仍完整显示且可独立滚动', { skip: !webkitAvailable }, async () => {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
    await page.setContent(fixtureHtml(stripModernCss(globals)), { waitUntil: 'load' })
    await page.waitForTimeout(200)
    const result = await measure(page)
    assert.equal(result.capabilities.colorMix, true, '测试浏览器本身支持现代 CSS；本次仅禁用声明以模拟旧解析路径')
    assertVisible(result)
    await page.screenshot({ path: join(screenshotDir, 'activity-dock-webkit-legacy-fallback.png') })

    // 主体独立滚动不应带动外层 container；页面滚动由 body 锁定逻辑负责。
    const scrolled = await page.evaluate(() => {
      const list = document.querySelector<HTMLElement>('.friend-dock-list')!
      list.scrollTop = 120
      return { list: list.scrollTop, body: document.querySelector<HTMLElement>('.friend-dock-body')!.scrollTop }
    })
    assert.ok(scrolled.list > 0, '好友列表应发生滚动')
    assert.equal(scrolled.body, 0, '外层主体不应随列表滚动')
  } finally {
    await browser.close()
  }
})

test('WebKit：现代 CSS 路径、浅色/深色主题与禁用动画后均正常显示', { skip: !webkitAvailable }, async () => {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
    await page.setContent(fixtureHtml(globals), { waitUntil: 'load' })
    await page.waitForTimeout(200)
    assertVisible(await measure(page))
    await page.screenshot({ path: join(screenshotDir, 'activity-dock-webkit-light.png') })

    await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
    await page.waitForTimeout(100)
    const dark = await measure(page)
    assertVisible(dark)
    assert.doesNotMatch(dark.panel.backgroundColor, /rgba\(0, 0, 0, 0\)/)
    await page.screenshot({ path: join(screenshotDir, 'activity-dock-webkit-dark.png') })

    await page.addStyleTag({ content: '.friend-dock-panel{animation:none!important;transition:none!important}' })
    await page.waitForTimeout(100)
    assertVisible(await measure(page))
  } finally {
    await browser.close()
  }
})

test('WebKit：连续关闭 / 重新打开三次后主体高度与未读徽标保持一致', { skip: !webkitAvailable }, async () => {
  const browser = await webkit.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
    await page.setContent(fixtureHtml(stripModernCss(globals)), { waitUntil: 'load' })
    await page.waitForTimeout(150)
    const baseline = await measure(page)

    for (let cycle = 0; cycle < 3; cycle += 1) {
      await page.evaluate(() => {
        const root = document.querySelector('.friend-dock-modal-root') as HTMLElement
        root.dataset.saved = '1'
        root.style.display = 'none'
      })
      await page.waitForTimeout(50)
      await page.evaluate(() => {
        const root = document.querySelector('.friend-dock-modal-root') as HTMLElement
        root.style.display = ''
      })
      await page.waitForTimeout(120)
      const reopened = await measure(page)
      assertVisible(reopened)
      assert.equal(reopened.body.height, baseline.body.height, `第 ${cycle + 1} 次重开主体高度变化`)
      assert.equal(reopened.badge.height, baseline.badge.height, `第 ${cycle + 1} 次重开未读徽标变化`)
    }
  } finally {
    await browser.close()
  }
})

test('Chromium：PC 宽度下主体仍完整显示并独立滚动', { skip: !chromiumAvailable }, async () => {
  const browser = await chromium.launch({
    headless: true,
    ...(bundledChromiumPath && existsSync(bundledChromiumPath) ? {} : { executablePath: chromiumPath }),
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await page.setContent(fixtureHtml(globals), { waitUntil: 'load' })
    await page.waitForTimeout(150)
    assertVisible(await measure(page))
    await page.screenshot({ path: join(screenshotDir, 'activity-dock-chromium-desktop.png') })
  } finally {
    await browser.close()
  }
})
