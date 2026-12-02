import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'

const buildDir = process.env.RX_BUILD_DIR || ''
const skip = !buildDir

test('Web 处方页面：响应式、头像、保存图片与编号', { skip }, async () => {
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
  try {
    for (const width of [360, 390, 1280]) {
      const context = await browser.newContext({ viewport: { width, height: 1000 }, deviceScaleFactor: 1 })
      await context.route('https://ecfc.fans/rx-browser-test', (route) => route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main id="root" style="padding:16px"></main></body></html>',
      }))
      const page = await context.newPage()
      await page.goto('https://ecfc.fans/rx-browser-test', { waitUntil: 'domcontentloaded' })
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
        const frame = document.querySelector('.prescription-artwork')
        const cr = canvas?.getBoundingClientRect()
        const fr = frame?.getBoundingClientRect()
        return {
          canvasWidth: canvas?.width,
          canvasHeight: canvas?.height,
          boxWidth: cr?.width || 0,
          boxHeight: cr?.height || 0,
          frameWidth: fr?.width || 0,
          overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          code: canvas?.getAttribute('data-prescription-code'),
        }
      })
      assert.equal(layout.canvasWidth, 1080)
      assert.equal(layout.canvasHeight, 1536)
      assert.equal(layout.code, 'ECFC-F244A087')
      assert.ok(Math.abs(layout.boxHeight / layout.boxWidth - 1536 / 1080) < 0.01, `保持 App 宽高比：${layout.boxHeight}/${layout.boxWidth}`)
      assert.ok(layout.frameWidth <= width, `不超出屏幕：${layout.frameWidth}/${width}`)
      assert.ok(layout.overflow <= 1, `无横向溢出：${layout.overflow}`)

      await page.screenshot({ path: join(outDir, `web-page-${width}.png`), fullPage: false })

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
      if (width === 390) await writeFile(join(outDir, 'web-page-saved-390.png'), png)
      await page.locator('.prescription-preview-close').click()

      await page.evaluate(() => { document.documentElement.dataset.theme = 'midnight' })
      await page.waitForTimeout(150)
      const darkOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      assert.ok(darkOverflow <= 1)
      if (width === 390) await page.screenshot({ path: join(outDir, 'web-page-390-dark.png') })
      await context.close()
    }
  } finally {
    await browser.close()
  }
})
