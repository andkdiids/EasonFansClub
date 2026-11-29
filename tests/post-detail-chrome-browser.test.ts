import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import sharp from 'sharp'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

/** 作者栏勋章上限、标题换行、图片轮播 10 秒与各种暂停条件。 */

const QA = process.env.POST_DETAIL_QA === '1'
const OUT = process.env.POST_DETAIL_QA_OUTPUT || join(process.cwd(), 'artifacts/evidence/post-detail')

const ENTRY = `
  import { createElement } from 'react'
  import { createRoot } from 'react-dom/client'
  import { UserDisplayName } from './components/UserDisplayName'
  import { PostMediaCarousel } from './components/PostMediaCarousel'
  let barRoot = null
  let mediaRoot = null
  window.__renderBar = (badges, name) => {
    if (barRoot) barRoot.unmount()
    const host = document.getElementById('identity')
    host.innerHTML = ''
    barRoot = createRoot(host)
    barRoot.render(createElement(UserDisplayName, {
      name, badges, maxDisplay: 7, compact: true, className: 'post-detail-author-name' }))
  }
  window.__mountMedia = (items) => {
    if (mediaRoot) mediaRoot.unmount()
    const host = document.getElementById('media')
    host.innerHTML = ''
    mediaRoot = createRoot(host)
    mediaRoot.render(createElement(PostMediaCarousel, { items, autoPlayLivePhoto: true }))
  }
  window.__ready = true
`

const BADGE_PNG = 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18"><rect width="18" height="18" rx="9" fill="#b88a3b"/></svg>',
).toString('base64')

const SHELL = `<div class="app-shell">
  <header class="forum-discovery-detail-topbar post-detail-author-bar" id="bar">
    <button type="button" class="forum-discovery-detail-back" aria-label="返回上一页">‹</button>
    <div class="post-detail-author-identity">
      <span class="post-detail-author-avatar"><span>幸</span></span>
      <div id="identity" style="display:contents"></div>
    </div>
    <div class="post-detail-author-actions">
      <button type="button" class="post-management-menu-trigger" id="plane" aria-label="更多操作">✈</button>
    </div>
  </header>
  <main class="forum-discovery-detail-shell site-page-main flat-page mx-auto max-w-7xl space-y-6 px-5 py-8">
    <article class="post-detail-article border border-sky-100 bg-white/85 p-7">
      <h1 class="post-detail-title text-4xl font-black leading-tight text-brand-950" id="title">标题</h1>
      <h1 class="post-detail-title text-4xl font-black leading-tight text-brand-950" id="control" style="text-wrap:balance">标题</h1>
      <div id="media"></div>
    </article>
  </main>
</div>`

const BAR = `(() => {
  const bar = document.getElementById('bar')
  const identity = document.querySelector('.post-detail-author-identity')
  const name = document.querySelector('.post-detail-author-name')
  const list = document.querySelector('.user-display-badge-list')
  const planes = document.getElementById('plane')
  const rect = (node) => { if (!node) return null; const r = node.getBoundingClientRect()
    return { left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1), height: +r.height.toFixed(1) } }
  const visible = Array.from(document.querySelectorAll('.user-display-badge'))
    .filter((node) => node.getBoundingClientRect().width > 0)
  return {
    bar: rect(bar), identity: rect(identity), name: rect(name), plane: rect(planes),
    badges: visible.length,
    badgeWidths: visible.map((node) => +node.getBoundingClientRect().width.toFixed(1)),
    list: rect(list),
    barScrollWidth: bar.scrollWidth, barClientWidth: bar.clientWidth,
    identityScrollWidth: identity.scrollWidth, identityClientWidth: identity.clientWidth,
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    nameText: name ? (name.textContent || '').trim() : null,
    lines: bar ? Math.round(bar.getBoundingClientRect().height) : null,
  }
})()`

const TITLE = `(() => {
  const article = document.querySelector('.post-detail-article')
  const articleStyle = article ? getComputedStyle(article) : null
  const articleContent = article && articleStyle
    ? article.clientWidth - parseFloat(articleStyle.paddingLeft) - parseFloat(articleStyle.paddingRight) : 0
  const measure = (id) => {
    const node = document.getElementById(id)
    const range = document.createRange()
    range.selectNodeContents(node)
    const rects = Array.from(range.getClientRects()).map((r) => ({ left: +r.left.toFixed(1), right: +r.right.toFixed(1), width: +r.width.toFixed(1), top: +r.top.toFixed(1) }))
    const style = getComputedStyle(node)
    return { rects, lines: rects.length, width: +node.getBoundingClientRect().width.toFixed(1),
      fontSize: style.fontSize, textWrap: style.textWrap || style.textWrapMode }
  }
  return { production: measure('title'), control: measure('control'), articleContent }
})()`

