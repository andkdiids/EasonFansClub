import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { chromium } from 'playwright'
import { PrismaClient } from '@prisma/client'
import { getBeijingDateKey, shiftBeijingDateKey } from '../lib/beijing-time'

const url = process.env.SPECIAL_PRESCRIPTION_TEST_DATABASE_URL
const origin = process.env.SPECIAL_PRESCRIPTION_TEST_HTTPS_ORIGIN
const isolated = Boolean(url && new URL(url).hostname === '127.0.0.1' && new URL(url).pathname === '/ecfc_special_prescription_qa'
  && origin && /^https:\/\/127\.0\.0\.1:\d+$/.test(origin))

test('real HTTPS: administrator schedule, ordinary denial, and exact paid ledger after the first user claim', { skip: !isolated, timeout: 240_000 }, async () => {
  process.env.DATABASE_URL = url!
  assert.ok(process.env.JWT_SECRET?.startsWith('rx-browser-local-only-'))
  const db = new PrismaClient({ datasources: { db: { url } } })
  const { authCookieName, createSessionToken } = await import('../lib/auth')
  const { prisma } = await import('../lib/prisma')
  const label = 'rx-browser-' + randomUUID().slice(0, 8)
  const today = getBeijingDateKey()
  const tomorrow = shiftBeijingDateKey(today, 1)
  const copyDate = shiftBeijingDateKey(today, 2)
  const dates = [today, tomorrow, copyDate]
  const albumId = label + '-album'
  const users = [label + '-admin', label + '-user']
  const browser = await chromium.launch({ channel: process.env.SPECIAL_PRESCRIPTION_TEST_BROWSER_CHANNEL || 'msedge' })
  try {
    const [admin, ordinary] = await Promise.all(users.map((id, i) => db.user.create({
      data: { id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'synthetic-fixture-only',
        role: i ? 'USER' : 'SUPER_ADMIN', Profile: { create: { displayName: id } } },
    })))
    await db.musicAlbum.create({ data: { id: albumId, name: label, artist: 'Synthetic', releaseYear: 2026, status: 'PUBLISHED' } })
    const possible = ['Browser prescription choice A', 'Browser prescription choice B']
    await db.lyricPrescription.createMany({ data: possible.map((text) => ({ text, songTitle: label + ' song', albumTitle: label })) })
    await db.musicSong.create({ data: { id: label + '-song', title: label + ' song', albumId, trackNumber: 1, releaseYear: 2026, lyrics: 'Loopback-only synthetic lyric' } })
    const context = async (user: typeof admin) => {
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' })
      await ctx.route('**/*', (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
      await ctx.addCookies([{ name: authCookieName, value: await createSessionToken(user), url: origin!, secure: true, httpOnly: true }])
      return ctx
    }
    const [adminContext, userContext] = await Promise.all([context(admin), context(ordinary)])
    const api = origin + '/api/admin/entertainment/special-prescriptions'
    assert.equal((await userContext.request.get(api)).status(), 403)
    assert.equal((await userContext.request.put(api, { data: {} })).status(), 403)
    assert.equal((await userContext.request.get(api + '?view=song-preview&songId=' + label + '-song')).status(), 403)

    const page = await adminContext.newPage()
    const response = await page.goto(origin + '/admin/entertainment/lyrics', { waitUntil: 'domcontentloaded', timeout: 120_000 })
    assert.equal(response?.status(), 200)
    const panel = page.locator('#special-prescriptions')
    await panel.getByRole('heading', { name: '特别处方', exact: true }).waitFor()
    const field = panel.getByLabel('生效日期（北京时间）', { exact: true })
    const form = panel.locator('fieldset')
    assert.equal(await panel.locator('input[type=date]:visible').count(), 1)
    const save = async (status = 200) => {
      const result = page.waitForResponse((res) => res.url() === api && res.request().method() === 'PUT' && res.status() === status)
      await form.getByRole('button', { name: '保存特别处方' }).click()
      return await result
    }
    const chooseSong = async () => {
      await form.getByLabel('歌曲分配', { exact: true }).selectOption('SINGLE')
      await form.getByLabel('搜索歌曲或专辑').fill(label)
      await form.getByRole('listitem').filter({ hasText: label + ' song' }).getByRole('button', { name: '添加', exact: true }).click()
      const preview = form.getByRole('complementary', { name: '发放歌词预览' })
      await preview.getByText('可能随机发放以下任一句').waitFor()
      for (const line of possible) await preview.getByText(line, { exact: true }).waitFor()
      await preview.getByRole('button', { name: '关闭预览' }).click()
    }

    await field.fill(tomorrow)
    await form.getByLabel('名称', { exact: true }).fill(label)
    await chooseSong()
    await form.getByLabel('挂号费奖励', { exact: true }).selectOption('FIXED')
    await form.getByLabel('固定挂号费', { exact: true }).fill('74')
    await form.getByLabel('启用', { exact: true }).check()
    await save()
    await panel.getByText('已保存。', { exact: true }).waitFor()
    assert.equal((await db.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey: tomorrow } })).minimum, 74)

    await field.fill(copyDate)
    await form.getByLabel('名称', { exact: true }).waitFor()
    assert.equal(await form.getByLabel('名称', { exact: true }).inputValue(), '')
    await field.fill(tomorrow)
    await form.getByLabel('固定挂号费', { exact: true }).fill('75')
    await save()
    await panel.getByText('已保存。', { exact: true }).waitFor()
    const latestFuture = await db.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey: tomorrow } })
    assert.deepEqual([latestFuture.revision, latestFuture.minimum], [2, 75])

    const copyFromOriginal = () => panel.getByRole('listitem').filter({ hasText: tomorrow + ' · ' + label })
      .getByRole('button', { name: '复制到其他日期', exact: true }).click()
    await copyFromOriginal()
    await panel.getByText(/作为复制来源/).waitFor()
    assert.equal(await field.inputValue(), '')
    assert.equal(await panel.locator('input[type=date]:visible').count(), 1)
    await field.fill(copyDate)
    await form.getByLabel('固定挂号费', { exact: true }).waitFor()
    assert.equal(await form.getByLabel('固定挂号费', { exact: true }).inputValue(), '75')
    assert.equal(await form.getByLabel('启用', { exact: true }).isChecked(), false)
    assert.equal(await db.specialPrescriptionDay.findUnique({ where: { dateKey: copyDate } }), null)
    await form.getByLabel('名称', { exact: true }).fill(label + '-copy')
    await form.getByLabel('固定挂号费', { exact: true }).fill('77')
    await save()
    await panel.getByText('已保存。', { exact: true }).waitFor()
    const savedCopy = await db.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey: copyDate } })
    assert.deepEqual([savedCopy.revision, savedCopy.enabled, savedCopy.minimum], [1, false, 77])
    await copyFromOriginal()
    await panel.getByText(/作为复制来源/).waitFor()
    await field.fill(copyDate)
    await panel.getByText('这天已有排期，已载入原设置，未复制或覆盖。', { exact: true }).waitFor()
    assert.equal(await form.getByLabel('固定挂号费', { exact: true }).inputValue(), '77')
    assert.equal((await db.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey: copyDate } })).revision, 1)
    assert.equal((await db.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey: tomorrow } })).revision, 2)

    await field.fill(today)
    await form.getByLabel('名称', { exact: true }).fill(label + '-today')
    await chooseSong()
    await form.getByLabel('挂号费奖励', { exact: true }).selectOption('FIXED')
    await form.getByLabel('固定挂号费', { exact: true }).fill('89')
    await form.getByLabel('启用', { exact: true }).check()
    for (const [width, mode] of [[320, 'dark'], [360, 'light'], [390, 'dark'], [430, 'light'], [1280, 'light']] as const) {
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ colorScheme: mode })
      await page.evaluate((current) => { document.documentElement.dataset.theme = current === 'dark' ? 'midnight' : 'light' }, mode)
      const button = form.getByRole('button', { name: '保存特别处方' })
      await button.scrollIntoViewIfNeeded()
      assert.equal(await button.evaluate((node) => {
        const b = node.getBoundingClientRect()
        const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)
        return Boolean(hit && node.contains(hit))
      }), true, 'save button should be clickable at width ' + width + ' and theme ' + mode)
      assert.equal(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth), true)
    }
    await form.getByRole('button', { name: '保存特别处方' }).focus()
    const savedByKeyboard = page.waitForResponse((res) => res.url() === api && res.request().method() === 'PUT' && res.status() === 200)
    await page.keyboard.press('Enter')
    await savedByKeyboard
    await panel.getByText('已保存。', { exact: true }).waitFor()

    const active = await db.specialPrescriptionDay.findUniqueOrThrow({ where: { dateKey: today } })
    assert.deepEqual([active.enabled, active.minimum, active.songIds], [true, 89, [label + '-song']])
    const claim = origin + '/api/entertainment/daily-draw'
    const first = await userContext.request.post(claim, { headers: { Origin: origin! }, data: {} })
    assert.equal(first.status(), 200)
    const data = (await first.json()).data
    assert.equal(data.draw.lyric.songId, label + '-song')
    assert.equal(data.draw.points, 89)
    assert.ok(possible.includes(data.draw.lyric.text))
    const repeat = (await (await userContext.request.post(claim, { headers: { Origin: origin! }, data: {} })).json()).data
    assert.equal(repeat.draw.id, data.draw.id)
    assert.equal(repeat.created, false)
    assert.equal(await db.pointLog.count({ where: { userId: ordinary.id, action: 'ENTERTAINMENT_DAILY_DRAW', points: 89 } }), 1)

    await form.getByLabel('固定挂号费', { exact: true }).fill('90')
    await save(409)
    await panel.getByText('当天已有领取记录，核心配置已锁定。').waitFor()
    await panel.getByText('领取统计与明细', { exact: true }).click()
    await panel.getByRole('button', { name: '查看领取统计与明细' }).click()
    await panel.getByText(/到账 1 人 · 总额 89/).waitFor()
    assert.equal(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth), true)
    if (process.env.SPECIAL_PRESCRIPTION_TEST_SCREENSHOT) await page.screenshot({ path: process.env.SPECIAL_PRESCRIPTION_TEST_SCREENSHOT, fullPage: true })
  } finally {
    await browser.close()
    await db.pointLog.deleteMany({ where: { userId: { in: users } } })
    await db.user.deleteMany({ where: { id: { in: users } } })
    await db.specialPrescriptionDay.deleteMany({ where: { dateKey: { in: dates } } })
    await db.lyricPrescription.deleteMany({ where: { albumTitle: label } })
    await db.musicAlbum.deleteMany({ where: { id: albumId } })
    await Promise.all([db.$disconnect(), prisma.$disconnect()])
  }
})
