import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { chromium, type Browser, type Page } from 'playwright'
import { DAILY_MOODS } from '@/lib/daily'
import { countRegistrationMonth, registrationDateLabel, registrationPrescriptionStatus } from '@/lib/registration-journal'

const initialDay = '2026-12-04'
const testNow = new Date('2026-12-04T10:00:00Z')
const stamp = testNow.toISOString()
const cssPath = process.env.REGISTRATION_BROWSER_CSS
const evidence = process.env.REGISTRATION_EVIDENCE || join(tmpdir(), 'ecfc-reg-v2')
const initialStats = { level: 9, points: 727, exp: 220, consecutiveDays: 5 }
const noteText = '今天想念一首歌。\nWriting a little memory. ' + 'LongWord'.repeat(28)
const initialEntry = {
  checkDate: stamp, createdAt: stamp, points: 14, exp: 7, mood: 'happy', moodType: 'PRESET',
  message: noteText as string | null, dailyMessageId: 'message-test' as string | null, type: 'NORMAL', isMakeUp: false, streakDay: 6,
  dailyMessageCreatedAt: stamp, dailyMessageEditedAt: null as string | null,
}

test('挂号手账按真实北京时间展示星期、本月天数和处方状态', () => {
  assert.deepEqual(registrationDateLabel(initialDay), { label: '2026年12月4日', weekday: '星期五' })
  assert.equal(countRegistrationMonth(['2026-11-30', '2026-12-01', initialDay, initialDay, '2026-12-05', '2026-12-99'], initialDay), 2)
  assert.equal(countRegistrationMonth([], 'oops'), null)
  assert.equal(registrationPrescriptionStatus(null), 'unknown')
  assert.equal(registrationPrescriptionStatus({ hasDrawn: false, remainingCount: 1 }), 'available')
  assert.equal(registrationPrescriptionStatus({ hasDrawn: true, remainingCount: 0 }), 'claimed')
  assert.equal(registrationPrescriptionStatus({ hasDrawn: false, remainingCount: 0 }), 'unavailable')
})