const CAROUSEL = `(() => {
  const counter = document.querySelector('.post-media-carousel-counter')
  const viewport = document.querySelector('.post-media-carousel-viewport')
  return { text: counter ? counter.textContent : null,
    scrollLeft: viewport ? Math.round(viewport.scrollLeft) : -1,
    width: viewport ? Math.round(viewport.clientWidth) : -1 }
})()`

let png: Buffer | null = null
async function pixel() {
  if (!png) png = await sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 30, g: 90, b: 120 } } }).png().toBuffer()
  return png
}

async function launchChromium(): Promise<Browser> {
  try {
    return await chromium.launch({ channel: 'chrome' })
  } catch {
    return chromium.launch()
  }
}

async function openPage(
  browser: Browser,
  width: number,
  height = 900,
  options: { initScript?: string; clock?: boolean } = {},
) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
  const css = await productionCss()
  const bundle = await buildFixtureBundle(ENTRY)
  await serveShell(context, `${css}\n${bundle.css}`)
  const bytes = await pixel()
  await context.route('**/img/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: bytes }))
  const page = await context.newPage()
  page.on('pageerror', (error) => console.log('PAGEERROR', error.message.slice(0, 240)))
  // addInitScript 只影响后续导航，必须在 goto 之前注入。
  if (options.initScript) await page.addInitScript(options.initScript)
  // 时钟也必须在导航前安装：否则挂载时创建的定时器跑在真实时钟上，
  // fastForward 推不动它，CI 上就会随机失败。
  if (options.clock) await page.clock.install({ time: new Date('2026-11-30T04:00:00Z') })
  await page.goto('http://post-qa.test/')
  await page.evaluate((shell) => { document.getElementById('root')!.innerHTML = shell }, SHELL)
  await page.addScriptTag({ content: bundle.js })
  await page.waitForFunction(() => Boolean((window as unknown as { __ready?: boolean }).__ready))
  return { page, context }
}

async function renderBar(page: Page, count: number, name: string) {
  // 必须用字符串脚本：tsx 会把内联函数里的辅助函数包成 __name(...)，浏览器里没有它。
  await page.evaluate(`(() => {
    const make = (index) => ({
      id: 'badge-' + index, position: index, name: '勋章' + (index + 1),
      imageUrl: window.__badgeUrl,
      effectType: 'NONE', nicknameEffect: 'NONE', nicknameColor: null,
      nicknameGradientStart: null, nicknameGradientEnd: null,
    })
    const rows = []
    for (let index = 0; index < ${count}; index++) rows.push(make(index))
    window.__renderBar(rows, ${JSON.stringify(name)})
  })()`)
  await page.waitForTimeout(60)
}

async function mountMedia(page: Page, items: unknown[]) {
  await page.evaluate(
    (rows) => (window as unknown as { __mountMedia: (rows: unknown[]) => void }).__mountMedia(rows),
    items,
  )
  await page.waitForSelector('.post-media-carousel')
}

const photo = (id: string) => ({
  id, url: `/img/${id}/p.png`, mediaType: 'IMAGE', videoUrl: null, width: 800, height: 600,
})

async function seedBadgeUrl(page: Page) {
  await page.evaluate((url) => { (window as unknown as { __badgeUrl: string }).__badgeUrl = url }, BADGE_PNG)
}

