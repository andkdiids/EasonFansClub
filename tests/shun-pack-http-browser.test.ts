import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { chromium } from 'playwright'
import { authCookieName, createSessionToken } from '../lib/auth'
import { prisma } from '../lib/prisma'
import { defaultShunItemDefinitions, defaultShunItemRules } from '../lib/shun-item-config'
import { defaultShunConfig } from '../lib/shun-master-rules'
import { DEFAULT_SHUN_PACK } from '../lib/shun-pack-rules'

const enabled = process.env.SHUN_PACK_HTTP_BROWSER_QA === '1'
const origin = 'http://127.0.0.1:3126'
const endpoint = '/api/shun-master/item-pack'
const settingKey = 'shun-item-pack-v1'

test('isolated real Next/MySQL: confirmation, no-request closes, grouped 11, wallet and weekly cap', { skip: !enabled, timeout: 180_000 }, async () => {
  const database = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(database.protocol, 'mysql:')
  assert.equal(database.hostname, '127.0.0.1')
  assert.equal(database.port, '3306')
  assert.equal(database.pathname, '/ecfc_shun_pack_qa')
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.notEqual(process.env.NODE_ENV, 'production')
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
      await dialog.getByRole('button', { name: action, exact: true }).click()
      await dialog.waitFor({ state: 'hidden' })
      assert.equal(posted.length, 0)
      assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId: buyer.id } }), 0)
      assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: buyer.id } })).points, 450)
    }
    for (let count = 1; count <= 3; count += 1) {
      await picker.click()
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
      assert.equal(await result.getByRole('listitem').count(), purchase.awards.length)
      for (const item of purchase.awards) {
        const row = result.getByRole('listitem').filter({ has: result.getByText(item.name, { exact: true }) })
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
  } finally {
    await browser.close()
    await prisma.$disconnect()
  }
})
