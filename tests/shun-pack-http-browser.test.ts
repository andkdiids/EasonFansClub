import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { chromium, type Page } from 'playwright'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { authCookieName, createSessionToken } from '../lib/auth'
import { prisma } from '../lib/prisma'
import { defaultShunItemDefinitions, defaultShunItemRules } from '../lib/shun-item-config'
import { defaultShunConfig } from '../lib/shun-master-rules'
import { DEFAULT_SHUN_PACK } from '../lib/shun-pack-rules'

const enabled = process.env.SHUN_PACK_HTTP_BROWSER_QA === '1'
const origin = 'http://127.0.0.1:3126'
const endpoint = '/api/shun-master/item-pack'
const settingKey = 'shun-item-pack-v1'


async function assertPackCardRow(page: Page, expected: string) {
  const card = page.locator('[data-shun-pack-card]')
  const svg = card.locator(':scope > span > svg')
  const copy = card.locator(':scope > div')
  const cta = card.getByRole('button', { name: expected, exact: true })
  await cta.waitFor()
  const [icon, text, button, frame] = await Promise.all([
    svg.boundingBox(), copy.boundingBox(), cta.boundingBox(), card.boundingBox(),
  ])
  assert.ok(icon && text && button && frame)
  assert.ok(icon.x + icon.width <= text.x + 1 && text.x + text.width <= button.x + 1, 'left icon, centered names, right button')
  const centerY = (r: { y: number; height: number }) => r.y + r.height / 2
  assert.ok(Math.abs(centerY(icon) - centerY(button)) <= 2 && Math.abs(centerY(text) - centerY(button)) <= 2, 'one-row vertical alignment')
  assert.ok(frame.height <= 72, 'compact one-row card')
  assert.ok(await cta.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'complete button label fits')
}
test('isolated real Next/MySQL: confirmation, no-request closes, grouped 11, wallet and weekly cap', { skip: !enabled, timeout: 180_000 }, async () => {
  const database = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(database.protocol, 'mysql:')
  assert.equal(database.hostname, '127.0.0.1')
  assert.equal(database.port, '3306')
  assert.equal(database.pathname, '/ecfc_shun_pack_qa')
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.notEqual(process.env.NODE_ENV, 'production')
  const evidenceDir = process.env.SHUN_PACK_HTTP_EVIDENCE_DIR
  if (evidenceDir) await mkdir(evidenceDir, { recursive: true })
  async function capture(page: Page, name: string) {
    if (evidenceDir) await page.screenshot({ path: join(evidenceDir, name + '.png'), animations: 'disabled' })
  }
  const name = 'shun-pack-browser-' + randomUUID()
  const buyer = await prisma.user.create({ data: {
    username: name, usernameNormalized: name, nickname: name, passwordHash: 'synthetic', points: 450,
    Profile: { create: { displayName: name } },
  } })
  const token = await createSessionToken(buyer)
  const browser = await chromium.launch()
  try {
    await prisma.siteSetting.create({ data: { key: settingKey, group: 'shun', value: JSON.stringify({ ...DEFAULT_SHUN_PACK, enabled: true }) } })
    await prisma.shunMasterSettings.create({ data: { id: 1, config: { ...defaultShunConfig, enabled: true, openHoursEnabled: false } } })
    await prisma.shunItemConfigVersion.create({ data: {
      createdBy: buyer.id, enabled: true, rules: defaultShunItemRules, definitions: { create: defaultShunItemDefinitions },
    } })

    const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true })
    await context.addCookies([{ name: authCookieName, value: token, url: origin }])
    const page = await context.newPage()
    const posted: { requestKey: string; revision: string }[] = []
    page.on('request', req => {
      if (req.method() === 'POST' && req.url() === origin + endpoint) posted.push(req.postDataJSON())
    })
    await page.goto(origin + '/shun-master?items=1', { waitUntil: 'domcontentloaded' })
    const picker = page.getByRole('button', { name: '74挂号费', exact: true })
    await picker.waitFor({ timeout: 90_000 })
    await page.getByText('本周剩余 3/3 次', { exact: true }).waitFor()
    for (const width of [320, 360, 390, 1280]) {
      await page.setViewportSize({ width, height: 780 })
      await assertPackCardRow(page, '74挂号费')
      if (width === 390 || width === 1280) await capture(page, width === 390 ? 'mobile-pack-entry' : 'desktop-pack-entry')
    }
    await page.setViewportSize({ width: 390, height: 780 })
    const box = page.locator('dialog[aria-labelledby="shun-item-title"]')
    const cards = box.getByRole('list', { name: '道具图鉴' })
    assert.equal(await cards.getByRole('listitem').count(), 10)
    for (const name of ['顺手牵羊', '天使的礼物', '十面埋伏', '最佳损友', '任我顺', '碌卡', '时光倒流']) {
      await cards.getByRole('button', { name: name + ' 详情', exact: true }).waitFor()
    }
    const wallet = page.getByText('我的挂号费', { exact: true }).locator('..').locator('dd').first()
    const dialog = page.getByRole('dialog', { name: '顺手随机道具包', exact: true })
    for (const action of ['再想想', '关闭']) {
      await picker.click()
      await dialog.getByText('共11个随机道具，是否确定购买？', { exact: true }).waitFor()
      if (action === '再想想') await capture(page, 'mobile-confirmation')
      await dialog.getByRole('button', { name: action, exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(posted.length, 0)
      assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId: buyer.id } }), 0)
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: buyer.id } })).points, 450)
    }
    for (let count = 1; count <= 3; count += 1) {
      if (count === 2) await page.setViewportSize({ width: 1280, height: 870 })
      if (count === 3) await page.setViewportSize({ width: 390, height: 780 })
      await picker.click()
      if (count === 2) await capture(page, 'desktop-confirmation')
      const [response] = await Promise.all([
        page.waitForResponse(res => res.request().method() === 'POST' && res.url() === origin + endpoint),
        dialog.getByRole('button', { name: '确定', exact: true }).click(),
      ])
      assert.equal(response.status(), 200)
      const { purchase } = await response.json()
      assert.equal(purchase.total, 11)
      assert.equal(purchase.quota.remaining, 3 - count)
      assert.equal(new Set(purchase.awards.map((item: { code: string }) => item.code)).size, purchase.awards.length)
      assert.equal(purchase.awards.reduce((sum: number, item: { quantity: number }) => sum + item.quantity, 0), 11)
      for (const code of ['GUESS_AFFECTION', 'TRUST', 'TARGET_FRIEND', 'DOUBLE_AMOUNT']) {
        assert.ok(purchase.awards.some((item: { code: string; quantity: number }) => item.code === code && item.quantity >= 1))
      }
      const result = page.getByRole('dialog', { name: '本次获得', exact: true })
      await result.waitFor()
      if (count === 1) await capture(page, 'mobile-eleven-item-result')
      if (count === 2) await capture(page, 'desktop-eleven-item-result')
      assert.equal(await result.getByRole('listitem').count(), purchase.awards.length)
      for (const item of purchase.awards) {
        const row = result.getByRole('listitem').filter({ has: page.getByText(item.name, { exact: true }) })
        await row.getByText('×' + item.quantity, { exact: true }).waitFor()
      }
      await result.getByRole('button', { name: '返回百宝箱', exact: true }).click()
      await result.waitFor({ state: 'hidden' })
      await page.getByText('本周剩余 ' + (3 - count) + '/3 次', { exact: true }).waitFor()
      await box.getByRole('heading', { name: '百宝箱 · ' + count * 11, exact: true }).waitFor()
      await wallet.filter({ hasText: String(450 - count * 74) }).waitFor()
    }

    assert.equal(posted.length, 3)
    const soldOut = page.getByRole('button', { name: '本周已售罄', exact: true })
    assert.equal(await soldOut.isDisabled(), true)
    for (const width of [320, 360, 390, 1280]) {
      await page.setViewportSize({ width, height: 780 })
      await assertPackCardRow(page, '本周已售罄')
    }
    await page.setViewportSize({ width: 390, height: 780 })
    await capture(page, 'mobile-sold-out')
    await page.setViewportSize({ width: 1280, height: 870 })
    await capture(page, 'desktop-sold-out')
    await page.setViewportSize({ width: 390, height: 780 })
    await soldOut.dispatchEvent('click')
    assert.equal(await dialog.isVisible(), false)
    assert.equal(posted.length, 3)
    const result = await page.evaluate(async ({ endpoint, revision, key }) => {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ revision, requestKey: key }) })
      return { status: res.status, body: await res.json() }
    }, { endpoint, revision: posted[0].revision, key: randomUUID() })
    assert.equal(result.status, 409)
    assert.equal(result.body.code, 'WEEKLY_LIMIT')
    assert.equal(result.body.quota.remaining, 0)
    assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId: buyer.id } }), 3)
    assert.equal(await prisma.pointLog.count({ where: { userId: buyer.id, action: 'SHUN_ITEM_PACK_PURCHASE' } }), 3)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: buyer.id } })).points, 228)
    await box.getByRole('tab', { name: '历史记录', exact: true }).click()
    await box.getByRole('button', { name: '查看道具包购买记录', exact: true }).click()
    await box.getByText('购买道具包 · 74挂号费 · 11个道具', { exact: true }).first().waitFor()
    assert.equal(await box.getByText('购买道具包 · 74挂号费 · 11个道具', { exact: true }).count(), 3)
    await capture(page, 'mobile-purchase-history')
    await page.setViewportSize({ width: 1280, height: 870 })
    await capture(page, 'desktop-purchase-history')
    // Synthetic receipts exercise actual authenticated history/deep-link rendering.
    const otherName = 'shun-pack-browser-target-' + randomUUID()
    const target = await prisma.user.create({ data: {
      username: otherName, usernameNormalized: otherName, nickname: '测试玩家', passwordHash: 'synthetic', points: 40,
      Profile: { create: { displayName: '测试玩家' } },
    } })
    const defense = await prisma.shunDefenseReceipt.create({ data: {
      actorId: buyer.id, targetId: target.id, requestId: randomUUID(), day: '2026-12-11', reflected: 3, attackCodes: [],
    } })
    const challenge = await prisma.shunExclusiveChallenge.create({ data: {
      actorId: buyer.id, targetId: target.id, requestKey: randomUUID(), kind: 'TRUST', status: 'WAITING',
      day: '2026-12-11', initialChoice: 'SPLIT', actorChoice: 'SPLIT', actorHold: 7, targetHold: 7,
      expiresAt: new Date('2026-12-12T16:00:00Z'), retryAvailableAt: new Date('2026-12-12T16:00:00Z'),
    } })
    // This fixture owns the waiting challenge, so wallet and fee endpoint must
    // agree on spendable points even when a separate held amount exists.
    const walletPage = await context.newPage()
    await walletPage.goto(origin + '/shun-master', { waitUntil: 'domcontentloaded' })
    const walletAmount = walletPage.getByText('我的挂号费', { exact: true }).locator('..').locator('dd').first()
    await walletAmount.filter({ hasText: /^228$/ }).waitFor()
    await walletPage.getByText('冻结 7 · 总资产 235', { exact: true }).waitFor()
    const feeResponse=await context.request.get(origin+'/api/points/today')
    assert.equal(feeResponse.status(),200)
    assert.equal((await feeResponse.json()).data.currentBalance,228)
    await capture(walletPage,'mobile-wallet-held-separate')
    await walletPage.close()
    await box.getByRole('button', { name: '查看专属挑战历史', exact: true }).click()
    const challengeHistory = box.getByRole('region', { name: '专属挑战历史' })
    await challengeHistory.getByText('信任 · 等待选择', { exact: true }).waitFor()
    assert.equal(await challengeHistory.getByText('平分', { exact: true }).count(), 0)
    const desktop = await browser.newContext({ viewport: { width: 1280, height: 870 }, colorScheme: 'dark' })
    await desktop.addCookies([{ name: authCookieName, value: await createSessionToken(target), url: origin }])
    const defender = await desktop.newPage()
    await defender.goto(origin + '/shun-master?defense=' + defense.id, { waitUntil: 'domcontentloaded' })
    const targetDialog = defender.getByRole('dialog', { name: '结果来信 · 对不起，谢谢' })
    await targetDialog.getByText('并反顺了对方 3 挂号费', { exact: false }).waitFor()
    await capture(defender, 'desktop-target-defense-letter')
    const privatePayload = await desktop.request.get(origin + '/api/shun-master/challenges?id=' + challenge.id)
    assert.equal(privatePayload.status(), 200)
    assert.equal('peerChoice' in (await privatePayload.json()).challenge, false)
  } finally {
    await browser.close()
    await prisma.$disconnect()
  }
})
