import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { prisma } from '../lib/prisma'
import { DEFAULT_SHUN_PACK } from '../lib/shun-pack-rules'
import { getShunPackOffer, listShunPackReceipts, purchaseShunPack, ShunPackPurchaseError } from '../lib/shun-pack-purchase'

const enabled = process.env.SHUN_PACK_MYSQL_QA === '1'
const qa = enabled ? test : test.skip

qa('isolated MySQL: six identical concurrent requests, different requests, stale offer and full rollback', async () => {
  const url = new URL(process.env.DATABASE_URL ?? '')
  assert.equal(url.protocol, 'mysql:')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/ecfc_shun_pack_qa')
  const settingKey = 'shun-item-pack-v1'
  const oldSetting = await prisma.siteSetting.findUnique({ where: { key: settingKey } })
  assert.equal(oldSetting, null, 'fixture database must not contain existing pack settings')
  const previous = [process.env.SHUN_ITEMS_ENABLED, process.env.SHUN_ITEM_PACK_ENABLED]
  process.env.SHUN_ITEMS_ENABLED = 'true'
  process.env.SHUN_ITEM_PACK_ENABLED = 'true'
  const users: string[] = []
  let version: number | undefined
  async function createUser(points: number) {
    const username = 'shun-pack-qa:' + randomUUID()
    const user = await prisma.user.create({
      data: { username, usernameNormalized: username, nickname: username, points, passwordHash: 'fixture' },
      select: { id: true },
    })
    users.push(user.id)
    return user.id
  }
  const isPurchaseError = (code: string) => (error: unknown) =>
    error instanceof ShunPackPurchaseError && error.code === code
  try {
    assert.equal(await getShunPackOffer(), null)
    const cfg = { ...DEFAULT_SHUN_PACK, enabled: true }
    const setting = await prisma.siteSetting.create({ data: { key: settingKey, value: JSON.stringify(cfg), group: 'shun' } })
    version = (await prisma.shunItemConfigVersion.create({
      data: { createdBy: 'test-fixture', enabled: true, rules: {} }, select: { version: true },
    })).version
    const offer = await getShunPackOffer()
    assert.equal(offer?.price, 74)
    assert.ok(offer)
    const userId = await createUser(148)
    const key = randomUUID()
    const duplicates = await Promise.all(Array.from({ length: 6 }, () => purchaseShunPack(userId, key, offer.revision)))
    assert.equal(new Set(duplicates.map((result) => result.id)).size, 1)
    assert.equal(duplicates.filter((result) => !result.replayed).length, 1)
    assert.ok(duplicates.every((result) => result.balance === 74))
    const rows = await prisma.shunItemInventory.findMany({ where: { userId } })
    assert.equal(rows.reduce((sum, row) => sum + row.available, 0), 11)
    assert.ok(['GUESS_AFFECTION', 'TRUST', 'TARGET_FRIEND', 'DOUBLE_AMOUNT'].every((code) =>
      rows.some((row) => row.code === code && row.available >= 1)))
    assert.equal(await prisma.pointLog.count({ where: { userId, action: 'SHUN_ITEM_PACK_PURCHASE' } }), 1)
    const paid = await Promise.allSettled([
      purchaseShunPack(userId, randomUUID(), offer.revision),
      purchaseShunPack(userId, randomUUID(), offer.revision),
    ])
    assert.equal(paid.filter((result) => result.status === 'fulfilled').length, 1)
    const rejected = paid.find((result) => result.status === 'rejected')
    assert.ok(rejected?.status === 'rejected' && isPurchaseError('INSUFFICIENT')(rejected.reason))
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).points, 0)
    assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId } }), 2)
    assert.equal((await prisma.shunItemEntry.aggregate({ where: { userId, type: 'PACK_AWARD' }, _sum: { availableDelta: true } }))._sum.availableDelta, 22)
    await prisma.siteSetting.update({ where: { id: setting.id }, data: { value: JSON.stringify({ ...cfg, price: 75 }) } })
    await assert.rejects(purchaseShunPack(userId, randomUUID(), offer.revision), isPurchaseError('OFFER_CHANGED'))
    assert.deepEqual((await purchaseShunPack(userId, key, offer.revision)).awards, duplicates[0].awards)
    const firstPage = await listShunPackReceipts(userId, undefined, 1)
    assert.equal(firstPage.receipts.length, 1)
    assert.ok(firstPage.nextCursor)
    const secondPage = await listShunPackReceipts(userId, firstPage.nextCursor, 1)
    assert.equal(secondPage.receipts.length, 1)
    assert.equal(secondPage.nextCursor, null)
    assert.notEqual(firstPage.receipts[0].id, secondPage.receipts[0].id)
    const originalReceipt = [...firstPage.receipts, ...secondPage.receipts].find(row => row.id === duplicates[0].id)
    assert.equal(originalReceipt?.price, 74)
    assert.deepEqual(originalReceipt?.awards, duplicates[0].awards)
    const outsider = await createUser(0)
    assert.deepEqual(await listShunPackReceipts(outsider, firstPage.nextCursor), { receipts: [], nextCursor: null })
    await assert.rejects(listShunPackReceipts(userId, 'invalid'), isPurchaseError('INVALID_REQUEST'))
    const fixtureChallenge = await prisma.shunExclusiveChallenge.create({ data: {
      actorId: userId, targetId: outsider, requestKey: randomUUID(), kind: 'TRUST', status: 'WAITING',
      day: '2026-12-10', initialChoice: 'SPLIT', actorChoice: 'SPLIT',
      actorHold: 7, targetHold: 7, expiresAt: new Date('2026-12-10T16:00:00.000Z'),
    } })
    try {
      await assert.rejects(prisma.user.delete({ where: { id: outsider } }), { code: 'P2003' })
      assert.equal(await prisma.shunExclusiveChallenge.count({
        where: { id: fixtureChallenge.id, status: 'WAITING', expiresAt: { lte: new Date('2026-12-10T16:00:00.000Z') } },
      }), 1)
    } finally {
      await prisma.shunExclusiveChallenge.delete({ where: { id: fixtureChallenge.id } })
    }
    const rollbackUser = await createUser(100)
    const newOffer = await getShunPackOffer()
    assert.ok(newOffer)
    // A guaranteed award overflows an INT in strict MySQL. This is after
    // the guarded debit, so the balance, receipt and other items must roll back.
    await prisma.shunItemInventory.create({
      data: { userId: rollbackUser, code: 'GUESS_AFFECTION', available: 2_147_483_647 },
    })
    await assert.rejects(purchaseShunPack(rollbackUser, randomUUID(), newOffer.revision))
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: rollbackUser } })).points, 100)
    assert.equal(await prisma.pointLog.count({ where: { userId: rollbackUser } }), 0)
    assert.equal(await prisma.shunItemEntry.count({ where: { userId: rollbackUser } }), 0)
    assert.equal(await prisma.shunItemPackPurchase.count({ where: { userId: rollbackUser } }), 0)
    assert.equal(await prisma.shunItemInventory.count({ where: { userId: rollbackUser } }), 1)
  } finally {
    if (users.length) {
      await prisma.shunItemEntry.deleteMany({ where: { userId: { in: users } } })
      await prisma.shunItemInventory.deleteMany({ where: { userId: { in: users } } })
      await prisma.user.deleteMany({ where: { id: { in: users } } })
    }
    if (version !== undefined) await prisma.shunItemConfigVersion.delete({ where: { version } })
    await prisma.siteSetting.deleteMany({ where: { key: settingKey } })
    for (const [index, name] of ['SHUN_ITEMS_ENABLED', 'SHUN_ITEM_PACK_ENABLED'].entries()) {
      if (previous[index] === undefined) delete process.env[name]
      else process.env[name] = previous[index]
    }
    await prisma.$disconnect()
  }
})