async function mount(browser: Browser, source: string, css: string, options: { width: number; height: number; dark?: boolean; touch?: boolean; issued?: boolean; failFirst?: boolean; reduced?: boolean; locked?: boolean; claimed?: boolean; unavailable?: boolean; editedElsewhere?: boolean; longTerm?: boolean; noNote?: boolean }) {
  const context = await browser.newContext({
    viewport: { width: options.width, height: options.height },
    hasTouch: options.touch,
    colorScheme: options.dark ? 'dark' : 'light',
    reducedMotion: options.reduced ? 'reduce' : 'no-preference',
  })
  const page = await context.newPage()
  await page.clock.setFixedTime(testNow)
  let today = initialDay
  const baseEntry = options.longTerm ? { ...initialEntry, streakDay: 8 } : initialEntry
  let checkin = options.issued ? { ...baseEntry, ...(options.noNote ? { message: null, dailyMessageId: null } : {}), dailyMessageEditedAt: options.locked ? stamp : null } : null
  const calls = { posts: 0, edits: 0, supplements: 0, rxWrites: 0, calendarReads: 0, lastMood: '', lastMessage: '' }
  await context.route('https://fixture.ecfc.test/**', async (route) => {
    const url = new URL(route.request().url())
    const method = route.request().method()
    const json = (value: unknown, status = 200) => route.fulfill({ json: value, status })
    if (url.pathname === '/checkin') return route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="zh-CN" data-theme="' + (options.dark ? 'midnight' : 'light') + '"><meta name="viewport" content="width=device-width,initial-scale=1"><main class="checkin-mobile-viewport-lock site-page-main flat-page mx-auto max-w-[1500px] px-4 py-6 sm:px-5" id="root"></main></html>',
    })
    if (url.pathname === '/api/checkin' && method === 'POST') {
      calls.posts++
      const payload = route.request().postDataJSON()
      calls.lastMood = payload.mood
      calls.lastMessage = payload.message
      await new Promise((resolve) => setTimeout(resolve, 160))
      if (options.failFirst && calls.posts === 1) return json({ message: '模拟网络故障，请重试' }, 503)
      checkin = { ...baseEntry, mood: payload.mood, message: payload.message }
      return json({ checkedToday: true, checkDate: today, todayCheckIn: checkin, ...initialStats, points: 741, exp: 227, consecutiveDays: baseEntry.streakDay, todayCount: 722, totalCheckIns: 114, streakBonusRegistrationFee: options.longTerm ? 7 : 0, weeklyMilestoneRewards: [{ reward: 50 }] })
    }
    if (url.pathname === '/api/checkin') return json({ checkedToday: !!checkin, todayCheckIn: checkin, todayValue: today, ...initialStats })
    if (url.pathname === '/api/checkin/message' && method === 'POST') {
      calls.supplements++
      if (!checkin || checkin.dailyMessageId) return json({ message: '不能重复补写' }, 409)
      const content = route.request().postDataJSON().message
      checkin = { ...checkin, message: content, dailyMessageId: 'message-test' }
      return json({ ok: true, code: 'MESSAGE_SUPPLEMENTED', checkDate: today, todayCheckIn: checkin, dailyMessageId: 'message-test', dailyMessage: null })
    }
    if (url.pathname === '/api/entertainment/daily-draw') {
      if (method === 'POST') calls.rxWrites++
      return json({ ok: true, data: { todayDateKey: today, hasDrawn: !!options.claimed, remainingCount: options.unavailable || options.claimed ? 0 : 1 } })
    }
    if (url.pathname === '/api/daily-messages/message-test' && method === 'PATCH') {
      calls.edits++
      if (options.editedElsewhere || checkin?.dailyMessageEditedAt) return json({ code: 'EDIT_ALREADY_USED', message: '该挂号留言的编辑机会已使用' }, 409)
      const content = route.request().postDataJSON().message
      if (checkin) checkin = { ...checkin, message: content, dailyMessageEditedAt: stamp }
      return json({ ok: true, dailyMessage: { content, editedAt: stamp } })
    }
    if (url.pathname === '/api/checkin/history') {
      calls.calendarReads++
      const month = Number(url.searchParams.get('month')) || 12, year = Number(url.searchParams.get('year')) || 2026
      const monthKey = year + '-' + String(month).padStart(2, '0')
      const records = [{ id: 'record-old', dateKey: monthKey + '-02', mood: 'calm', hasMessage: true }]
      if (today.startsWith(monthKey) && checkin) records.push({ id: 'record-current', dateKey: today, mood: checkin.mood, hasMessage: true })
      return json({ month, year, monthKey, todayKey: today, currentYear: 2026, currentMonth: 12, earliestYear: 2025, records,
        isFutureMonth: false, makeup: { availableDates: [], eligibleDateKeys: [], weeklyAvailable: true, monthlyChallengeAvailable: true } })
    }
    if (url.pathname.startsWith('/api/checkin/history/')) return json({ record: {
      ...initialEntry, id: 'record-old', dateKey: url.pathname.split('/').at(-1), mood: 'calm', message: '只有本人可见的测试记录。',
    } })
    if (url.pathname === '/api/points/today') return json({ ok: true, data: {
      currentBalance: checkin ? 741 : 727, todayEarned: checkin ? 14 : 0, dateKey: today, records: [],
    } })
    if (url.pathname === '/api/checkin/messages') return json({ messages: [], pagination: { page: 1, total: 0, totalPages: 1, hasMore: false } })
    return json({})
  })
  await page.goto('https://fixture.ecfc.test/checkin')
  await page.addStyleTag({ content: css })
  await page.evaluate(({ compiled, base, issued }) => {
    const bundle = { exports: {} }
    Object.assign(globalThis, { process: { env: { NODE_ENV: 'production' } } })
    new Function('module', 'exports', compiled)(bundle, bundle.exports)
    ;(bundle.exports as { mount(target: HTMLElement, props: unknown): void }).mount(document.getElementById('root')!, { ...base, todayCheckIn: issued })
  }, { compiled: source, issued: checkin, base: {
    activeUsers: 17043, todayCount: 721, consecutiveDays: 5, totalCheckIns: 113, dailyQuote: '给今天留下一首歌。',
    moodIndex: 72, selectedMessages: [], friendMessages: [], selectedDateValue: initialDay, todayValue: initialDay,
    sort: 'latest', sessionUserId: 'fixture-user', sessionUserRole: 'USER', stats: initialStats, checkinHistoryKeys: ['2026-11-26', '2026-12-02', '2026-12-03'],
  } })
  await page.getByRole('heading', { name: '每日挂号', exact: true }).waitFor()
  await page.getByText('今日共获取', { exact: true }).waitFor()
  const calendarToggle = page.getByRole('button', { name: /挂号日历/ })
  assert.equal(await calendarToggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('.registration-history-inline').count(), 0)
  assert.equal(calls.calendarReads, 0)
  return { context, page, calls, advance: async () => {
    today = '2026-12-05'
    checkin = null
    await page.clock.setFixedTime(new Date('2026-12-04T16:01:00Z'))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  } }
}

