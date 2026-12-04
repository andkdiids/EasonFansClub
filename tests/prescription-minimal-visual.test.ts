import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { chromium } from 'playwright'
import sharp from 'sharp'

const fixture = {
  dateKey: '2026-12-03',
  points: 13,
  prescriptionCode: 'ECFC-F244A087',
  issuedAtBeijing: '2026-12-03 18:43',
  lyric: { text: '感情总是善良，残忍的是人会成长。', songTitle: '不如这样' },
  user: { uid: 1, nickname: 'Andkdiids', avatarUrl: null },
}

test('简洁版处方：内容完整、纯白纸张黑白油墨、编号固定在图片底部且缩略图等比', async () => {
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
  try {
    const page = await browser.newPage()
    const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as {
      build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }>
    }
    const { outputFiles: [{ text: compiled }] } = await esbuild.build({
      entryPoints: ['lib/prescription-canvas-minimal.ts'],
      bundle: true,
      write: false,
      platform: 'browser',
      format: 'cjs',
      keepNames: false,
      alias: { '@': process.cwd() },
    })

    const result = await page.evaluate(`(async () => {
      const compiled = ${JSON.stringify(compiled)};
      const fixture = ${JSON.stringify(fixture)};
      const module = { exports: {} };
      new Function('module', 'exports', compiled)(module, module.exports);
      const calls = [];
      const original = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y) {
        const transform = this.getTransform();
        calls.push({ text: String(text), x, y, absX: transform.a * x + transform.e, absY: transform.d * y + transform.f, width: this.measureText(String(text)).width, scale: transform.a });
        return original.apply(this, arguments);
      };
      try {
        const canvas = document.createElement('canvas');
        module.exports.drawClinicMinimalPrescriptionCanvas(canvas, fixture, { avatar: null });
        const context = canvas.getContext('2d');
        const paperPixel = Array.from(context.getImageData(4, 4, 1, 1).data);
        const canvasSize = { width: canvas.width, height: canvas.height };
        const dataUrl = canvas.toDataURL('image/png');
        const thumb = document.createElement('canvas');
        module.exports.drawClinicMinimalPrescriptionCanvas(thumb, fixture, { avatar: null, scale: 0.4 });
        return {
          calls,
          paperPixel,
          canvasSize,
          thumb: { width: thumb.width, height: thumb.height },
          dataUrl,
          tokens: module.exports.CLINIC_MINIMAL_THEME_TOKENS,
          texts: module.exports.drawClinicMinimalPrescriptionCanvas ? null : null,
        };
      } finally {
        CanvasRenderingContext2D.prototype.fillText = original;
      }
    })()`) as {
      calls: Array<{ text: string; x: number; y: number; absX: number; absY: number; width: number; scale: number }>
      paperPixel: number[]
      canvasSize: { width: number; height: number }
      thumb: { width: number; height: number }
      dataUrl: string
      tokens: { paper: string; ink: string }
    }

    const texts = result.calls.map((call) => call.text)
    assert.equal(texts.includes('私家E院'), true, '品牌标识')
    assert.equal(texts.includes('每日处方'), true, '文档类型')
    assert.equal(texts.includes('不如这样'), true, '处方主题')
    assert.equal(texts.includes('2026.12.03'), true, '日期')
    assert.equal(texts.includes('UID 00001'), true, 'UID')
    assert.equal(texts.includes('Andkdiids'), true, '昵称')
    assert.equal(texts.some((text) => text.includes('感情总是善良')), true, '处方正文')
    assert.equal(texts.includes('挂号费 +13'), true, '奖励')
    // 纯打印排版：不再出现字段标签与彩色装饰。
    for (const label of ['处方主题', '处方正文', '奖励', 'DATE']) {
      assert.equal(texts.includes(label), false, `移除字段标签：${label}`)
    }

    const codeCall = result.calls.find((call) => call.text === '处方编号 ECFC-F244A087')
    assert.ok(codeCall, '编号参与绘制')
    // 编号在平移后的内容左边界绘制，缩放后仍不出内容宽度。
    assert.ok(codeCall!.width * codeCall!.scale <= 560, `编号不超出内容宽度：${codeCall!.width * codeCall!.scale}`)
    assert.ok(codeCall!.absX >= 80 && codeCall!.absX <= 96, `编号左对齐内容边界：${codeCall!.absX}`)
    assert.ok(codeCall!.absY >= 1400 && codeCall!.absY <= 1470, `编号位于图片最底部区域：${codeCall!.absY}`)
    assert.ok(codeCall!.absY + codeCall!.scale * 24 <= 1536, '编号不被裁切')

    assert.ok(result.paperPixel[0] > 240, `纯白纸张底色：${result.paperPixel.slice(0, 3).join(',')}`)
    assert.ok(Math.max(...result.paperPixel.slice(0, 3)) - Math.min(...result.paperPixel.slice(0, 3)) <= 2, '纸张为中性白，无米色偏移')
    assert.equal(result.canvasSize.width, 1080)
    assert.equal(result.canvasSize.height, 1536)
    assert.equal(result.thumb.width, 432)
    assert.equal(result.thumb.height, 614)

    const png = Buffer.from(result.dataUrl.split(',')[1], 'base64')
    const metadata = await sharp(png).metadata()
    assert.equal(metadata.width, 1080)
    assert.equal(metadata.height, 1536)

    // 纯白纸张：整张图必须是中性灰阶，不能残留米色或彩色强调。
    const flat = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const { data, info } = flat
    let nonMonochrome = 0
    for (let index = 0; index < data.length; index += info.channels) {
      const r = data[index]
      const g = data[index + 1]
      const b = data[index + 2]
      if (Math.max(r, g, b) - Math.min(r, g, b) > 12) nonMonochrome += 1
    }
    const totalPixels = info.width * info.height
    assert.ok(nonMonochrome / totalPixels < 0.002, `黑白印刷：彩色像素比例 ${(nonMonochrome / totalPixels).toFixed(4)}`)

    // 纸张纹理：空白区域不能是完全平坦的色块。
    const paperRegion = await sharp(png).extract({ left: 120, top: 700, width: 400, height: 260 }).greyscale().raw().toBuffer()
    const paperValues = [...paperRegion]
    const paperMean = paperValues.reduce((sum, value) => sum + value, 0) / paperValues.length
    const paperVariance = paperValues.reduce((sum, value) => sum + (value - paperMean) ** 2, 0) / paperValues.length
    assert.ok(paperMean > 244, `纸张接近纯白：${paperMean.toFixed(1)}`)
    assert.ok(paperVariance > 2, `纸张存在自然纤维纹理：方差 ${paperVariance.toFixed(2)}`)
    assert.ok(paperVariance < 400, `纹理低对比度：方差 ${paperVariance.toFixed(2)}`)

    // 油墨：正文区域存在明显黑色笔画，且无大面积彩色。
    const inkRegion = await sharp(png).extract({ left: 80, top: 360, width: 920, height: 220 }).greyscale().raw().toBuffer()
    const inkValues = [...inkRegion]
    assert.ok(inkValues.filter((value) => value < 90).length > 400, '标题与正文为黑色油墨')

    const codeRegion = await sharp(png).extract({ left: 70, top: 1390, width: 640, height: 90 }).greyscale().raw().toBuffer()
    const darkPixels = [...codeRegion].filter((value) => value < 150).length
    assert.ok(darkPixels > 60, `实际图片编号区域有文字像素：${darkPixels}`)

    const outDir = process.env.RX_EVIDENCE_DIR || join(tmpdir(), 'ecfc-prescription-browser')
    await mkdir(outDir, { recursive: true })
    await writeFile(join(outDir, 'minimal-canvas.png'), png)
  } finally {
    await browser.close()
  }
})
