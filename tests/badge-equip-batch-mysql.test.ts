import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { PrismaClient, type UserBadgeStatus } from '@prisma/client'

const url = process.env.BADGE_EQUIP_TEST_DATABASE_URL
const isolated = Boolean(url && (() => {
  const parsed = new URL(url)
  return parsed.protocol === 'mysql:' && parsed.hostname === '127.0.0.1' && parsed.pathname === '/ecfc_badge_equipment_qa'
})())

test('badge equipment batches use live ownership, stable order, and actual counts on isolated MySQL', { skip: !isolated, timeout: 90000 }, async () => {
  process.env.DATABASE_URL = url!
  const db = new PrismaClient({ datasources: { db: { url } } })
  const { applyBatchBadgeEquipment, getBatchBadgeEquipmentSummary, equipBadge, reorderEquippedBadges, getEquippedBadgesForUser } =
    await import('../lib/badge-service')
  const prefix = 'equipment-qa-' + randomUUID().slice(0, 8)
  const userId = prefix + '-owner'
  const other = prefix + '-other'
  const id = (i: number) => prefix + '-badge-' + String(i).padStart(3, '0')
  const age = new Date('2026-01-01T00:00:00Z')
  const status = (i: number): UserBadgeStatus => i === 303 ? 'REVOKED' : i === 304 ? 'GRAYED' : 'ACTIVE'
  try {
    await db.user.createMany({ data: [userId, other].map((name) => ({
      id: name, username: name, usernameNormalized: name, nickname: name, passwordHash: 'fixture-only',
    })) })
    await db.badge.createMany({ data: Array.from({ length: 309 }, (_, i) => ({
      id: id(i), name: id(i), slug: id(i), code: id(i),
      visibility: i === 300 ? 'SECRET' as const : i === 301 ? 'HIDDEN' as const : 'PUBLIC' as const,
      isEnabled: i !== 305, isWearable: i !== 306, isActive: i !== 308,
    })) })
    await db.userBadge.createMany({ data: Array.from({ length: 309 }, (_, i) => ({
      userId: i === 307 ? other : userId, badgeId: id(i),
      status: status(i), expiresAt: i === 302 ? age : null, isHidden: i === 301,
      obtainedAt: new Date(age.getTime() + i * 1000), awardedAt: new Date(age.getTime() + i * 1000),
    })) })
    await db.userEquippedBadge.createMany({ data: [3, 1].map((i, seq) => ({ userId, badgeId: id(i), position: 12 + seq * 3 })) })
    await db.userBadgeShowcase.create({ data: { userId, badgeId: id(7), slot: 1 } })
    const before = await getBatchBadgeEquipmentSummary(userId)
    assert.deepEqual(before, { obtained: 306, equipped: 2, unequipped: 304, eligibleUnequipped: 300 })
    assert.equal((await applyBatchBadgeEquipment(userId, 'equip-all', 299)).countChanged, true)
    const start = performance.now()
    const results = await Promise.all([
      applyBatchBadgeEquipment(userId, 'equip-all', 300),
      applyBatchBadgeEquipment(userId, 'equip-all', 300),
      equipBadge(userId, id(2)),
    ])
    const pending = await getBatchBadgeEquipmentSummary(userId)
    if (pending.eligibleUnequipped) {
      await applyBatchBadgeEquipment(userId, 'equip-all', pending.eligibleUnequipped)
    }
    const result = await getBatchBadgeEquipmentSummary(userId)
    console.log(JSON.stringify({ fixture: '300-eligible-unequipped', contentionAndWriteMs: performance.now() - start }))
    assert.deepEqual(result, { obtained: 306, equipped: 302, unequipped: 4, eligibleUnequipped: 0 })
    const all = await getEquippedBadgesForUser(userId, userId)
    assert.deepEqual(all.slice(0, 2).map((row) => [row.id, row.position]), [[id(3), 12], [id(1), 15]])
    assert.equal(new Set(all.map((row) => row.id)).size, 302)
    assert.ok(all.every(({ id: badgeId }) => ![302, 303, 304, 305, 306, 307, 308].map(id).includes(badgeId)))
    const publicRows = await getEquippedBadgesForUser(userId, null)
    assert.equal(publicRows.length, 300)
    assert.ok(publicRows.every((row) => row.id !== id(300) && row.id !== id(301)))
    assert.equal((await applyBatchBadgeEquipment(userId, 'equip-all', 300)).applied, 0)
    assert.equal(await db.userEquippedBadge.count({ where: { userId: other } }), 0)
    const [cleared, reorder] = await Promise.allSettled([
      applyBatchBadgeEquipment(userId, 'unequip-all', 302),
      reorderEquippedBadges(userId, all.map((row) => row.id).reverse()),
    ])
    assert.equal(cleared.status, 'fulfilled')
    if (cleared.status === 'fulfilled') assert.equal(cleared.value.applied, 302)
    if (reorder.status === 'rejected') assert.equal(reorder.reason.code, 'INVALID_EQUIPPED_ORDER')
    assert.deepEqual(await getBatchBadgeEquipmentSummary(userId), { obtained: 306, equipped: 0, unequipped: 306, eligibleUnequipped: 302 })
    assert.equal((await applyBatchBadgeEquipment(userId, 'unequip-all', 302)).applied, 0)
    assert.equal(await db.userBadge.count({ where: { userId } }), 308)
    assert.equal(await db.userBadgeShowcase.count({ where: { userId } }), 1)
    assert.equal(await db.userBadge.count({ where: { userId, badgeId: id(302), status: 'ACTIVE', obtainedAt: new Date(age.getTime() + 302000) } }), 1)
    assert.equal(await db.pointLog.count({ where: { userId } }), 0)
    assert.equal(await db.notification.count({ where: { recipientId: userId } }), 0)
    assert.equal(await db.growthTaskCompletion.count({ where: { userId, taskCode: 'FIRST_BADGE_EQUIP' } }), 1)
    // The dual projection is asserted on a real batch response as well.
    const next = await applyBatchBadgeEquipment(userId, 'equip-all', 302)
    assert.equal(next.applied, 302)
    assert.equal(next.publicEquippedBadges.length, 300)
    assert.equal(next.equippedBadges.length, 302)
    assert.ok(results.slice(0, 2).filter((row) => 'applied' in row && row.applied > 0).length <= 1)
  } finally {
    try {
      await db.user.deleteMany({ where: { id: { in: [userId, other] } } })
      await db.badge.deleteMany({ where: { id: { startsWith: prefix + '-badge-' } } })
    } finally { await db.$disconnect() }
  }
})