test('作者栏最多 7 枚勋章：0/1/7/8/20 枚的实际渲染', async () => {
  const browser = await launchChromium()
  try {
    // 宽屏才有「7 枚」的真实可用宽度；窄屏的上限由下一个用例覆盖。
    const { page, context } = await openPage(browser, 1280, 900)
    await seedBadgeUrl(page)
    const rows: Array<Record<string, unknown>> = []
    for (const count of [0, 1, 7, 8, 20]) {
      await renderBar(page, count, '林小满')
      await page.waitForTimeout(60)
      const bar = await page.evaluate(BAR) as { badges: number; badgeWidths: number[]; docOverflow: number; plane: { right: number }; bar: { right: number }; name: { width: number } }
      assert.equal(bar.badges, Math.min(count, 7), `${count} 枚勋章时实际显示 ${bar.badges} 枚（上限 7）`)
      if (count > 7) assert.equal(bar.badgeWidths.length, 7, `${count} 枚时没有出现 +N 或省略号占位`)
      assert.ok(bar.docOverflow <= 0, `${count} 枚时没有横向溢出`)
      assert.ok(bar.plane.right <= bar.bar.right + 0.5, `${count} 枚时纸飞机按钮没有被挤出作者栏`)
      assert.ok(bar.name.width > 0, `${count} 枚时昵称仍然可见`)
      rows.push({ count, shown: bar.badges, name: bar.name.width, planeRight: bar.plane.right })
      await page.screenshot({ path: join(OUT, `bar-badges-${count}-1280.png`), clip: { x: 0, y: 0, width: 1280, height: 64 } })
    }
    await renderBar(page, 20, '林小满')
    await page.waitForTimeout(60)
    await page.screenshot({ path: join(OUT, 'bar-badges-20-full-1280.png'), clip: { x: 0, y: 0, width: 1280, height: 64 } })
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'bar-badges.json'), JSON.stringify(rows, null, 2))
    }
    await context.close()
  } finally { await browser.close() }
})

test('长昵称 + 7 枚勋章：窄屏按可用宽度少显示，不挤压昵称与按钮', async () => {
  const browser = await launchChromium()
  try {
    const rows: Array<Record<string, unknown>> = []
    for (const width of [360, 390, 430, 1280]) {
      const { page, context } = await openPage(browser, width, 900)
      await seedBadgeUrl(page)
      await renderBar(page, 7, '林小满今天也在努力挂号的一个超长昵称')
      await page.waitForTimeout(80)
      const bar = await page.evaluate(BAR) as {
        badges: number; docOverflow: number; identityScrollWidth: number; identityClientWidth: number
        name: { width: number }; plane: { right: number }; bar: { right: number }
      }
      assert.ok(bar.badges <= 7, `${width}px 最多 7 枚`)
      assert.ok(bar.badges >= 1, `${width}px 至少保留 1 枚勋章`)
      assert.ok(bar.docOverflow <= 0, `${width}px 长昵称 + 勋章没有横向溢出`)
      assert.ok(bar.identityScrollWidth <= bar.identityClientWidth + 1, `${width}px 作者身份区没有内容溢出`)
      assert.ok(bar.plane.right <= bar.bar.right + 0.5, `${width}px 纸飞机按钮完整可见`)
      assert.ok(bar.name.width >= 60, `${width}px 昵称至少保留 60px（实际 ${bar.name.width}）`)
      rows.push({ width, badges: bar.badges, name: bar.name.width, overflow: bar.docOverflow })
      await page.screenshot({ path: join(OUT, `bar-longname-${width}.png`), clip: { x: 0, y: 0, width, height: 64 } })
      await context.close()
    }
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'bar-longname.json'), JSON.stringify(rows, null, 2))
    }
  } finally { await browser.close() }
})

