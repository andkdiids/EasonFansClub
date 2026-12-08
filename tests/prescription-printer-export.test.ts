import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { prescriptionPrinterGeometry } from '../lib/prescription-printer-export'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

test('printer places the intact 1080×1536 paper inside the original outlet', () => {
  const g = prescriptionPrinterGeometry(1080, 1536)
  const scale = g.machineWidth / 480
  assert.ok((g.paperTop - 54) / scale >= 187 && (g.paperTop - 54) / scale <= 212)
  assert.ok(1080 / scale < 294)
  assert.ok(Math.abs(g.paperLeft + 540 - g.width / 2) <= 0.5)
  assert.ok(g.height >= g.paperTop + 1536)
})

const entry = `
  import { createRoot } from 'react-dom/client'
  import { useState } from 'react'
  import { SavePrescriptionButton } from './components/games/SavePrescriptionButton'
  const current = {
    dateKey:'2026-12-07', points:27, prescriptionCode:'QA-CURRENT', issuedAtBeijing:'2026-12-07 08:20',
    lyric:{songTitle:'唱片的清晨',text:'风走过窗台。\\n唱片缓缓转动。'},
    user:{uid:77,nickname:'测试院友🧑‍🎤'}
  }
  const historical = {
    ...current, dateKey:'2026-11-11', points:7, prescriptionCode:'QA-HISTORY',
    issuedAtBeijing:'2026-11-11 19:21',
    lyric:{songTitle:'海面和灯光',text:'故乡的灯静静亮着。\\n这是历史处方测试数据。'}
  }
  function App() {
    const [theme, setTheme] = useState('CLASSIC')
    return <main>
      <button type="button" onClick={() => setTheme(theme === 'CLASSIC' ? 'CLINIC_MINIMAL' : 'CLASSIC')}>切换款式</button>
      <section aria-label="当天"><SavePrescriptionButton data={current} theme={theme}/></section>
      <section aria-label="历史"><SavePrescriptionButton data={historical} theme={theme}/></section>
    </main>
  }
  createRoot(document.getElementById('root')).render(<App/>)
`

async function assertSamePaper(original: Buffer, withPrinter: Buffer) {
  const paper = await sharp(original).metadata()
  assert.equal(paper.width, 1080)
  assert.equal(paper.height, 1536)
  const { paperTop, paperLeft, width, height } = prescriptionPrinterGeometry(1080, 1536)
  const composed = await sharp(withPrinter).metadata()
  assert.equal(composed.width, width)
  assert.equal(composed.height, height)
  const [originalPixels, printedPixels] = await Promise.all([
    sharp(original).ensureAlpha().raw().toBuffer(),
    sharp(withPrinter).extract({ left: paperLeft, top: paperTop, width: 1080, height: 1536 }).ensureAlpha().raw().toBuffer(),
  ])
  assert.equal(printedPixels.equals(originalPixels), true, 'all source pixels, position, dimensions and alpha must match exactly')
}

test('four PNG combinations preserve both original papers pixel for pixel; history and download match preview', {
  skip: process.env.RX_PRINTER_QA !== '1', timeout: 100_000,
}, async () => {
  const [bundle, css] = await Promise.all([buildFixtureBundle(entry), productionCss()])
  const out = process.env.RX_EVIDENCE_DIR
  if (out) await mkdir(out, { recursive: true })
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 800 }, acceptDownloads: true })
      await serveShell(context, css + bundle.css)
      let requests = 0
      await context.route('**/api/entertainment/daily-draw**', (route) => { requests += 1; return route.abort() })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const dialog = page.getByRole('dialog', { name:'保存处方' })
      const open = async (scope: string) => {
        await page.getByRole('region', { name:scope }).getByRole('button', { name:'保存处方' }).click()
        await dialog.locator('img').nth(1).waitFor()
      }
      const read = async (label: string) => {
        const src = await dialog.getByRole('button', { name:label }).locator('img').getAttribute('src')
        assert.ok(src?.startsWith('data:image/png;base64,'))
        return Buffer.from(src!.split(',')[1], 'base64')
      }
      await open('当天')
      const rect = await dialog.boundingBox()
      assert.ok(rect && Math.abs(rect.y + rect.height / 2 - 400) < 5, '样式弹窗垂直居中')
      assert.equal(await dialog.getByRole('button', { name:'仅处方纸' }).count(), 1)
      assert.equal(await dialog.getByRole('button', { name:'带打印机' }).count(), 1)
      const standard = await read('仅处方纸')
      const standardPrinter = await read('带打印机')
      await assertSamePaper(standard, standardPrinter)
      await dialog.getByRole('button', { name:'关闭保存样式' }).click()
      await page.getByRole('button', { name:'切换款式' }).click()
      await open('当天')
      const minimal = await read('仅处方纸')
      const minimalPrinter = await read('带打印机')
      await assertSamePaper(minimal, minimalPrinter)
      assert.equal(minimal.equals(standard), false, 'changing themes changes only the source paper')
      if (out) {
        await writeFile(join(out, `01-standard-${width}.png`), standard)
        await writeFile(join(out, `02-minimal-${width}.png`), minimal)
        await writeFile(join(out, `03-printer-standard-${width}.png`), standardPrinter)
        await writeFile(join(out, `04-printer-minimal-${width}.png`), minimalPrinter)
        await page.screenshot({ path: join(out, `styles-${width}.png`) })
      }
      await dialog.getByRole('button', { name:'带打印机' }).click()
      await dialog.getByRole('button', { name:'保存图片' }).click()
      const saved = page.getByRole('dialog', { name:'处方图片已生成' })
      await saved.waitFor()
      const selected = await saved.locator('img').getAttribute('src')
      assert.equal(Buffer.from(selected!.split(',')[1], 'base64').equals(minimalPrinter), true)
      await page.getByRole('button', { name:'关闭处方图片预览' }).click()
      await open('历史')
      assert.equal(await dialog.getByRole('button', { name:'带打印机' }).getAttribute('aria-pressed'), 'true')
      const history = await read('仅处方纸')
      await assertSamePaper(history, await read('带打印机'))
      assert.equal(history.equals(minimal), false)
      assert.equal(requests, 0)
      await context.close()
    } finally {
      await browser.close()
    }
  }
})
