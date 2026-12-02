import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'

const buildDir = process.env.RX_BUILD_DIR || ''
const skip = !buildDir

const viewports = [
  { width: 360, height: 640, label: 'mobile-360' },
  { width: 390, height: 844, label: 'mobile-390' },
  { width: 768, height: 1024, label: 'tablet-768' },
  { width: 1280, height: 720, label: 'desktop-1280x720' },
  { width: 1366, height: 768, label: 'desktop-1366x768' },
  { width: 1440, height: 900, label: 'desktop-1440x900' },
  { width: 1920, height: 1080, label: 'desktop-1920x1080' },
] as const

test('Web 每日处方布局：响应式、按钮同行、高清保存与编号', { skip }, async () => {
  const cssDir = join(buildDir, '.next', 'static', 'css')
  const cssFiles = (await readdir(cssDir)).filter((name) => name.endsWith('.css'))
  const css = (await Promise.all(cssFiles.map((name) => readFile(join(cssDir, name), 'utf8')))).join('\n')
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
    build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
  }
  const { outputFiles: [{ text: compiled }] } = await esbuild.build({
    entryPoints: ['tests/fixtures/prescription-page-entry.tsx'],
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
  const outDir = join(process.cwd(), 'artifacts', 'evidence', 'prescription')
  await mkdir(outDir, { recursive: true })
  let savedHdWritten = false

  try {
    for (const viewport of viewports) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        deviceScaleFactor: 1,
      })
      await context.route('https://ecfc.fans/rx-browser-test', (route) => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="root" style="padding:16px"></main></body></html>',
      }))
      const page = await context.newPage()
      await page.goto('https://ecfc.fans/rx-browser-test', { waitUntil: 'domcontentloaded' })
      await page.evaluate('Object.assign(globalThis, { __name: (target) => target })')
      await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
      await page.addStyleTag({ content: css })
      const script = `(async () => {
        const compiled = ${JSON.stringify(compiled)};
        const module = { exports: {} };
        new Function('module', 'exports', compiled)(module, module.exports);
        module.exports.mount(document.getElementById('root'), module.exports.fixture);
      })()`
      await page.evaluate(script)
      await page.waitForSelector('.prescription-artwork-canvas.is-ready', { timeout: 30000 })
      await page.waitForTimeout(300)

      const layout = await page.evaluate(() => {
        const canvas = document.querySelector('.prescription-artwork-canvas') as HTMLCanvasElement | null
        const frame = document.querySelector('.prescription-artwork') as HTMLElement | null
        const panel = document.querySelector('.daily-prescription-panel') as HTMLElement | null
        const title = document.querySelector('.daily-prescription-page-header h2') as HTMLElement | null
        const actions = document.querySelector('.daily-prescription-actions') as HTMLElement | null
        const save = document.querySelector('[data-prescription-save-button]') as HTMLElement | null
        const history = document.querySelector('.daily-prescription-action') as HTMLElement | null
        const rect = (element: HTMLElement | null) => {
          if (!element) return null
          const r = element.getBoundingClientRect()
          return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height, centerY: (r.top + r.bottom) / 2 }
        }
        const cr = rect(canvas)
        const fr = rect(frame)
        return {
          canvasWidth: canvas?.width || 0,
          canvasHeight: canvas?.height || 0,
          code: canvas?.getAttribute('data-prescription-code'),
          boxWidth: cr?.width || 0,
          boxHeight: cr?.height || 0,
          boxTop: cr?.top || 0,
          boxBottom: cr?.bottom || 0,
          frameWidth: fr?.width || 0,
          panelBorderLeft: panel ? getComputedStyle(panel).borderLeftWidth : '',
          title: rect(title),
          actions: rect(actions),
          save: rect(save),
          history: rect(history),
          saveCount: document.querySelectorAll('[data-prescription-save-button]').length,
          historyHref: history?.getAttribute('href') || '',
          hasKicker: document.body.innerText.includes('E院每日功能'),
          hasLargeHeading: Boolean(document.querySelector('.daily-prescription-page-heading h1')),
          hasStats: document.body.innerText.includes('今日获得') || document.body.innerText.includes('累计获取'),
          nestedArticleCount: document.querySelectorAll('.daily-prescription-panel article').length,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        }
      })

      assert.equal(layout.canvasWidth, 1080)
      assert.equal(layout.canvasHeight, 1536)
      assert.equal(layout.code, 'ECFC-F244A087')
      assert.ok(Math.abs(layout.boxHeight / layout.boxWidth - 1536 / 1080) < 0.01, `保持 App 宽高比：${layout.boxHeight}/${layout.boxWidth}`)
      assert.ok(layout.frameWidth <= viewport.width, `不超出屏幕：${layout.frameWidth}/${viewport.width}`)
      assert.ok(layout.boxWidth <= 380, `桌面预览不超过 380px：${layout.boxWidth}`)
      assert.ok(layout.boxBottom <= viewport.height + 1, `首屏完整显示处方：bottom=${layout.boxBottom}, viewport=${viewport.height}`)
      assert.ok(layout.overflow <= 1, `无横向溢出：${layout.overflow}`)
      assert.equal(layout.panelBorderLeft, '0px', '无左侧蓝色装饰竖线')
      assert.equal(layout.hasKicker, false, '已移除 E院每日功能')
      assert.equal(layout.hasLargeHeading, false, '已移除大字号每日处方标题')
      assert.equal(layout.hasStats, false, '已移除今日/累计统计')
      assert.equal(layout.nestedArticleCount, 0, '已移除无实际用途的嵌套容器')
      assert.equal(layout.saveCount, 1, '保存按钮只出现一次')
      assert.equal(layout.historyHref, '/prescription/history', '历史处方入口保留')
      assert.ok(layout.title && layout.actions, '标题与操作区存在')
      assert.ok(Math.abs(layout.title.centerY - layout.actions.centerY) <= 2, '标题与按钮同一行对齐')
      assert.ok(layout.save && layout.history, '保存与历史按钮存在')
      assert.ok(layout.save.right <= layout.history.left + 1, `保存按钮在历史按钮左侧：${layout.save.right}/${layout.history.left}`)
      assert.ok(layout.save.right <= viewport.width && layout.history.right <= viewport.width, '按钮不超出视口')

      await page.screenshot({ path: join(outDir, `layout-${viewport.label}.png`), fullPage: true })

      if (viewport.label === 'mobile-390' && !savedHdWritten) {
        await page.locator('[data-prescription-save-button]').click()
        await page.waitForSelector('#prescription-preview-title', { timeout: 30000 })
        const preview = await page.evaluate(() => {
          const image = document.querySelector('.prescription-preview-image') as HTMLImageElement | null
          return image?.src || ''
        })
        assert.ok(preview.startsWith('data:image/png;base64,'), '保存生成 PNG data URL')
        const png = Buffer.from(preview.split(',')[1], 'base64')
        const metadata = await sharp(png).metadata()
        assert.equal(metadata.width, 1080)
        assert.equal(metadata.height, 1536)
        const codeRegion = await sharp(png).extract({ left: 70, top: 1180, width: 600, height: 70 }).greyscale().raw().toBuffer()
        const darkPixels = [...codeRegion].filter((value) => value < 170).length
        assert.ok(darkPixels > 60, `实际图片编号区域有文字像素：${darkPixels}`)
        await writeFile(join(outDir, 'saved-prescription-hd.png'), png)
        savedHdWritten = true
        await page.locator('.prescription-preview-close').click()
      }

      await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
      await page.waitForTimeout(150)
      const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(darkOverflow <= 1, `深色模式无横向溢出：${darkOverflow}`)

      if (viewport.label === 'mobile-390') {
        await page.screenshot({ path: join(outDir, 'layout-mobile-390-dark.png'), fullPage: true })
      }
      if (viewport.label === 'desktop-1280x720') {
        await page.screenshot({ path: join(outDir, 'layout-desktop-1280x720-dark.png'), fullPage: true })
      }
      await context.close()
    }
    assert.equal(savedHdWritten, true, '已产出高清保存图片')
  } finally {
    await browser.close()
  }
})