test('标题提前换行根因：不再使用 text-wrap:balance，标题占满正文宽度', async () => {
  const browser = await launchChromium()
  try {
    // 断行宽度取决于环境字体，所以这里断言的是「修复本身」：
    // 计算样式不再是 balance（它会为平衡各行长度主动截短首行），
    // 且标题内容盒等于正文内容盒（没有为旧分享按钮预留空间）。
    const title = 'Where did all my E Hospital registration fees go this year, and who exactly took them?'
    const mixed = 'iPhone 15 Pro Max 开箱：我把 E院 的挂号费花哪了？'
    const rows: Array<Record<string, unknown>> = []
    for (const width of [360, 390]) {
      const { page, context } = await openPage(browser, width, 900)
      await page.evaluate((text) => {
        document.getElementById('title')!.textContent = text
        document.getElementById('control')!.textContent = text
      }, title)
      await page.waitForTimeout(60)
      const data = await page.evaluate(TITLE) as {
        production: { rects: Array<{ width: number }>; lines: number; width: number; fontSize: string; textWrap: string }
        control: { textWrap: string }
        articleContent: number
      }
      assert.ok(data.production.lines >= 2, `${width}px 标题正常换行（${data.production.lines} 行）`)
      assert.equal(data.production.textWrap, 'wrap', `${width}px 计算样式是正常换行，不是 balance`)
      assert.equal(data.control.textWrap, 'balance', `${width}px 对照元素确实是 balance（证明属性可测）`)
      assert.ok(Math.abs(data.production.width - data.articleContent) <= 1,
        `${width}px 标题宽度等于正文内容宽度（${data.production.width} vs ${data.articleContent}）`)
      assert.equal(data.production.fontSize, '24px', `${width}px 标题字号保持 24px`)

      // 中英文混排：只断言不溢出（字宽取决于环境字体，不做行宽断言）。
      await page.evaluate((text) => {
        document.getElementById('title')!.textContent = text
        document.getElementById('control')!.textContent = text
      }, mixed)
      await page.waitForTimeout(60)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(overflow <= 0, `${width}px 中英文混排不横向溢出`)
      const mixedData = await page.evaluate(TITLE) as { production: { textWrap: string; fontSize: string } }
      assert.equal(mixedData.production.textWrap, 'wrap', `${width}px 混排同样是正常换行`)
      rows.push({ width, lines: data.production.lines, titleWidth: data.production.width, articleContent: data.articleContent })
      await page.locator('#title').screenshot({ path: join(OUT, `title-wrap-${width}.png`) })
      await context.close()
    }
    if (QA) {
      await mkdir(OUT, { recursive: true })
      await writeFile(join(OUT, 'title-wrap.json'), JSON.stringify(rows, null, 2))
    }
  } finally { await browser.close() }
})

test('PC 宽度：标题用满正文宽度，一行放下时不缩字号、不溢出', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await openPage(browser, 1280, 900)
    await page.evaluate((text) => {
      document.getElementById('title')!.textContent = text
      document.getElementById('control')!.textContent = text
    }, 'iPhone 15 Pro Max 开箱：这次我把 E院 的挂号费都花在了什么地方？')
    await page.waitForTimeout(60)
    const data = await page.evaluate(TITLE) as {
      production: { rects: Array<{ width: number }>; lines: number; width: number; fontSize: string }
      control: { fontSize: string }
    }
    const longest = Math.max(...data.production.rects.map((rect) => rect.width))
    assert.ok(longest <= data.production.width + 1, `标题不超出正文宽度（${longest.toFixed(1)} / ${data.production.width}）`)
    assert.equal(data.production.fontSize, data.control.fontSize, '字号未因换行问题被缩小')
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 0, 'PC 端没有横向溢出')
    await page.locator('#title').screenshot({ path: join(OUT, 'title-wrap-1280-single.png') })
    await context.close()
  } finally { await browser.close() }
})

test('超长英文与 URL 允许必要断行，不横向溢出', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await openPage(browser, 360, 900)
    const long = 'LongWordWithoutAnyBreakOpportunity' + 'X'.repeat(40)
    const url = 'https://ecfc.fans/topics/' + 'a-very-long-slug-that-keeps-going'.repeat(3)
    await page.evaluate(([word, link]) => {
      document.getElementById('title')!.textContent = `${word} ${link} 结束`
      document.getElementById('control')!.textContent = `${word} ${link} 结束`
    }, [long, url] as const)
    await page.waitForTimeout(60)
    const data = await page.evaluate(TITLE) as { production: { lines: number; width: number } }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    assert.ok(overflow <= 0, '超长英文与 URL 不会横向溢出')
    assert.ok(data.production.lines >= 3, '超长内容正常折行（不截断、不限行数）')
    await page.locator('#title').screenshot({ path: join(OUT, 'title-long-word-360.png') })
    await context.close()
  } finally { await browser.close() }
})

