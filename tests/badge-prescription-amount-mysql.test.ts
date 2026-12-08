import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type PointActionType } from '@prisma/client'

const url = process.env.PRESCRIPTION_BADGE_TEST_DATABASE_URL
const isolated = Boolean(url && new URL(url).hostname === '127.0.0.1' && new URL(url).pathname === '/ecfc_prescription_badge_qa')

test('prescription badge production queries and grants on isolated MySQL', { skip: !isolated }, async () => {
  process.env.DATABASE_URL = url!
  const db = new PrismaClient({ datasources: { db: { url } } })
  const { evaluateBadgesForEvent, getBatchBadgeMetrics } = await import('../lib/badge-rule-engine')
  const { getBatchHistoricalBadgeMetrics } = await import('../lib/badge-historical')
  const { getUserBadgeMetric } = await import('../lib/badge-metrics')
  const type = 'PRESCRIPTION_AMOUNT_DRAW_COUNT'
  const suffix = randomUUID().slice(0, 8)
  const userId = `rx-qa-${suffix}`
  const config = (amount: number) => ({ amount, includeHistory: true })
  const day = (i: number) => new Date(Date.UTC(2025, 0, i))
  try {
    const user = await db.user.create({ data: { id: userId, username: userId, usernameNormalized: userId, passwordHash: 'test-only', nickname: userId, Profile: { create: { displayName: userId } } } })
    const badges = await Promise.all([7, 27].map((amount) => {
      const key = `${userId}-${amount}`
      return db.badge.create({ data: { name: key, slug: key, code: key, grantType: 'AUTO', isAutoGrant: true, isActive: true, BadgeRule: { create: { ruleType: type, threshold: 27, configJson: config(amount) } } } })
    }))
    async function record(d: number, amount: number, action: PointActionType | null = 'ENTERTAINMENT_DAILY_DRAW') {
      const id = `${userId}-${d}`
      await db.entertainmentDailyDraw.create({ data: {
        id, userId, points: amount, dateKey: day(d).toISOString().slice(0, 10), prescriptionCode: id, createdAt: day(d),
        ...(action ? { PointLog: { create: { userId, action, points: amount, before: 0, after: amount, businessKey: `entertainment-draw:${id}`, createdAt: day(d) } } } : {}),
      } })
    }
    for (let i = 1; i <= 26; i += 1) await record(i, 7)
    await record(30, 27)
    await record(31, 15)
    await record(32, 7, 'ADMIN_ADJUST')
    await record(33, 7, null)
    assert.equal(await getUserBadgeMetric(userId, type, config(7)), 26)
    assert.equal(await getUserBadgeMetric(userId, type, config(27)), 1)
    const before = await evaluateBadgesForEvent(userId, 'DAILY_PRESCRIPTION_CLAIMED', `${userId}-26`)
    assert.equal(before.granted, 0)
    assert.equal(before.failed, 0)
    await record(27, 7)
    const concurrent = await Promise.all([1, 2].map(() => evaluateBadgesForEvent(userId, 'DAILY_PRESCRIPTION_CLAIMED', `${userId}-27`)))
    assert.equal(concurrent.reduce((total, event) => total + event.granted, 0), 1)
    await record(28, 7)
    const again = await evaluateBadgesForEvent(userId, 'DAILY_PRESCRIPTION_CLAIMED', `${userId}-28`)
    assert.equal(again.granted, 0)
    assert.equal(await db.userBadge.count({ where: { userId, badgeId: badges[0].id } }), 1)
    assert.equal(await db.userBadge.count({ where: { userId, badgeId: badges[1].id } }), 0)
    assert.equal(await db.notification.count({ where: { recipientId: userId, type: 'BADGE' } }), 1)
    assert.equal((await getBatchBadgeMetrics([user], type, config(7))).get(userId), 28)
    assert.equal((await getBatchHistoricalBadgeMetrics([user], type, { amount: 7, includeHistory: false, startsAt: day(25).toISOString() }, { from: day(20), until: day(27) })).get(userId), 3)
  } finally {
    await db.$disconnect()
  }
})
