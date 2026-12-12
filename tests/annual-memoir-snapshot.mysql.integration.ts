import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

if (process.env.DATABASE_URL !== 'mysql://root@127.0.0.1:33389/ecfc_anywhere_native_qa') {
  throw new Error('Annual memoir migration requires the disposable CI database')
}

async function main() {
  const { prisma } = await import('../lib/prisma')
  const { generateMemoir, readMemoir } = await import('../lib/annual-memoir-report')
  const prefix = 'annual-qa-' + randomUUID()
  const oldActivity = prefix + '-old'
  const currentActivity = prefix + '-current'
  const userId = prefix + '-u'
  const newUserId = prefix + '-new'
  const badge = prefix + '-badge'
  const now = Date.now()
  const at = (hours: number) => new Date(now + hours * 3_600_000)
  try {
    // Restore the prior unique index only on this empty, disposable runner schema.
    await prisma.$executeRawUnsafe('ALTER TABLE AnnualMemoirSnapshot ADD UNIQUE INDEX AnnualMemoirSnapshot_userId_year_key (userId, year)')
    await prisma.$executeRawUnsafe('ALTER TABLE AnnualMemoirSnapshot DROP INDEX AnnualMemoirSnapshot_userId_year_activityId_key')
    await prisma.user.createMany({ data: [userId, newUserId].map((id) => ({
      id, username: id, usernameNormalized: id, passwordHash: 'qa-not-for-login',
      nickname: 'isolated memoir', email: id + '@example.invalid', status: 'ACTIVE',
    })) })
    await prisma.activity.createMany({ data: [oldActivity, currentActivity].map((id) => ({
      id, title: id, description: 'isolated fixture', type: 'TOPIC_ACTIVITY',
      status: id === currentActivity ? 'PUBLISHED' : 'DRAFT', coverUrl: '/qa.webp',
      startsAt: at(-20), endsAt: at(20),
    })) })
    await prisma.annualMemoirConfig.create({ data: {
      activityId: currentActivity, year: 2026, publishedYear: 2026, enabled: true,
      annualBadgeId: badge, previewAt: at(-20), reservationOpensAt: at(-20),
      reservationClosesAt: at(-3), reportOpensAt: at(-2), statisticsStartAt: at(-96),
      statisticsEndAt: at(-3), notificationAt: at(-1), endsAt: at(20), settlementAt: at(21),
    } })
    const reservation = await prisma.annualMemoirReservation.create({ data: {
      activityId: currentActivity, userId, points: 74, pointsGrantedAt: at(-4), badgeId: badge, badgeGrantedAt: at(-4),
    } })
    const historical = await prisma.annualMemoirSnapshot.create({ data: {
      activityId: oldActivity, userId, year: 2026, statisticsStartAt: at(-95), statisticsEndAt: at(-24),
      templateVersion: 1, createdAt: at(-22), payload: { nickname: 'legacy-snapshot', checkIns: 8 },
    } })
    await assert.rejects(prisma.annualMemoirSnapshot.create({ data: {
      activityId: currentActivity, userId, year: 2026, statisticsStartAt: at(-96), statisticsEndAt: at(-3),
      templateVersion: 1, payload: {},
    } }), { code: 'P2002' })
    const ddl = readFileSync('prisma/migrations/20261212175000_scope_annual_memoir_snapshots_to_activity/migration.sql', 'utf8')
      .replace(/^--.*$/gm, '').trim().replace(/;$/, '')
    await prisma.$executeRawUnsafe(ddl)
    const cold = performance.now()
    const [first, second] = await Promise.all([generateMemoir(currentActivity, userId), generateMemoir(currentActivity, userId)])
    assert.ok(first && second)
    assert.equal(first.id, second.id)
    assert.equal(first.payload.nickname, 'isolated memoir')
    assert.equal(first.payload.checkIns, 0)
    assert.equal(await prisma.annualMemoirSnapshot.count({ where: { activityId: currentActivity, userId } }), 1)
    const elapsed = Math.round(performance.now() - cold)
    const replayAt = performance.now()
    assert.equal((await generateMemoir(currentActivity, userId))?.id, first.id)
    assert.equal((await readMemoir(currentActivity, userId))?.id, first.id)
    const replayElapsed = Math.round(performance.now() - replayAt)
    assert.ok(await generateMemoir(currentActivity, newUserId))
    await assert.rejects(prisma.annualMemoirSnapshot.create({ data: {
      activityId: currentActivity, userId, year: 2026, statisticsStartAt: at(-96), statisticsEndAt: at(-3),
      templateVersion: 1, payload: {},
    } }), { code: 'P2002' })
    assert.deepEqual(await prisma.annualMemoirSnapshot.findUnique({ where: { id: historical.id } }), historical)
    assert.deepEqual(await prisma.annualMemoirReservation.findUnique({ where: { id: reservation.id } }), reservation)
    assert.deepEqual(await prisma.$queryRaw`SELECT COUNT(*) AS total FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'AnnualMemoirSnapshot'`, [{ total: 2n }])
    console.log(JSON.stringify({ oldIndexCollision: true, noDuplicateFormal: true, replay: true, newAccount: true, oldSnapshotUnchanged: true, reservationUnchanged: true, coldConcurrentMs: elapsed, replayTwoReadsMs: replayElapsed }))
  } finally {
    await prisma.annualMemoirSnapshot.deleteMany({ where: { activityId: { in: [oldActivity, currentActivity] } } })
    await prisma.annualMemoirReservation.deleteMany({ where: { activityId: currentActivity } })
    await prisma.annualMemoirConfig.deleteMany({ where: { activityId: currentActivity } })
    await prisma.activity.deleteMany({ where: { id: { in: [oldActivity, currentActivity] } } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, newUserId] } } })
    await prisma.$disconnect()
  }
}
void main().catch((error) => { console.error(error); process.exitCode = 1 })
