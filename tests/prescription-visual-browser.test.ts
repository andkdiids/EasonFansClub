import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'

const fixture = {
  dateKey: '2026-12-02',
  points: 13,
  prescriptionCode: 'ECFC-F244A087',
  issuedAtBeijing: '2026-12-02 18:43',
  lyric: { text: '感情总是善良，残忍的是人会成长。', songTitle: '不如这样' },
  user: { uid: 1, nickname: 'Andkdiids', avatarUrl: null },
}

test('Web 处方按 App beta.38 规格渲染，编号写入图片底部', async () => {
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
  try {
    const page = await browser.newPage()
    const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
      build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
    }
    const { outputFiles: [{ text: compiled }] } = await esbuild.build({
      entryPoints: ['lib/prescription-canvas.ts'],
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'cjs',
      keepNames: false,
      alias: { '@': process.cwd() },
    })

    const script = `(async () => {
      const compiled = ${JSON.stringify(compiled)};
      const fixture = ${JSON.stringify(fixture)};
      const bundleModule = { exports: {} };
      new Function('module', 'exports', compiled)(bundleModule, bundleModule.exports);
      const mod = bundleModule.exports;
      const calls = [];
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
        calls.push({ text: String(text), x, y, width: this.measureText(String(text)).width, font: this.font });
        return original.apply(this, arguments);
      };
      try {
        const canvas = document.createElement('canvas');
        const drawn = mod.drawPrescriptionCanvas(canvas, fixture, { avatar: null });
        const context = canvas.getContext('2d');
        const topLeft = Array.from(context.getImageData(4, 4, 1, 1).data);
        const paperPixel = Array.from(context.getImageData(400, 700, 1, 1).data);
        return {
          dataUrl: canvas.toDataURL('image/png'),
          calls,
          texts: mod.prescriptionArtworkTexts(fixture),
          spec: drawn.spec,
          topLeft,
          paperPixel,
        };
      } finally {
        CanvasRenderingContext2D.prototype.fillText = original;
      }
    })()`
    const result = await page.evaluate(script) as {
      dataUrl: string
      calls: Array<{ text: string; x: number; y: number; width: number }>
      spec: { palette: { id: string } }
      topLeft: number[]
      paperPixel: number[]
    }

    assert.equal(result.calls.some((call) => call.text === '不如这样'), true, '歌曲名已绘制')
    assert.equal(result.calls.some((call) => call.text.includes('感情总是善良')), true, '歌词已绘制')
    assert.equal(result.calls.some((call) => call.text === '挂号费 +13'), true, '奖励已绘制')
    assert.equal(result.calls.some((call) => call.text === '2026.12.02'), true, '日期已绘制')
    assert.equal(result.calls.some((call) => call.text === 'Andkdiids'), true, '昵称已绘制')

    const codeCall = result.calls.find((call) => call.text === '处方编号 ECFC-F244A087')
    assert.ok(codeCall, '处方编号必须参与 canvas 绘制')
    assert.equal(codeCall!.x, 82)
    assert.ok(codeCall!.y >= 1180 && codeCall!.y <= 1240, `编号位于纸张底部：${codeCall!.y}`)
    assert.ok(codeCall!.width <= 480, `编号不得超出纸张：${codeCall!.width}`)

    assert.equal(result.spec.palette.id, 'forest-orange')
    assert.deepEqual(result.topLeft.slice(0, 3), [35, 103, 68], '背景色与 App 调色板一致')
    assert.notDeepEqual(result.paperPixel.slice(0, 3), result.topLeft.slice(0, 3), '纸张与背景分层')

    const png = Buffer.from(result.dataUrl.split(',')[1], 'base64')
    const metadata = await sharp(png).metadata()
    assert.equal(metadata.format, 'png')
    assert.equal(metadata.width, 1080)
    assert.equal(metadata.height, 1536)

    const codeRegion = await sharp(png).extract({ left: 70, top: 1180, width: 600, height: 70 }).greyscale().raw().toBuffer()
    const darkPixels = [...codeRegion].filter((value) => value < 170).length
    assert.ok(darkPixels > 60, `编号区域应有可见文字像素：${darkPixels}`)

    const outDir = process.env.RX_EVIDENCE_DIR || join(tmpdir(), 'ecfc-prescription-browser')
    await mkdir(outDir, { recursive: true })
    await writeFile(join(outDir, 'web-prescription-2026-12-02.png'), png)
    await page.setViewportSize({ width: 1080, height: 1536 })
    await page.setContent(`<body style="margin:0;background:#111"><img src="${result.dataUrl}" style="display:block;width:1080px;height:1536px"></body>`)
    await page.screenshot({ path: join(outDir, 'web-prescription-preview.png') })
  } finally {
    await browser.close()
  }
})

test('长歌曲名与长歌词在固定画布内缩放换行，不越界', async () => {
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
  try {
    const page = await browser.newPage()
    const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
      build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
    }
    const { outputFiles: [{ text: compiled }] } = await esbuild.build({
      entryPoints: ['lib/prescription-canvas.ts'], bundle: true, write: false,
      platform: 'browser', format: 'cjs', keepNames: false, alias: { '@': process.cwd() },
    })
    const longFixture = {
      ...fixture,
      points: 12345,
      lyric: {
        songTitle: '如果这一生只有一次机会遇见你我会好好珍惜',
        text: '也许当时忙着微笑和哭泣，忙着追逐天空中的流星，人理所当然的忘记，是谁风里雨里一直默默守护在原地。',
      },
    }
    const result = await page.evaluate(`(async () => {
      const compiled = ${JSON.stringify(compiled)};
      const data = ${JSON.stringify(longFixture)};
      const module = { exports: {} };
      new Function('module', 'exports', compiled)(module, module.exports);
      const calls = [];
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
        calls.push({ text: String(text), x, y, width: this.measureText(String(text)).width, scale: this.getTransform().a });
        return original.apply(this, arguments);
      };
      try {
        const canvas = document.createElement('canvas');
        module.exports.drawPrescriptionCanvas(canvas, data, { avatar: null });
        return { calls, dataUrl: canvas.toDataURL('image/png') };
      } finally { CanvasRenderingContext2D.prototype.fillText = original; }
    })()`) as { calls: Array<{ text: string; x: number; y: number; width: number; scale: number }>, dataUrl: string }

    const title = result.calls.find((call) => call.text.startsWith('如果这一生'))
    assert.ok(title, '长歌曲名仍被绘制')
    assert.ok(title!.width * title!.scale <= 661, `歌曲名缩放后不超过标题框：${title!.width * title!.scale}`)
    const quoteCalls = result.calls.filter((call) => call.text.includes('也许当时忙着') || call.text.includes('流星') || call.text.includes('忘记') || call.text.includes('守护'))
    assert.ok(quoteCalls.length >= 2 && quoteCalls.length <= 4, `长歌词换行不超过 4 行：${quoteCalls.length}`)
    assert.ok(quoteCalls.every((call) => call.width <= 651), '歌词行不超出引用框')
    assert.ok(result.calls.every((call) => call.y >= 0 && call.y <= 1536), '所有文字位于画布内')
    assert.equal(result.calls.some((call) => call.text === '处方编号 ECFC-F244A087'), true)
    const png = Buffer.from(result.dataUrl.split(',')[1], 'base64')
    const metadata = await sharp(png).metadata()
    assert.equal(metadata.width, 1080)
    assert.equal(metadata.height, 1536)
  } finally {
    await browser.close()
  }
})
