import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, type Page } from 'playwright'
import sharp from 'sharp'

const buildDir = process.env.RX_BUILD_DIR || ''
const skip = !buildDir

const viewports = [
  { width: 360, height: 640, label: 'mobile-360' },
  { width: 390, height: 844, label: 'mobile-390' },
  { width: 768, height: 1024, label: 'tablet-768' },
  { width: 1024, height: 768, label: 'desktop-1024x768' },
  { width: 1280, height: 720, label: 'desktop-1280x720' },
  { width: 1440, height: 900, label: 'desktop-1440x900' },
  { width: 1920, height: 1080, label: 'desktop-1920x1080' },
] as const

type Layout = Readonly<{
  canvasWidth: number
  canvasHeight: number
  code: string | null
  theme: string | null
  boxWidth: number
  boxHeight: number
  boxTop: number
  boxBottom: number
  frameWidth: number
  overflow: number
  titleCenterY: number
  actionsCenterY: number
  saveRight: number
  historyLeft: number
  saveCount: number
  historyHref: string
  panelRight: number
  panelBottom: number
  panelTop: number
  shelfLeft: number
  shelfTop: number
  shelfWidth: number
  shelfItemCount: number
}>

async function readLayout(page: Page): Promise<Layout> {
  return await page.evaluate(() => {
    const rect = (element: Element | null) => {
      if (!element) return null
      const r = element.getBoundingClientRect()
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerY: (r.top + r.bottom) / 2 }
    }
    const canvas = document.querySelector('.daily-prescription-main .prescription-artwork-canvas') as HTMLCanvasElement | null
    const frame = document.querySelector('.daily-prescription-main .prescription-artwork')
    const panel = document.querySelector('.daily-prescription-panel')
    const title = document.querySelector('.daily-prescription-page-header h2')
    const actions = document.querySelector('.daily-prescription-actions')
    const save = document.querySelector('[data-prescription-save-button]')
    const history = document.querySelector('.daily-prescription-action[href="/prescription/history"]')
    const shelf = document.querySelector('[data-prescription-shelf]')
    const cr = rect(canvas)
    const fr = rect(frame)
    const pr = rect(panel)
    const tr = rect(title)
    const ar = rect(actions)
    const sr = rect(save)
    const hr = rect(history)
    const shr = rect(shelf)
    return {
      canvasWidth: canvas?.width || 0,
      canvasHeight: canvas?.height || 0,
      code: canvas?.getAttribute('data-prescription-code') || null,
      theme: canvas?.getAttribute('data-prescription-theme') || null,
      boxWidth: cr?.width || 0,
      boxHeight: cr?.height || 0,
      boxTop: cr?.top || 0,
      boxBottom: cr?.bottom || 0,
      frameWidth: fr?.width || 0,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      titleCenterY: tr?.centerY || 0,
      actionsCenterY: ar?.centerY || 0,
      saveRight: sr?.right || 0,
      historyLeft: hr?.left || 0,
      saveCount: document.querySelectorAll('[data-prescription-save-button]').length,
      historyHref: history?.getAttribute('href') || '',
      panelRight: pr?.right || 0,
      panelBottom: pr?.bottom || 0,
      panelTop: pr?.top || 0,
      shelfLeft: shr?.left || 0,
      shelfTop: shr?.top || 0,
      shelfWidth: shr?.width || 0,
      shelfItemCount: document.querySelectorAll('[data-prescription-shelf-item]').length,
    }
  })
}

async function boot(browser: Awaited<ReturnType<typeof chromium.launch>>, width: number, height: number, css: string, compiled: string) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 })
  await context.route('https://ecfc.fans/rx-theme-test', (route) => route.fulfill({
    status: 200,
    contentType: 'text/html',
    body: '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main class="site-page-main flat-page daily-prescription-page mx-auto max-w-7xl px-4 py-5 sm:px-5"><div class="daily-prescription-page-inner"><a class="daily-prescription-back" href="/checkin">← 返回每日挂号</a><div id="root"></div></div></main></body></html>',
  }))
  const page = await context.newPage()
  await page.goto('https://ecfc.fans/rx-theme-test', { waitUntil: 'domcontentloaded' })
  // next/link 在浏览器 bundle 中读取 process.env；测试页需提供最小 shim。
  await page.evaluate(`globalThis.process = { env: { NODE_ENV: 'production' } }`)
  await page.evaluate('Object.assign(globalThis, { __name: (target) => target })')
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
  await page.addStyleTag({ content: css })
  await page.evaluate(`(() => {
    const compiled = ${JSON.stringify(compiled)};
    const module = { exports: {} };
    new Function('module', 'exports', compiled)(module, module.exports);
    window.__mountPrescription = (theme) => {
      if (window.__unmountPrescription) window.__unmountPrescription();
      document.getElementById('root').innerHTML = '';
      window.__unmountPrescription = module.exports.mount(document.getElementById('root'), theme || 'CLASSIC');
    };
  })()`)
  await page.evaluate('window.__mountPrescription()')
  await page.waitForSelector('.daily-prescription-main .prescription-artwork-canvas.is-ready', { timeout: 30000 })
  await page.waitForSelector('[data-prescription-shelf-item]', { timeout: 30000 })
  await page.waitForTimeout(250)
  return { context, page }
}