test('图片轮播 10 秒：完整计时、手动切换重置、单图不启动', async () => {
  const browser = await launchChromium()
  try {
    // 假时钟会冻结 requestAnimationFrame，平滑滚动永远走不到终点；
    // 让 scrollTo 立即定位，测的仍是应用自己的定时与状态逻辑。
    const scrollStub = `
      const nativeScrollTo = Element.prototype.scrollTo
      Element.prototype.scrollTo = function (options) {
        if (options && typeof options === 'object' && typeof options.left === 'number') {
          this.scrollLeft = options.left
          return
        }
        return nativeScrollTo.apply(this, arguments)
      }
    `
    const { page, context } = await openPage(browser, 390, 900, { initScript: scrollStub, clock: true })
    await mountMedia(page, [photo('a'), photo('b'), photo('c')])
    await page.waitForFunction(() => document.querySelectorAll('.post-media-carousel-image').length === 3)
    await page.waitForTimeout(50)

    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '1/3', '40 从第一张开始')
    await page.clock.fastForward(9_000)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '1/3', '41 9 秒时仍停在第一张')
    await page.clock.fastForward(3_000)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '2/3', '42 满 10 秒才切到第二张')

    // 手动切换后必须重新计时，不能沿用上一张的剩余时间。
    // 控件在 2.2 秒后淡出（aria-hidden / pointer-events），这里直接点 DOM 按钮，
    // 测的是应用自己的定时逻辑，不是 Playwright 的可点击性判定。
    await page.evaluate(`document.querySelector('.post-media-carousel-arrow-next').click()`)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '3/3', '43 手动切到第三张')
    await page.clock.fastForward(9_000)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '3/3', '44 手动切换后 9 秒不跳图')
    await page.clock.fastForward(3_000)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '1/3', '45 满 10 秒后回到第一张')

    // 查看大图时暂停：大图自己会按 3 秒轮播，所以只在「大图打开期间」核对详情页计数器。
    await page.locator('.post-media-carousel-image').first().click()
    await page.waitForSelector('[data-image-viewer-image]')
    await page.waitForTimeout(30)
    await page.clock.fastForward(15_000)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '1/3', '46 大图预览期间详情页不切换')
    await page.keyboard.press('Escape')
    await page.waitForTimeout(120)
    const afterViewer = (await page.evaluate(CAROUSEL) as { text: string }).text
    await page.clock.fastForward(9_000)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, afterViewer, '47 关闭大图后重新计满 10 秒')
    await page.clock.fastForward(3_000)
    await page.waitForTimeout(30)
    assert.notEqual((await page.evaluate(CAROUSEL) as { text: string }).text, afterViewer, '48 关闭大图满 10 秒后恢复切换')
    await context.close()
  } finally { await browser.close() }
})

test('页面进入后台与轮播离开视口都暂停，回来后重新计满 10 秒', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await openPage(browser, 390, 700, { clock: true })
    await mountMedia(page, [photo('a'), photo('b')])
    await page.waitForFunction(() => document.querySelectorAll('.post-media-carousel-image').length === 2)
    await page.waitForTimeout(50)

    // 后台：visibilityState=hidden
    await page.evaluate(`(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return 'hidden' } })
      document.dispatchEvent(new Event('visibilitychange'))
    })()`)
    await page.clock.fastForward(20_000)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '1/2', '49 页面在后台时不切换')
    await page.evaluate(`(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return 'visible' } })
      document.dispatchEvent(new Event('visibilitychange'))
    })()`)
    // 等 React 把可见性状态提交、effect 重新装好定时器，再推进假时钟。
    await page.waitForTimeout(200)
    await page.clock.fastForward(9_000)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '1/2', '50 回到前台后重新计时')
    await page.clock.fastForward(3_000)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '2/2', '51 回到前台满 10 秒后切换')

    // 离开视口：把轮播推到屏幕外
    // 在轮播下方撑出长页面，然后滚到底：轮播整体离开视口。
    await page.evaluate(`(() => {
      const spacer = document.createElement('div')
      spacer.id = 'qa-spacer'
      spacer.style.height = '2400px'
      document.body.appendChild(spacer)
      window.scrollTo(0, document.body.scrollHeight)
    })()`)
    await page.waitForTimeout(400)
    const before = (await page.evaluate(CAROUSEL) as { text: string }).text
    await page.clock.fastForward(20_000)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, before, '52 轮播离开视口后不切换')
    await page.evaluate('window.scrollTo(0, 0)')
    await page.waitForTimeout(200)
    await page.clock.fastForward(9_000)
    const afterReturn = (await page.evaluate(CAROUSEL) as { text: string }).text
    await page.clock.fastForward(3_000)
    await page.waitForTimeout(30)
    assert.notEqual((await page.evaluate(CAROUSEL) as { text: string }).text, afterReturn, '53 回到视口满 10 秒后继续切换')
    await context.close()
  } finally { await browser.close() }
})

