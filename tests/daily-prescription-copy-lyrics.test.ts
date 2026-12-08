import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { chromium } from 'playwright'
import { buildFixtureBundle, productionCss } from './fixtures/post-detail-harness'

const lyrics = '路灯亮了，夜风轻。\n\n下一行仍保留！　💫\n'
test('copy control uses the claimed raw lyric and stays between style and save', () => {
  const page = readFileSync('components/games/DailyPrescriptionDetail.tsx', 'utf8')
  const position = ['<PrescriptionThemeSelector', '<CopyPrescriptionLyricsButton', '<SavePrescriptionButton'].map((key) => page.indexOf(key))
  assert.ok(position[0] >= 0 && position[0] < position[1] && position[1] < position[2])
  assert.match(page, /lyrics=\{status\.draw\.lyric\.text\}/)
  assert.doesNotMatch(readFileSync('components/games/CopyPrescriptionLyricsButton.tsx','utf8'), /fetch\(|request\(|songTitle|\.trim\(/)
})

test('actual clipboard preserves raw line breaks and shows accurate success or failure', {skip:process.env.RX_COPY_QA !== '1'}, async () => {
  const entry = `
    import { createRoot } from 'react-dom/client'
    import { CopyPrescriptionLyricsButton } from './components/games/CopyPrescriptionLyricsButton'
    createRoot(document.getElementById('root')).render(<header className="daily-prescription-page-header">
      <h2>今日处方</h2><div className="daily-prescription-actions">
        <button className="daily-prescription-action">款式</button>
        <CopyPrescriptionLyricsButton lyrics={${JSON.stringify(lyrics)}}/>
        <button className="prescription-save-button">保存处方</button>
        <button className="daily-prescription-action">查看历史处方</button>
      </div>
    </header>)
  `
  const [bundle, css] = await Promise.all([buildFixtureBundle(entry), productionCss()])
  const browser = await chromium.launch()
  try {
    for(const width of [1280, 390, 320]) {
      const context = await browser.newContext({ viewport:{width,height:730} })
      const oracle = 'http://localhost:57433'
      await context.grantPermissions(['clipboard-read','clipboard-write'], {origin:oracle})
      await context.route(oracle+'/', (route) => route.fulfill({contentType:'text/html',body:`<html><meta charset="utf-8"><style>${css}</style><div id="root"></div></html>`}))
      const page = await context.newPage()
      await page.goto(oracle+'/')
      await page.addScriptTag({content:bundle.js})
      const submitted: string[] = []
      await page.exposeFunction('recordClipboardFixture', (value: string) => { submitted.push(value) })
      await page.evaluate("(() => { const original = navigator.clipboard.writeText.bind(navigator.clipboard); Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: (value) => { void window.recordClipboardFixture(value); return original(value) } }) })()")
      await page.getByRole('button',{name:'复制歌词'}).click()
      await page.getByText('歌词已复制',{exact:true}).waitFor()
      assert.deepEqual(submitted, [lyrics], 'web clipboard receives the byte-exact original')
      // Windows converts LF to CRLF in the operating system clipboard.
      assert.equal((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), lyrics)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await page.evaluate("Object.defineProperty(navigator.clipboard, 'writeText', {value:() => Promise.reject(new DOMException('Denied','NotAllowedError')), configurable:true})")
      await page.getByRole('button',{name:'复制歌词'}).click()
      await page.getByText('复制失败，请重试',{exact:true}).waitFor()
      await context.close()
    }
  } finally { await browser.close() }
})
