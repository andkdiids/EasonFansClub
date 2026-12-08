import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import test from 'node:test'
import { chromium, webkit } from 'playwright'
import sharp from 'sharp'
import { wrapPrinterText, PRINTER_PAPER_TOP, PRINTER_PAPER_WIDTH, PRINTER_EXPORT_WIDTH } from '../lib/prescription-printer-export'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

test('large printer export uses the original slot coordinates and wraps without losing lines', () => {
  const value = '春雨🧑‍🎤緩緩\n\n唱片不快不慢'
  const rows = wrapPrinterText(value, 3, (line) => [...new Intl.Segmenter().segment(line)].length)
  assert.equal(rows.join('').replace(/\n/g, ''), value.replace(/\n/g, ''))
  assert.ok(rows.includes(''))
  assert.ok(rows.some((line) => line.includes('🧑‍🎤')))
  assert.ok(PRINTER_EXPORT_WIDTH >= 1080)
  const scale = (PRINTER_EXPORT_WIDTH - 144) / 480
  assert.ok((PRINTER_PAPER_TOP - 54) / scale >= 187 && (PRINTER_PAPER_TOP - 54) / scale <= 212)
  assert.ok(PRINTER_PAPER_WIDTH / scale < 294)
})

const entry = `
  import { createRoot } from 'react-dom/client'
  import { SavePrescriptionButton } from './components/games/SavePrescriptionButton'
  const current = {
    dateKey:'2026-12-07', points:27, prescriptionCode:'QA-CURRENT', issuedAtBeijing:'2026-12-07 08:20',
    lyric:{songTitle:'唱片的清晨',text:'风走过窗台。\\n唱片缓缓转动。'},
    user:{uid:77,nickname:'测试院友🧑‍🎤'}
  }
  const historical = {
    ...current, dateKey:'2026-11-11', points:7, prescriptionCode:'QA-HISTORY',
    issuedAtBeijing:'2026-11-11 19:21',
    lyric:{songTitle:'海面和灯光',text:Array.from({length:20},(_,i)=>'测试长歌词第'+(i+1)+'行，字句完整保留。').join('\\n')}
  }
  createRoot(document.getElementById('root')).render(<main>
    <section aria-label="当天"><SavePrescriptionButton data={current}/></section>
    <section aria-label="历史"><SavePrescriptionButton data={historical}/></section>
  </main>)
`
test('actual classic and printer PNGs: desktop/mobile picker, retained preference, historical line growth', {
  skip: process.env.RX_PRINTER_QA !== '1', timeout: 100_000,
}, async () => {
  const [bundle, css] = await Promise.all([buildFixtureBundle(entry), productionCss()])
  const out = process.env.RX_EVIDENCE_DIR
  if (out) await mkdir(out, { recursive: true })
  for (const [engine, width] of [[chromium, 1280], [webkit, 390]] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height: 800 }, acceptDownloads:true,
        ...(out && width === 390 ? { recordVideo: { dir: out, size: { width, height: 800 } } } : {}),
      })
      await serveShell(context, css + bundle.css)
      let requests = 0
      await context.route('**/api/entertainment/daily-draw**', (route) => { requests += 1; return route.abort() })
      const page = await context.newPage()
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      await page.getByRole('region', { name:'当天' }).getByRole('button', { name:'保存处方' }).click()
      const dialog = page.getByRole('dialog', { name:'保存处方' })
      await dialog.locator('img').nth(1).waitFor()
      const rect = await dialog.boundingBox()
      assert.ok(rect && Math.abs(rect.y + rect.height / 2 - 400) < 5, '样式弹窗垂直居中')
      if (out) await page.screenshot({ path: join(out, `styles-${width}.png`) })
      const read = async (label: string) => {
        const src = await dialog.getByRole('button', { name:label }).locator('img').getAttribute('src')
        assert.ok(src?.startsWith('data:image/png;base64,'))
        return Buffer.from(src!.split(',')[1], 'base64')
      }
      const classic = await read('经典处方')
      const printer = await read('复古打印机')
      assert.equal((await sharp(classic).metadata()).width, 1080)
      const first = await sharp(printer).metadata()
      assert.equal(first.width, PRINTER_EXPORT_WIDTH)
      assert.ok(first.height && first.height > PRINTER_EXPORT_WIDTH)
      const sample = await sharp(printer).extract({left:720, top:105, width:1,height:1}).raw().toBuffer()
      assert.ok(sample[0] < 235 && sample[1] < 235, '机顶区域有实色呈现')
      if (out) {
        await writeFile(join(out, `original-classic-${width}.png`), classic)
        await writeFile(join(out, `original-printer-${width}.png`), printer)
      }
      await dialog.getByRole('button', { name:'复古打印机' }).click()
      await dialog.getByRole('button', { name:'保存图片' }).click()
      await page.getByRole('dialog', { name:'处方图片已生成' }).waitFor()
      await page.getByRole('button', { name:'关闭处方图片预览' }).click()
      await page.getByRole('region', { name:'历史' }).getByRole('button', { name:'保存处方' }).click()
      await dialog.locator('img').nth(1).waitFor()
      assert.equal(await dialog.getByRole('button', { name:'复古打印机' }).getAttribute('aria-pressed'), 'true')
      const history = await read('复古打印机')
      const last = await sharp(history).metadata()
      assert.ok(last.height && last.height > first.height! + 600, '历史长歌词使用更高的原图')
      if (out) await writeFile(join(out, `original-printer-history-${width}.png`), history)
      assert.equal(requests, 0)
      await context.close()
    } finally {
      await browser.close()
    }
  }
})