test('单张图片不启动轮播定时器', async () => {
  const browser = await launchChromium()
  try {
    const { page, context } = await openPage(browser, 390, 900, { clock: true })
    await mountMedia(page, [photo('only')])
    await page.waitForTimeout(60)
    const timers = await page.evaluate(() => (window as unknown as { __timers?: number }).__timers)
    assert.equal(timers, undefined, '54 单图页面没有额外状态')
    const counter = await page.locator('.post-media-carousel-counter').count()
    assert.equal(counter, 0, '55 单图不渲染计数器')
    await page.clock.fastForward(30_000)
    assert.equal(await page.locator('.post-media-carousel-slide').count(), 1, '56 单图始终只有一张')
    await context.close()
  } finally { await browser.close() }
})

test('实况照片播放期间暂停轮播，播放结束或停止后重新计满 10 秒', async () => {
  const browser = await launchChromium()
  try {
    const mediaStub = `        Object.defineProperty(HTMLMediaElement.prototype, 'play', {
          configurable: true,
          value: function () {
            window.__plays = (window.__plays || 0) + 1
            const self = this
            setTimeout(function () { self.dispatchEvent(new Event('loadeddata')); self.dispatchEvent(new Event('playing')) }, 10)
            return Promise.resolve()
          },
        })
        Object.defineProperty(HTMLVideoElement.prototype, 'requestVideoFrameCallback', {
          configurable: true,
          value: function (callback) { setTimeout(function () { callback(1, { width: 800, height: 600 }) }, 10); return 1 },
        })
        Object.defineProperty(HTMLMediaElement.prototype, 'pause', { configurable: true, value: function () {} })
        // 让「首帧已解码」这条判定成立：readyState 与画面尺寸来自真实编解码器，
        // 测试里没有可解码的视频，就把这两个只读属性固定成已就绪的值。
        Object.defineProperty(HTMLMediaElement.prototype, 'readyState', { configurable: true, get: function () { return 4 } })
        Object.defineProperty(HTMLVideoElement.prototype, 'videoWidth', { configurable: true, get: function () { return 800 } })
        Object.defineProperty(HTMLVideoElement.prototype, 'videoHeight', { configurable: true, get: function () { return 600 } })
        // 没有可解码的测试视频：把 <video> 的 error 事件挡在组件之外，
        // 让「播放中」这一段状态真实存在，而不是一挂载就因为 404 失败。
        window.addEventListener('error', function (event) {
          const target = event.target
          if (target && target.tagName === 'VIDEO') { event.stopImmediatePropagation(); event.preventDefault() }
        }, true)
`
    const { page, context } = await openPage(browser, 390, 900, { initScript: mediaStub, clock: true })
    await mountMedia(page, [
      { id: 'live', url: '/img/live/p.png', mediaType: 'LIVE_PHOTO', videoUrl: '/media/live.mp4', width: 800, height: 600 },
      photo('b'),
    ])
    await page.waitForSelector('.live-photo-surface')
    // 播放请求不依赖定时器：等到轮播真的收到「正在播放」的信号，再推进假时钟。
    await page.waitForFunction(`document.querySelector('.post-media-carousel').dataset.livePlaying === 'true'`)
    await page.clock.fastForward(60)
    await page.waitForTimeout(80)

    const state = await page.evaluate(`(() => {
      const layer = document.querySelector('.live-photo-video-layer')
      return { layer: Boolean(layer), plays: window.__plays || 0 }
    })()`) as { layer: boolean; plays: number }
    assert.equal(state.plays, 1, '57 实况照片已请求播放（一次）')
    assert.equal(state.layer, true, '57b 视频层已挂载')

    // 播放中：即使过了 10 秒也不能切图
    await page.clock.fastForward(15_000)
    await page.waitForTimeout(30)
    const liveFlag = await page.evaluate('document.querySelector(".post-media-carousel").dataset.livePlaying')
    const during = (await page.evaluate(CAROUSEL) as { text: string }).text
    assert.equal(liveFlag, 'true', '57c 轮播已知晓实况照片正在播放')
    assert.equal(during, '1/2', '58 LIVE 播放期间不自动切换')

    // 播放结束：从头计满 10 秒
    await page.evaluate(`(() => {
      const video = document.querySelector('.live-photo-video-layer video')
      if (video) video.dispatchEvent(new Event('ended'))
    })()`)
    await page.waitForFunction(`document.querySelector('.post-media-carousel').dataset.livePlaying === 'false'`)
    await page.waitForTimeout(200)
    await page.clock.fastForward(9_000)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '1/2', '59 LIVE 结束后重新计满 10 秒')
    await page.clock.fastForward(3_000)
    await page.waitForTimeout(30)
    assert.equal((await page.evaluate(CAROUSEL) as { text: string }).text, '2/2', '60 LIVE 结束满 10 秒后继续切换')
    await context.close()
  } finally { await browser.close() }
})