test('每日处方双款式与双栏布局：响应式、款式持久化、处方架与高清导出', { skip }, async () => {
  const cssDir = join(buildDir, '.next', 'static', 'css')
  const cssFiles = (await readdir(cssDir)).filter((name) => name.endsWith('.css'))
  const css = (await Promise.all(cssFiles.map((name) => readFile(join(cssDir, name), 'utf8')))).join('\n')
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
  }
  const { outputFiles: [{ text: compiled }] } = await esbuild.build({
    entryPoints: ['tests/fixtures/prescription-experience-entry.tsx'],
    bundle: true,
    write: false,
    platform: 'browser',
    format: 'cjs',
    keepNames: false,
    loader: { '.tsx': 'tsx' },
    jsx: 'automatic',
    jsxImportSource: 'react',
    define: { 'process.env.NODE_ENV': '"production"' },
    alias: { '@': process.cwd() },
  })

  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
  const outDir = join(process.cwd(), 'artifacts', 'evidence', 'prescription-v1-1')
  await mkdir(outDir, { recursive: true })

  try {
    for (const viewport of viewports) {
      const { context, page } = await boot(browser, viewport.width, viewport.height, css, compiled)
      try {
        const layout = await readLayout(page)
        const isDesktop = viewport.width >= 1024

        assert.equal(layout.canvasWidth, 1080, `${viewport.label} 画布宽度`)
        assert.equal(layout.canvasHeight, 1536, `${viewport.label} 画布高度`)
        assert.equal(layout.code, 'ECFC-F244A087', `${viewport.label} 处方编号`)
        assert.equal(layout.theme, 'CLASSIC', `${viewport.label} 默认标准版`)
        assert.ok(Math.abs(layout.boxHeight / layout.boxWidth - 1536 / 1080) < 0.01, `${viewport.label} 保持 App 宽高比`)
        assert.ok(layout.overflow <= 1, `${viewport.label} 无横向溢出：${layout.overflow}`)
        assert.equal(await page.locator('.daily-prescription-back').textContent(), '← 返回每日挂号', `${viewport.label} 返回每日挂号入口保留`)
        assert.ok(Math.abs(layout.titleCenterY - layout.actionsCenterY) <= 2, `${viewport.label} 标题与操作同一行`)
        assert.equal(layout.saveCount, 1, `${viewport.label} 保存按钮只出现一次`)
        assert.equal(layout.historyHref, '/prescription/history', `${viewport.label} 历史处方入口保留`)
        assert.ok(layout.saveRight <= layout.historyLeft + 1, `${viewport.label} 保存按钮在历史按钮左侧`)
        assert.equal(layout.shelfItemCount, 6, `${viewport.label} 处方架首屏 6 张`)

        if (isDesktop) {
          assert.ok(layout.shelfLeft >= layout.panelRight - 1, `${viewport.label} 处方架位于今日处方右侧：${layout.shelfLeft}/${layout.panelRight}`)
          assert.ok(Math.abs(layout.shelfTop - layout.panelTop) <= 40, `${viewport.label} 双栏顶部对齐`)
          assert.ok(layout.boxWidth <= 462, `${viewport.label} 桌面处方图不过度放大：${layout.boxWidth}`)
          assert.ok(layout.boxWidth >= 320, `${viewport.label} 桌面处方图不致过小：${layout.boxWidth}`)
        } else {
          assert.ok(layout.shelfTop >= layout.panelBottom - 1, `${viewport.label} 移动端处方架纵向位于今日处方下方`)
          const maxArtwork = viewport.width >= 768 ? 422 : 382
          assert.ok(layout.boxWidth <= maxArtwork, `${viewport.label} 处方图宽度受控：${layout.boxWidth}`)
          assert.ok(layout.boxBottom <= viewport.height + 2, `${viewport.label} 首屏完整显示今日处方：${layout.boxBottom}/${viewport.height}`)
        }

        await page.screenshot({ path: join(outDir, `layout-${viewport.label}.png`), fullPage: true })

        await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
        await page.waitForTimeout(150)
        const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
        assert.ok(darkOverflow <= 1, `${viewport.label} 深色模式无横向溢出：${darkOverflow}`)
        if (viewport.label === 'desktop-1280x720' || viewport.label === 'mobile-390') {
          await page.screenshot({ path: join(outDir, `layout-${viewport.label}-dark.png`), fullPage: true })
        }
      } finally {
        await context.close()
      }
    }

    // 款式选择、临时预览、默认持久化、历史同步与高清导出。
    const { context, page } = await boot(browser, 1280, 900, css, compiled)
    try {
      await page.locator('[data-prescription-theme-button]').click()
      await page.waitForSelector('[data-prescription-theme-dialog]')
      assert.equal(await page.locator('[data-prescription-theme-option]').count(), 2, '款式选择器提供两个款式')
      assert.equal(await page.locator('[data-prescription-theme-default="CLASSIC"]').count(), 1, '标准版标记为账户默认')
      await page.waitForFunction(() => document.querySelectorAll('.prescription-theme-preview .prescription-artwork-canvas.is-ready').length === 2, null, { timeout: 30000 })
      await page.waitForTimeout(300)
      await page.screenshot({ path: join(outDir, 'theme-dialog-1280.png') })

      // 临时预览：立即切换展示，但不写入账户设置。
      await page.locator('[data-prescription-theme-option="CLINIC_MINIMAL"]').click()
      await page.waitForFunction(() => document.querySelector('.daily-prescription-main .prescription-artwork-canvas')?.getAttribute('data-prescription-theme') === 'CLINIC_MINIMAL')
      const previewState = await page.evaluate(() => ({
        hint: document.querySelector('[data-prescription-theme-hint]')?.textContent || '',
        shelfTheme: document.querySelector('[data-prescription-shelf-item] .prescription-artwork-canvas')?.getAttribute('data-prescription-theme') || '',
        patches: (window as unknown as { __prescriptionMock: { themePatchCalls: string[] } }).__prescriptionMock.themePatchCalls.length,
        historyRequests: (window as unknown as { __prescriptionMock: { historyRequests: string[] } }).__prescriptionMock.historyRequests.length,
      }))
      assert.match(previewState.hint, /临时预览/, '临时预览与账户默认区分')
      assert.equal(previewState.shelfTheme, 'CLINIC_MINIMAL', '处方架同步当前款式')
      assert.equal(previewState.patches, 0, '临时预览不写入账户设置')
      assert.equal(previewState.historyRequests, 1, '切换款式不重复请求历史数据')
      await page.waitForSelector('.daily-prescription-main .prescription-artwork-canvas.is-ready', { timeout: 30000 })
      await page.waitForTimeout(300)
      await page.screenshot({ path: join(outDir, 'theme-preview-minimal-1280.png') })

      // 取消预览 → 回到账户默认。
      await page.locator('[data-prescription-theme-dialog] .prescription-theme-action', { hasText: '取消' }).click()
      await page.waitForFunction(() => document.querySelector('.daily-prescription-main .prescription-artwork-canvas')?.getAttribute('data-prescription-theme') === 'CLASSIC')

      // 保存默认款式。
      await page.locator('[data-prescription-theme-button]').click()
      await page.waitForSelector('[data-prescription-theme-dialog]')
      await page.locator('[data-prescription-theme-option="CLINIC_MINIMAL"]').click()
      await page.locator('[data-prescription-theme-save]').click()
      await page.waitForFunction(() => (window as unknown as { __prescriptionMock: { themePatchCalls: string[] } }).__prescriptionMock.themePatchCalls.includes('CLINIC_MINIMAL'))
      await page.waitForFunction(() => (document.querySelector('[data-prescription-theme-hint]')?.textContent || '').includes('账户默认'))
      await page.locator('.prescription-theme-close').click()
      await page.waitForSelector('[data-prescription-theme-dialog]', { state: 'detached' })
      await page.screenshot({ path: join(outDir, 'minimal-desktop-1280.png'), fullPage: true })

      // 刷新/重新登录等价场景：账户设置仍为简洁版。
      await page.evaluate('window.__mountPrescription("CLINIC_MINIMAL")')
      await page.waitForFunction(() => document.querySelector('.daily-prescription-main .prescription-artwork-canvas')?.getAttribute('data-prescription-theme') === 'CLINIC_MINIMAL')
      const afterReload = await page.evaluate(() => (window as unknown as { __prescriptionMock: { theme: string } }).__prescriptionMock.theme)
      assert.equal(afterReload, 'CLINIC_MINIMAL', '刷新后读取账户默认款式')

      // 简洁版高清导出：1080×1536，编号位于图片底部且未被裁切。
      await page.locator('[data-prescription-save-button]').click()
      await page.waitForSelector('#prescription-preview-title', { timeout: 30000 })
      const minimalPreview = await page.evaluate(() => (document.querySelector('.prescription-preview-image') as HTMLImageElement | null)?.src || '')
      assert.ok(minimalPreview.startsWith('data:image/png;base64,'), '简洁版导出 PNG')
      const minimalPng = Buffer.from(minimalPreview.split(',')[1], 'base64')
      const minimalMeta = await sharp(minimalPng).metadata()
      assert.equal(minimalMeta.width, 1080)
      assert.equal(minimalMeta.height, 1536)
      const minimalCodeRegion = await sharp(minimalPng).extract({ left: 70, top: 1380, width: 640, height: 100 }).greyscale().raw().toBuffer()
      const minimalDarkPixels = [...minimalCodeRegion].filter((value) => value < 150).length
      assert.ok(minimalDarkPixels > 60, `简洁版编号区域有文字像素：${minimalDarkPixels}`)
      await writeFile(join(outDir, 'saved-minimal-hd.png'), minimalPng)
      await page.locator('.prescription-preview-close').click()

      // 恢复标准版。
      await page.locator('[data-prescription-theme-button]').click()
      await page.waitForSelector('[data-prescription-theme-dialog]')
      await page.locator('[data-prescription-theme-reset]').click()
      await page.waitForFunction(() => (window as unknown as { __prescriptionMock: { themePatchCalls: string[] } }).__prescriptionMock.themePatchCalls.includes('CLASSIC'))
      await page.locator('.prescription-theme-close').click()
      await page.waitForFunction(() => document.querySelector('.daily-prescription-main .prescription-artwork-canvas')?.getAttribute('data-prescription-theme') === 'CLASSIC')

      // 标准版高清导出回归：编号仍在纸张底部。
      await page.locator('[data-prescription-save-button]').click()
      await page.waitForSelector('#prescription-preview-title', { timeout: 30000 })
      const classicPreview = await page.evaluate(() => (document.querySelector('.prescription-preview-image') as HTMLImageElement | null)?.src || '')
      const classicPng = Buffer.from(classicPreview.split(',')[1], 'base64')
      const classicMeta = await sharp(classicPng).metadata()
      assert.equal(classicMeta.width, 1080)
      assert.equal(classicMeta.height, 1536)
      const classicCodeRegion = await sharp(classicPng).extract({ left: 70, top: 1180, width: 600, height: 70 }).greyscale().raw().toBuffer()
      const classicDarkPixels = [...classicCodeRegion].filter((value) => value < 170).length
      assert.ok(classicDarkPixels > 60, `标准版编号区域有文字像素：${classicDarkPixels}`)
      await writeFile(join(outDir, 'saved-classic-hd.png'), classicPng)
      await page.locator('.prescription-preview-close').click()

      // 处方架详情：查看完整图、保存、返回。
      await page.locator('[data-prescription-shelf-item]').first().click()
      await page.waitForSelector('[data-prescription-shelf-detail]')
      await page.waitForSelector('[data-prescription-shelf-detail] .prescription-artwork-canvas.is-ready', { timeout: 30000 })
      await page.waitForTimeout(300)
      await page.screenshot({ path: join(outDir, 'shelf-detail-1280.png') })
      await page.locator('[data-prescription-shelf-detail] .prescription-shelf-action', { hasText: '返回处方架' }).click()
      await page.waitForSelector('[data-prescription-shelf-detail]', { state: 'detached' })

      // 分页：加载更多不重复生成处方。
      await page.locator('[data-prescription-shelf-more]').click()
      await page.waitForFunction(() => document.querySelectorAll('[data-prescription-shelf-item]').length === 8)
      const historyRequests = await page.evaluate(() => (window as unknown as { __prescriptionMock: { historyRequests: string[] } }).__prescriptionMock.historyRequests)
      assert.deepEqual(historyRequests, ['1:6', '2:6'], '处方架分页加载，不重复请求')
    } finally {
      await context.close()
    }

    // 移动端简洁版截图。
    const mobile = await boot(browser, 390, 844, css, compiled)
    try {
      await mobile.page.evaluate('window.__mountPrescription("CLINIC_MINIMAL")')
      await mobile.page.waitForFunction(() => document.querySelector('.daily-prescription-main .prescription-artwork-canvas')?.getAttribute('data-prescription-theme') === 'CLINIC_MINIMAL')
      await mobile.page.waitForTimeout(200)
      await mobile.page.screenshot({ path: join(outDir, 'minimal-mobile-390.png'), fullPage: true })
    } finally {
      await mobile.context.close()
    }
  } finally {
    await browser.close()
  }
})
