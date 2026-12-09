import assert from 'node:assert/strict'
import test from 'node:test'
import { join, resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import { chromium, webkit } from 'playwright'
import { buildFixtureBundle, productionCss, serveShell } from './fixtures/post-detail-harness'

const id = 'shunletterqa001'
const message = Array.from({ length: 28 }, () => '♪').join('\n')
const serverNow = '2026-12-09T05:00:00Z'
const goldenUntil = '2026-12-09T05:10:00Z'
const round = { id, amount: 4, recovered: 0, result: null, createdAt: serverNow, goldenUntil,
  person: null, canCapture: true, hasLetter: true, bonusAwarded: 0, hasCaptureLetter: false,
  itemOutcomes: [], usedItems: [] }

test('reading a mystery letter can prepare capture once, directly from its bottom action', {
  skip: process.env.PROFILE_QA !== '1', timeout: 120_000,
}, async () => {
  const bundle = await buildFixtureBundle(
    "import { createRoot } from 'react-dom/client';"
    + "import { ShunMasterClient } from './app/shun-master/ShunMasterClient';"
    + "createRoot(document.getElementById('root')).render(<ShunMasterClient focusedRecord='" + id
    + "' initialSide='in' initialGuest={false} sessionUserId='fixture-victim' />)",
    // The fixture helper maps CSS Module names 1:1, so omit two unmounted
    // sibling overlays with their own .paper/.scrim styles. The letter under
    // test, its caller, and the candidate picker are all the actual components.
    new Map([
      [resolve("components/shun-master/CaptureLetter.tsx"), "export function CaptureLetter(){return null}"],
      [resolve("components/shun-master/SendAnonymousLetter.tsx"), "export function SendAnonymousLetter(){return null}"],
    ]),
  )
  const css = await productionCss()
  const evidence = process.env.ECFC_QA_EVIDENCE
  if (evidence) await mkdir(evidence, { recursive: true })

  for (const [engine, width, height, theme] of [[chromium, 1280, 900, 'light'], [webkit, 360, 500, 'midnight']] as const) {
    const browser = await engine.launch()
    try {
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: width < 500, reducedMotion:'reduce' })
      await context.addInitScript(seed => {
        document.addEventListener('DOMContentLoaded', () => { document.documentElement.dataset.theme = seed })
      }, theme)
      await serveShell(context, css + '\n' + bundle.css)
      let starts = 0
      let guesses = 0
      let fail = true
      let capturable = true
      const delay: { request?: Promise<void> } = {}
      await context.route('**/api/shun-master/**', async route => {
        const path = new URL(route.request().url()).pathname.replace('/api/shun-master/', '')
        if (path === 'status') return route.fulfill({ json:{ enabled:true, optedOut:false, balance:40,
          remaining:3, received:0, attempts:7, victimCap:4, goldenMinutes:10, serverNow,
          openHours:{ openHoursEnabled:false, open:true } } })
        if (path === 'items') return route.fulfill({ json:{ enabled:false, items:[], history:[] } })
        if (path === 'record-pages') return route.fulfill({ json:{ records:[round], focused:round, page:1, maxPage:1,
          counts:{ uninvestigated:1, investigated:0 } } })
        if (path === 'letter/' + id) return route.fulfill({ json:{ id, roundId:id, content:message, createdAt:serverNow,
          captured:false, capturable, goldenUntil, amount:4 } })
        if (path === 'capture/' + id + '/start') {
          assert.equal(route.request().method(), 'POST')
          assert.deepEqual(route.request().postDataJSON(), {})
          starts++
          if (fail) return route.fulfill({ status:503, json:{ message:'隔离测试：准备失败，请重试' } })
          if (delay.request) await delay.request
          return route.fulfill({ json:{ mode:2, golden:true, serverNow, goldenUntil,
            candidates:[{ uid:201, nickname:'候选甲', avatarUrl:null }, { uid:202, nickname:'候选乙', avatarUrl:null }] } })
        }
        if (path.endsWith('/guess')) guesses++
        return route.fulfill({ status:404, json:{ message:'fixture unexpected' } })
      })
      const page = await context.newPage()
      page.setDefaultTimeout(8000)
      await page.goto('http://post-qa.test/')
      await page.addScriptTag({ content: bundle.js })
      const row = page.locator('#shun-record-' + id)
      const opener = row.getByRole('button', { name:'查看神秘来信' })
      const dialog = page.getByRole('dialog', { name:'一封来自神秘 EF 的信' })
      const cta = dialog.getByRole('button', { name:'抓捕', exact:true })
      const picker = page.getByRole('region', { name:'抓捕追回' })
      await opener.click()
      await dialog.waitFor()
      await cta.waitFor({ timeout:5000 })
      const box = await cta.boundingBox()
      assert.ok(box && box.y + box.height <= height && box.y >= 0)
      const readArea = dialog.locator('[data-letter-scroll]')
      if (width < 500) {
        assert.ok(await readArea.evaluate(node => node.scrollHeight > node.clientHeight))
        await readArea.evaluate(node => { node.scrollTop = node.scrollHeight })
        const afterScroll = await cta.boundingBox()
        assert.equal(afterScroll?.y, box.y, 'long paper scroll does not move the capture button')
      }
      if (evidence) await page.screenshot({ path:join(evidence, 'shun-letter-open-' + width + '-' + theme + '.png') })
      await page.mouse.click(3, 3)
      await dialog.waitFor({state:'hidden'})
      assert.equal(starts, 0, 'clicking outside does not prepare capture')
      assert.ok(await opener.evaluate(node => document.activeElement === node), 'dismiss restores opener focus')
      await opener.click()
      await dialog.waitFor()
      await page.waitForFunction(() => document.activeElement?.textContent?.trim() === '收下这封信')
      await page.keyboard.press('Escape')
      await dialog.waitFor({state:'hidden'})
      assert.equal(starts, 0)
      capturable = false
      await opener.click()
      await dialog.getByText(/本次记录已不可抓捕/).waitFor()
      assert.equal(await cta.count(), 0)
      await dialog.getByRole('button', { name:'收下这封信' }).click()
      await dialog.waitFor({state:'hidden'})
      assert.equal(starts, 0)
      capturable = true
      await opener.click()
      await cta.click()
      await dialog.getByText(/隔离测试：准备失败/).waitFor()
      assert.equal(starts, 1)
      assert.equal(await picker.count(), 0)
      fail = false
      let release!: () => void
      delay.request = new Promise<void>(resolve => { release = resolve })
      // Two events in the same task model an unusually fast double activation
      // before React commits a disabled state; only one request may run.
      await cta.evaluate(node => { (node as HTMLButtonElement).click(); (node as HTMLButtonElement).click() })
      await dialog.getByRole('button', { name:'正在进入抓捕…' }).waitFor()
      assert.equal(await picker.count(), 0)
      release()
      await dialog.waitFor({state:'hidden'})
      await picker.waitFor()
      await page.waitForFunction(() => document.activeElement?.id === 'shun-capture')
      assert.equal(await picker.getByRole('radio').count(), 2)
      assert.equal(starts, 2, 'one start for the failure and one for the accepted activation')
      assert.equal(guesses, 0, 'starting the picker must not submit a choice')
      if (evidence) await page.screenshot({ path:join(evidence, 'shun-capture-picker-' + width + '-' + theme + '.png') })
      await row.getByRole('button', { name:'收起调查' }).click()
      await picker.waitFor({state:'hidden'})
      await row.getByRole('button', { name:'立即调查' }).click()
      await picker.waitFor()
      assert.equal(starts, 3, 'the original closed-letter record entry still works')
      assert.equal(guesses, 0)
      await context.close()
    } finally { await browser.close() }
  }
})