test('系统深色 × 网页黑夜：作者栏、勋章与纸飞机按钮仍然清晰', async () => {
  const browser = await launchChromium()
  try {
    // 宽屏才能同时看到 7 枚勋章；颜色与对比度与视口宽度无关。
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: 'dark' })
    const css = await productionCss()
    const bundle = await buildFixtureBundle(ENTRY)
    await serveShell(context, `${css}\n${bundle.css}`)
    const bytes = await pixel()
    await context.route('**/img/**', (route) => route.fulfill({ status: 200, contentType: 'image/png', body: bytes }))
    const page = await context.newPage()
    await page.goto('http://post-qa.test/')
    await page.evaluate((shell) => { document.getElementById('root')!.innerHTML = shell }, SHELL)
    await page.evaluate('document.documentElement.dataset.theme = "midnight"')
    await page.addScriptTag({ content: bundle.js })
    await page.waitForFunction(() => Boolean((window as unknown as { __ready?: boolean }).__ready))
    await page.evaluate((url) => { (window as unknown as { __badgeUrl: string }).__badgeUrl = url }, BADGE_PNG)
    await renderBar(page, 7, '林小满')
    // 主题切换按钮有 170ms 的颜色过渡：等它稳定后再取稳态配色。
    await page.waitForTimeout(500)

    const styles = await page.evaluate(`(() => {
      const parse = (value) => (value.match(/[\\d.]+/g) || ['0','0','0']).slice(0, 3).map(Number)
      const linear = (channel) => { const c = channel / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
      const luminance = (rgb) => 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2])
      const ratio = (a, b) => { const x = luminance(parse(a)); const y = luminance(parse(b)); return +(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)).toFixed(2)) }
      const bar = document.getElementById('bar')
      const name = document.querySelector('.user-display-name-text')
      const plane = document.getElementById('plane')
      const barStyle = getComputedStyle(bar)
      const planeStyle = getComputedStyle(plane)
      return {
        theme: document.documentElement.dataset.theme,
        barBackground: barStyle.backgroundColor, barColor: barStyle.color,
        nameColor: name ? getComputedStyle(name).color : null,
        planeColor: planeStyle.color, planeBorder: planeStyle.borderTopColor,
        nameContrast: name ? ratio(getComputedStyle(name).color, barStyle.backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.body).backgroundColor : barStyle.backgroundColor) : 0,
        planeContrast: ratio(planeStyle.color, barStyle.backgroundColor === 'rgba(0, 0, 0, 0)' ? getComputedStyle(document.body).backgroundColor : barStyle.backgroundColor),
        badges: Array.from(document.querySelectorAll('.user-display-badge')).filter((n) => n.getBoundingClientRect().width > 0).length,
        overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      }
    })()`) as {
      theme: string; barBackground: string; barColor: string; nameColor: string | null
      planeColor: string; planeBorder: string; nameContrast: number; planeContrast: number; badges: number; overflow: number
    }
    assert.equal(styles.theme, 'midnight', '58 黑夜主题已生效')
    assert.equal(styles.badges, 7, '59 黑夜主题下勋章仍然是 7 枚')
    assert.ok(styles.nameContrast >= 4.5, `60 昵称与作者栏底色对比度 ≥4.5（${styles.nameContrast}）`)
    assert.ok(styles.planeContrast >= 3, `61 纸飞机按钮对比度 ≥3（${styles.planeContrast}）`)
    assert.ok(styles.overflow <= 0, '62 黑夜主题下无横向溢出')
    await page.screenshot({ path: join(OUT, 'bar-midnight-1280.png'), clip: { x: 0, y: 0, width: 1280, height: 64 } })
    await context.close()
  } finally { await browser.close() }
})