async function assertViewport(page: Page, desktop: boolean) {
  const box = await page.locator('.registration-layout').evaluate((root) => {
    const main = root.querySelector('.registration-sheet')!.getBoundingClientRect()
    const side = root.querySelector('.registration-sidebar')!.getBoundingClientRect()
    const cta = root.querySelector('[data-registration-submit]')?.getBoundingClientRect()
    return { mainRight: main.right, mainBottom: main.bottom, mainTop: main.top, mainWidth: main.width, sideLeft: side.left, sideTop: side.top, sideWidth: side.width, sideBottom: side.bottom, ctaBottom: cta?.bottom, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth }
  })
  assert.equal(box.overflow, false)
  if (desktop) {
    assert.ok(box.mainRight <= box.sideLeft)
    assert.ok(Math.abs(box.mainWidth - box.sideWidth) < 2, '两栏等宽')
    assert.ok(Math.abs(box.mainTop - box.sideTop) < 2, '两栏同起点')
    assert.ok(Math.abs(box.mainBottom - box.sideBottom) < 135, '默认不留过长的空白列')
    assert.ok(box.ctaBottom && box.ctaBottom <= box.height, '桌面首屏可见主操作')
  } else assert.ok(box.mainBottom <= box.sideTop)
}

test('真实 Chromium：每日挂号手账、跨日、一次编辑、日历和七种尺寸', { skip: !cssPath }, async () => {
  const esbuild = createRequire(require.resolve('tsx/package.json'))('esbuild') as { build(options: Record<string, unknown>): Promise<{ outputFiles: { text: string }[] }> }
  const bundle = await esbuild.build({
    entryPoints: ['tests/fixtures/registration-journal-entry.tsx'], platform: 'browser', bundle: true, write: false,
    format: 'cjs', jsx: 'automatic', alias: { '@': process.cwd() }, define: { 'process.env.NODE_ENV': '"production"' },
  })
  const source = bundle.outputFiles[0].text
  const css = (await readFile(cssPath!, 'utf8')) + '\n' + (await readFile('app/checkin/journal.css', 'utf8'))
  await mkdir(evidence, { recursive: true })
  const browser = await chromium.launch({ channel: 'chrome' }).catch(() => chromium.launch())
  try {
    for (const width of [360, 390, 768, 1024, 1280, 1440, 1920]) {
      for (const dark of [false, true]) {
        const { context, page } = await mount(browser, source, css, { width, height: width < 800 ? 760 : 800, dark, touch: width < 500 })
        try {
          await assertViewport(page, width >= 1024)
          const mast = page.locator('.registration-mast')
          assert.doesNotMatch((await mast.textContent()) || '', /DAILY JOURNAL|记录此刻的心情|今日已挂号/)
          await mast.getByText('今天，也来E院坐坐。', { exact: true }).waitFor()
          const prescriptionEntry = mast.getByRole('link')
          assert.equal(await prescriptionEntry.getAttribute('href'), '/games/daily-prescription')
          assert.equal(await page.locator('.registration-sidebar a[href="/games/daily-prescription"]').count(), 0)
          const headerBox = await mast.boundingBox()
          const linkBox = await prescriptionEntry.boundingBox()
          assert.ok(headerBox && linkBox && Math.abs(headerBox.x + headerBox.width - (linkBox.x + linkBox.width)) < 22, '处方入口贴近挂号横幅右侧')
          assert.ok(headerBox && linkBox && Math.abs(headerBox.y + headerBox.height - (linkBox.y + linkBox.height)) < 22, '处方入口贴近挂号横幅底部')
          if (!dark) {
            for (const selector of ['body', '.registration-mast', '.registration-sheet', '.registration-note', '.registration-side-card']) {
              assert.equal(await page.locator(selector).first().evaluate(element => getComputedStyle(element).backgroundColor), 'rgb(255, 255, 255)', selector + ' 使用白底')
            }
          }
          await page.getByText('星期五', { exact: true }).waitFor()
          assert.equal(await page.getByRole('group', { name: '今天的心情' }).getByRole('button').count(), DAILY_MOODS.length + 1)
          if (width === 1440 && !dark) await page.screenshot({ path: join(evidence, '02-after-desktop.png') })
          if (width === 390) await page.screenshot({ path: join(evidence, dark ? '07-mobile-dark.png' : '06-mobile-light.png'), fullPage: true })
        } finally { await context.close() }
      }
    }
    for (const width of [360, 390, 768, 1280, 1440, 1920]) for (const dark of [false, true]) {
      const { context, page } = await mount(browser, source, css, { width, height: 860, dark, issued: true, claimed: true, longTerm: true })
      try {
        const body = page.locator('.registration-journal')
        await body.getByRole('heading', { name: '今日心情', exact: true }).waitFor()
        const summary = await body.innerText()
        assert.doesNotMatch(summary, /DAILY JOURNAL|记录此刻的心情|今日已挂号|今天留的话|长期患者奖励已生效/)
        assert.equal((summary.match(/今日挂号成功/g) || []).length, 1)
        assert.equal((summary.match(/长期患者奖励/g) || []).length, 1)
        assert.match((await body.locator('.registration-reward').textContent()) || '', /\+14 挂号费、\+7 经验.*长期患者奖励 \+7 挂号费/)
        await body.getByText(/挂号时间：/).waitFor()
        await body.getByRole('heading', { name: '我的挂号足迹' }).waitFor()
        await body.locator('[data-prescription-registration-status="claimed"]').waitFor()
        assert.equal(await body.locator('[data-registration-saved-message]').textContent(), noteText)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true)
      } finally { await context.close() }
    }
    {
      const { context, page, calls } = await mount(browser, source, css, { width: 390, height: 860, dark: true, touch: true, issued: true, noNote: true, longTerm: true })
      try {
        await page.getByText('今天没有填写留言。', { exact: true }).waitFor()
        await page.getByRole('button', { name: '补写留言', exact: true }).click()
        await page.getByLabel('补写今日留言').fill('补写同一天的独立测试留言。')
        await page.getByRole('button', { name: '保存留言', exact: true }).click()
        try {
          await page.locator('[data-registration-saved-message]').waitFor({ timeout: 5000 })
        } catch {
          assert.fail('补写请求数=' + calls.supplements + '，界面=' + await page.locator('body').innerText())
        }
        assert.equal(calls.supplements, 1)
        assert.equal(calls.posts, 0)
        assert.equal(await page.locator('[data-registration-saved-message]').textContent(), '补写同一天的独立测试留言。')
        await page.getByRole('button', { name: '编辑留言', exact: true }).waitFor()
        assert.equal((await page.locator('.registration-reward').all()).length, 1)
        assert.match((await page.locator('.registration-reward').textContent()) || '', /长期患者奖励 \+7 挂号费/)
      } finally { await context.close() }
    }
    {
      const { context, page, calls, advance } = await mount(browser, source, css, { width: 1440, height: 900, failFirst: true, longTerm: true })
      try {
        const group = page.getByRole('group', { name: '今天的心情' })
        for (const mood of DAILY_MOODS) {
          const option = group.getByRole('button', { name: mood.label, exact: true })
          await option.click()
          assert.equal(await option.getAttribute('aria-pressed'), 'true')
          await option.click()
          assert.equal(await option.getAttribute('aria-pressed'), 'false')
        }
        await group.getByRole('button', { name: '自定义' }).click()
        await page.getByText('Emoji 和心情文字都要填写').waitFor()
        await page.getByRole('button', { name: '取消', exact: true }).click()
        await group.getByRole('button', { name: '很幸福', exact: true }).click()
        await page.screenshot({ path: join(evidence, '03-mood-selected.png') })
        const note = page.locator('#registration-note')
        await note.fill(noteText)
        assert.equal(await note.inputValue(), noteText)
        assert.ok(await note.evaluate((area: HTMLTextAreaElement) => area.scrollWidth <= area.clientWidth + 1))
        await page.screenshot({ path: join(evidence, '04-message-draft.png') })
        const submit = page.getByRole('button', { name: '完成今日挂号' })
        await submit.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); button.click() })
        await page.getByRole('alert').filter({ hasText: '模拟网络故障' }).waitFor()
        assert.equal(calls.posts, 1)
        assert.equal(await note.inputValue(), noteText)
        assert.equal(await group.getByRole('button', { name: '很幸福', exact: true }).getAttribute('aria-pressed'), 'true')
        await submit.click()
        await page.getByRole('status').filter({ hasText: '本周里程碑奖励 +50' }).waitFor()
        assert.equal(calls.posts, 2)
        assert.equal((await page.locator('.registration-reward').all()).length, 1)
        assert.equal(((await page.locator('.registration-entry').textContent()) || '').match(/长期患者奖励/g)?.length, 1)
        assert.equal(calls.lastMood, 'blessed')
        assert.equal(calls.lastMessage, noteText)
        assert.equal(await page.locator('[data-registration-saved-message]').textContent(), noteText)
        await page.locator('[data-prescription-registration-status="available"]').waitFor()
        assert.equal(calls.rxWrites, 0)
        const captured = page.locator('.registration-mast time')
        assert.equal(await captured.getAttribute('datetime'), initialDay)
        await page.screenshot({ path: join(evidence, '05-registered-desktop.png') })
        await page.getByRole('button', { name: '编辑留言', exact: true }).click()
        await page.locator('#registration-edited-note').fill('编辑后仍可换行。\nDone.')
        await page.getByRole('button', { name: '提交修改' }).click()
        await page.getByRole('dialog', { name: '确认修改留言？' }).waitFor()
        assert.equal(calls.edits, 0)
        await page.getByRole('button', { name: '继续编辑' }).click()
        await page.getByRole('button', { name: '提交修改' }).click()
        await page.getByRole('button', { name: '确认修改', exact: true }).click()
        await page.getByText('已使用本日编辑机会').waitFor()
        assert.equal(await page.locator('[data-registration-saved-message]').textContent(), '编辑后仍可换行。\nDone.')
        assert.equal(calls.edits, 1)
        assert.equal(await page.getByRole('button', { name: '编辑留言', exact: true }).count(), 0)
        const toggle = page.getByRole('button', { name: /挂号日历/ })
        assert.equal(calls.calendarReads, 0)
        await toggle.click()
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
        await page.getByRole('button', { name: /2026-12-02，平静/ }).waitFor()
        assert.equal(calls.calendarReads, 1)
        await page.screenshot({ path: join(evidence, '09-calendar-expanded.png') })
        await toggle.click()
        assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
        assert.equal(await page.locator('.registration-history-inline').count(), 0)
        await toggle.click()
        await page.getByRole('button', { name: /2026-12-02，平静/ }).waitFor()
        assert.equal(calls.calendarReads, 1, '重新展开直接使用已读取日历')
        await page.getByRole('button', { name: '上一个月' }).click()
        await page.getByRole('button', { name: /2026-11-02，平静/ }).click()
        await page.getByText('只有本人可见的测试记录。').waitFor()
        await page.getByRole('button', { name: '关闭当天详情' }).click()
        await page.getByRole('button', { name: '下一个月' }).click()
        await page.getByRole('button', { name: /2026-12-02，平静/ }).waitFor()
        await page.getByRole('button', { name: '上一个月' }).click()
        await page.getByRole('button', { name: '回到本月' }).click()
        await page.getByRole('button', { name: /2026-12-02，平静/ }).waitFor()
        await advance()
        await page.getByText('星期六', { exact: true }).waitFor()
        await page.getByRole('button', { name: '完成今日挂号' }).waitFor()
        assert.equal(calls.posts, 2)
      } finally { await context.close() }
    }
    {
      const { context, page } = await mount(browser, source, css, { width: 390, height: 844, dark: true, touch: true, issued: true, locked: true, reduced: true, claimed: true })
      try {
        await page.getByText('已使用本日编辑机会').waitFor()
        await page.locator('[data-prescription-registration-status="claimed"]').waitFor()
        assert.equal(await page.getByRole('button', { name: '编辑留言', exact: true }).count(), 0)
        assert.equal(await page.locator('.registration-stamp').evaluate((element) => getComputedStyle(element).animationName), 'none')
        await page.screenshot({ path: join(evidence, '08-registered-mobile-dark.png'), fullPage: true })
      } finally { await context.close() }
    }
    {
      const { context, page, calls } = await mount(browser, source, css, { width: 390, height: 844, touch: true, issued: true, editedElsewhere: true })
      try {
        await page.getByRole('button', { name: '编辑留言', exact: true }).tap()
        await page.locator('#registration-edited-note').fill('另一个标签页已用尽编辑机会')
        await page.getByRole('button', { name: '提交修改' }).tap()
        await page.getByRole('button', { name: '确认修改', exact: true }).tap()
        await page.getByText('该挂号留言的编辑机会已使用').waitFor()
        assert.equal(calls.edits, 1)
        assert.equal(await page.getByRole('button', { name: '编辑留言', exact: true }).count(), 0)
      } finally { await context.close() }
    }
    {
      const { context, page, calls } = await mount(browser, source, css, { width: 360, height: 800, touch: true, unavailable: true })
      try {
        await page.locator('[data-prescription-registration-status="unavailable"]').waitFor()
        const help = page.locator('.registration-mast').getByRole('button', { name: '了解经验值与挂号费' })
        await page.evaluate(() => {
          const state = document.body.dataset
          window.addEventListener('friend-dock:open', (event) => {
            state.registrationGuideDockAction = (event as CustomEvent<{ action: string }>).detail.action
          })
        })
        await help.focus()
        await help.press('Enter')
        const dialog = page.getByRole('dialog', { name: '了解经验值与挂号费' })
        await dialog.getByRole('heading', { name: '【如何获取挂号费】' }).waitFor()
        const box = await dialog.boundingBox()
        assert.ok(box && box.width <= 360 && box.x >= 0)
        await page.screenshot({ path: join(evidence, '10-growth-guide-mobile.png') })
        await page.keyboard.press('Escape')
        assert.equal(await dialog.count(), 0)
        assert.equal(await help.evaluate((node) => node === document.activeElement), true)
        await help.tap()
        await dialog.getByRole('button', { name: '打开活跃症' }).tap()
        assert.equal(await page.locator('body').getAttribute('data-registration-guide-dock-action'), 'open')
        await help.tap()
        await dialog.getByRole('button', { name: '前往今天只做一件事' }).tap()
        assert.equal(await page.locator('body').getAttribute('data-registration-guide-dock-action'), 'growth-today')
        assert.equal(await dialog.count(), 0)
        await page.getByRole('group', { name: '今天的心情' }).getByRole('button', { name: '平静', exact: true }).tap()
        assert.equal(await page.getByRole('button', { name: '平静', exact: true }).getAttribute('aria-pressed'), 'true')
        assert.equal(calls.posts, 0)
      } finally { await context.close() }
    }
  } finally { await browser.close() }
})
