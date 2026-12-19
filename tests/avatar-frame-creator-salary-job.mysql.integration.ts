import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'

const url = process.env.FRAME_SALARY_ISOLATED_DB_URL
if (url) {
  const parsed = new URL(url)
  assert.equal(parsed.protocol, 'mysql:')
  assert.equal(parsed.hostname, '127.0.0.1')
  assert.equal(parsed.pathname, '/frame_salary_v2_qa')
  assert.equal(parsed.port, '56189')
  process.env.DATABASE_URL = url
}

test('real MySQL: salary job defaults off, waits for Beijing payout time, bounds and retries a scan without duplicate credits', { skip: !url }, async () => {
  const db = new PrismaClient({ datasourceUrl: url! })
  const { runFrameCreatorSalaryJob, createFrameCreatorSalaryPolicy } = await import('../lib/avatar-frame-creator-salary-job')
  const { initializeFrameSalaryEligibility, firstCoveredFrameSalaryWeek } = await import('../lib/avatar-frame-creator-salary-eligibility')
  const { frameCreatorSalaryMonth } = await import('../lib/avatar-frame-creator-revenue-v2')
  const { readFrameCreatorRevenueActual } = await import('../lib/avatar-frame-creator-income-actual')
  const { creatorIncomeReportFilters, readCreatorIncomeReport } = await import('../lib/frame-creator-admin-income')
  const DAY = 86_400_000, MINUTE = 60_000
  const users: string[] = []
  let initialized = false
  const policyIds: string[] = []
  const tag = 'salary-scheduler-' + randomUUID()
  const user = async (kind: string, status: 'ACTIVE' | 'BANNED' = 'ACTIVE') => {
    const username = tag + '-' + kind
    const row = await db.user.create({ data: { username, usernameNormalized: username, nickname: kind, passwordHash: 'fixture-only', status, role: kind === 'reviewer' ? 'SUPER_ADMIN' : 'USER' } })
    users.push(row.id)
    return row
  }
  try {
    const tracking = await db.frameSalaryEligibilityTracking.findUniqueOrThrow({ where: { id: 1 } })
    assert.equal(tracking.coveredFrom, null)
    assert.equal(await db.frameSalaryEligibilityEvent.count(), 0)
    assert.equal(await db.frameCreatorSalaryPolicy.count(), 0)
    assert.equal(await db.frameCreatorSalaryPeriod.count(), 0)
    const admin = await user('reviewer'), creator = await user('creator'), other = await user('temporarily-unavailable', 'BANNED')
    const baseline = await initializeFrameSalaryEligibility(db)
    initialized = baseline.initialized
    assert.equal(initialized, true)
    const weekStart = firstCoveredFrameSalaryWeek(baseline.coveredFrom)
    const weekEnd = new Date(weekStart.getTime() + 7 * DAY)
    const policy = { enabled: true, payoutMinute: 30, tier1Count: 1, tier1Points: 27, tier2Count: 3, tier2Points: 74,
      tier3Count: 7, tier3Points: 127, expectedVersion: 0, effectiveWeekStart: weekStart.toISOString() }
    await assert.rejects(createFrameCreatorSalaryPolicy(admin.id, { ...policy, effectiveWeekStart: new Date(weekStart.getTime() - DAY).toISOString() }, db), /FRAME_SALARY_EFFECTIVE_WEEK_INVALID/)
    const rule = await createFrameCreatorSalaryPolicy(admin.id, policy, db, new Date(weekStart.getTime() - MINUTE))
    policyIds.push(rule.id)
    await assert.rejects(createFrameCreatorSalaryPolicy(admin.id, policy, db, new Date(weekStart.getTime() - MINUTE)), /FRAME_SALARY_POLICY_CHANGED/)
    for (const row of [creator, other]) {
      await db.frameSalaryEligibilityEvent.create({ data: { projectId: 'synthetic-' + row.id, creatorId: row.id,
        eligible: true, effectiveAt: new Date(weekStart.getTime() + MINUTE) } })
      await db.frameRevenueMonth.create({ data: { creatorId: row.id, month: frameCreatorSalaryMonth(weekEnd), capUnits: BigInt(1874000),
        effectiveUnits: row.id === creator.id ? BigInt(1870000) : BigInt(0) } })
    }
    const due = new Date(weekEnd.getTime() + 30 * MINUTE)
    assert.equal((await runFrameCreatorSalaryJob({ db, enabled: false, clock: () => due })).disabled, true)
    assert.equal((await runFrameCreatorSalaryJob({ db, enabled: true, clock: () => new Date(due.getTime() - 1) })).scanned, 0)
    assert.equal(await db.frameCreatorSalaryPeriod.count(), 0)
    const run = (now: Date) => runFrameCreatorSalaryJob({ db, enabled: true, clock: () => now, limit: 1 })
    const parallel = await Promise.all([run(due), run(due)])
    assert.ok(parallel.every(r => r.scanned <= 1))
    for (let n = 0; n < 4; n++) await run(due)
    const period = await db.frameCreatorSalaryPeriod.findUniqueOrThrow({ where: { weekStart } })
    assert.equal(period.status, 'SCANNED')
    assert.equal(await db.frameCreatorSalaryPeriod.count(), 1, 'nothing before the first full covered/effective week')
    const retry = await db.frameCreatorSalaryRetry.findUniqueOrThrow({ where: { weekStart_creatorId: { weekStart, creatorId: other.id } } })
    assert.equal(retry.eligibleProjectCount, 1)
    assert.equal(retry.lastError, 'ACCOUNT_UNAVAILABLE')
    assert.equal(await db.pointLog.count({ where: { userId: other.id } }), 0)
    assert.equal(await db.pointLog.count({ where: { userId: creator.id } }), 1)
    assert.equal((await db.frameCreatorWeeklySalary.findUniqueOrThrow({ where: { creatorId_weekStart: { creatorId: creator.id, weekStart } } })).paidPoints, 4)
    await db.user.update({ where: { id: other.id }, data: { status: 'ACTIVE' } })
    const resumed = new Date(due.getTime() + 10 * MINUTE)
    await Promise.all([run(resumed), run(resumed)])
    assert.equal(await db.frameCreatorSalaryRetry.count(), 0)
    assert.equal(await db.pointLog.count({ where: { userId: other.id } }), 1)
    assert.equal(await db.notification.count({ where: { recipientId: other.id } }), 1)
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: other.id } })).points, 27)
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: creator.id } })).points, 4)
    const actual = await readFrameCreatorRevenueActual(db, creator.id, frameCreatorSalaryMonth(weekEnd), due)
    assert.deepEqual([actual.monthPaid, actual.monthCommissionPaid, actual.monthSalaryPaid], ['4', '0', 4])
    const q = new URLSearchParams({ kind: 'salary', creator: String(creator.uid), tier: '27', from: frameCreatorSalaryMonth(weekEnd) + '-01' })
    const report = await readCreatorIncomeReport(db, creatorIncomeReportFilters(q, due))
    assert.equal(report.count, 1)
    assert.deepEqual([report.rows[0].paid, report.rows[0].excluded, report.rows[0].status], ['4', '23', 'PAID'])

    const disabled = await createFrameCreatorSalaryPolicy(admin.id, { ...policy, enabled: false, expectedVersion: 1,
      effectiveWeekStart: weekEnd.toISOString() }, db, new Date(weekEnd.getTime() - MINUTE))
    policyIds.push(disabled.id)
    await run(new Date(weekEnd.getTime() + 7 * DAY + 30 * MINUTE))
    assert.equal((await db.frameCreatorSalaryPeriod.findUniqueOrThrow({ where: { weekStart: weekEnd } })).status, 'SKIPPED')
    assert.equal(await db.pointLog.count({ where: { userId: { in: [creator.id, other.id] } } }), 2)
  } finally {
    if (policyIds.length) {
      await db.frameCreatorSalaryRetry.deleteMany({ where: { Period: { policyId: { in: policyIds } } } })
      await db.frameCreatorSalaryPeriod.deleteMany({ where: { policyId: { in: policyIds } } })
      await db.frameCreatorSalaryPolicy.deleteMany({ where: { id: { in: policyIds } } })
    }
    if (initialized) {
      await db.frameSalaryEligibilityEvent.deleteMany()
      await db.frameSalaryEligibilityTracking.update({ where: { id: 1 }, data: { coveredFrom: null } })
    }
    if (users.length) {
      await db.notification.deleteMany({ where: { recipientId: { in: users } } })
      await db.frameCreatorWeeklySalary.deleteMany({ where: { creatorId: { in: users } } })
      await db.frameRevenueMonth.deleteMany({ where: { creatorId: { in: users } } })
      await db.pointLog.deleteMany({ where: { userId: { in: users } } })
      await db.adminActionLog.deleteMany({ where: { adminId: { in: users } } })
      await db.user.deleteMany({ where: { id: { in: users } } })
    }
    await db.$disconnect()
  }
})
