import type { FrameCreatorSalaryPolicy, PrismaClient } from '@prisma/client'
import { prisma } from './prisma'
import { requireReviewAuthority } from './studio/frame-review'
import { FrameMarketError, withFrameTransactionRetry } from './avatar-frame-market'
import { frameCreatorWeeklySalary } from './avatar-frame-creator-revenue-v2'
import { firstCoveredFrameSalaryWeek, readFrameSalaryEligibleCounts } from './avatar-frame-creator-salary-eligibility'
import { settleFrameCreatorSalarySnapshot } from './avatar-frame-creator-salary-settlement'

const WEEK = 7 * 86_400_000
const MINUTE = 60_000
const DEFAULT_SCAN_LIMIT = 12
const RETRY_LIMIT = 4

function policyTiers(policy: Pick<FrameCreatorSalaryPolicy, 'tier1Count' | 'tier1Points' | 'tier2Count' | 'tier2Points' | 'tier3Count' | 'tier3Points' | 'payoutMinute'>) {
  const tiers = [[policy.tier1Count, policy.tier1Points], [policy.tier2Count, policy.tier2Points], [policy.tier3Count, policy.tier3Points]] as const
  // Leave ten minutes for in-flight source changes around midnight; the worker runs every ten minutes.
  if (!Number.isSafeInteger(policy.payoutMinute) || policy.payoutMinute < 10 || policy.payoutMinute > 1439) throw new FrameMarketError('INVALID_FRAME_SALARY_TIME', 400)
  if (tiers.some(([count]) => count > 100_000)) throw new FrameMarketError('INVALID_FRAME_SALARY_TIERS', 400)
  try { frameCreatorWeeklySalary(0, BigInt(0), BigInt(0), tiers) }
  catch { throw new FrameMarketError('INVALID_FRAME_SALARY_TIERS', 400) }
  return tiers
}

type PolicyInput = Pick<FrameCreatorSalaryPolicy, 'enabled' | 'payoutMinute' | 'tier1Count' | 'tier1Points' | 'tier2Count' | 'tier2Points' | 'tier3Count' | 'tier3Points'> & {
  expectedVersion: number
  effectiveWeekStart: string
}

export async function createFrameCreatorSalaryPolicy(adminId: string, input: PolicyInput, db = prisma, now = new Date()) {
  if (!input || typeof input.enabled !== 'boolean' || !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0 ||
      typeof input.effectiveWeekStart !== 'string') throw new FrameMarketError('INVALID_FRAME_SALARY_POLICY', 400)
  const effectiveWeekStart = new Date(input.effectiveWeekStart)
  if (!Number.isFinite(effectiveWeekStart.getTime()) || effectiveWeekStart <= now ||
      firstCoveredFrameSalaryWeek(effectiveWeekStart).getTime() !== effectiveWeekStart.getTime()) {
    throw new FrameMarketError('FRAME_SALARY_EFFECTIVE_WEEK_INVALID', 400)
  }
  policyTiers(input)
  return withFrameTransactionRetry(() => db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM User WHERE id=${adminId} FOR UPDATE`
    await requireReviewAuthority(tx, adminId)
    await tx.$queryRaw`SELECT id FROM FrameSalaryEligibilityTracking WHERE id=1 FOR UPDATE`
    const before = await tx.frameCreatorSalaryPolicy.findFirst({ orderBy: { version: 'desc' } })
    if ((before?.version ?? 0) !== input.expectedVersion) throw new FrameMarketError('FRAME_SALARY_POLICY_CHANGED')
    if (before && effectiveWeekStart < before.effectiveWeekStart) throw new FrameMarketError('FRAME_SALARY_POLICY_ORDER_INVALID', 400)
    const { enabled, payoutMinute, tier1Count, tier1Points, tier2Count, tier2Points, tier3Count, tier3Points } = input
    const rule = await tx.frameCreatorSalaryPolicy.create({ data: { version: input.expectedVersion + 1,
      effectiveWeekStart, enabled, payoutMinute, tier1Count, tier1Points, tier2Count, tier2Points, tier3Count, tier3Points, createdById: adminId } })
    await tx.adminActionLog.create({ data: { adminId, targetUserId: adminId, action: 'FRAME_CREATOR_SALARY_POLICY_CREATED',
      detail: { before: before ? { ...before, effectiveWeekStart: before.effectiveWeekStart.toISOString(), createdAt: before.createdAt.toISOString() } : null,
        after: { ...rule, effectiveWeekStart: rule.effectiveWeekStart.toISOString(), createdAt: rule.createdAt.toISOString() } } } })
    return rule
  }))
}

async function nextPeriod(db: PrismaClient, now: Date) {
  return db.$transaction(async tx => {
    const [tracker] = await tx.$queryRaw<Array<{ coveredFrom: Date | null }>>`SELECT coveredFrom FROM FrameSalaryEligibilityTracking WHERE id=1 FOR UPDATE`
    if (!tracker?.coveredFrom) return null
    const earliestCovered = firstCoveredFrameSalaryWeek(tracker.coveredFrom)
    const previous = await tx.frameCreatorSalaryPeriod.findFirst({ orderBy: { weekStart: 'desc' }, include: { Policy: true } })
    if (previous?.status === 'OPEN') return previous
    const first = previous ? null : await tx.frameCreatorSalaryPolicy.findFirst({
      where: { enabled: true }, orderBy: [{ effectiveWeekStart: 'asc' }, { version: 'desc' }],
    })
    if (!previous && !first) return null
    const weekStart = previous?.weekEnd ?? new Date(Math.max(first!.effectiveWeekStart.getTime(), earliestCovered.getTime()))
    if (weekStart < earliestCovered) throw new Error('FRAME_SALARY_PERIOD_NOT_COVERED')
    const weekEnd = new Date(weekStart.getTime() + WEEK)
    if (weekEnd > now) return null
    // Ignore even directly inserted backdated rules. Natural-week policy is immutable.
    const policy = await tx.frameCreatorSalaryPolicy.findFirst({
      where: { effectiveWeekStart: { lte: weekStart }, createdAt: { lt: weekStart } },
      orderBy: [{ effectiveWeekStart: 'desc' }, { version: 'desc' }],
    })
    if (!policy) return null
    policyTiers(policy)
    if (now.getTime() < weekEnd.getTime() + policy.payoutMinute * MINUTE) return null
    return tx.frameCreatorSalaryPeriod.create({ data: { weekStart, weekEnd, policyId: policy.id,
      status: policy.enabled ? 'OPEN' : 'SKIPPED', scannedAt: policy.enabled ? null : now }, include: { Policy: true } })
  }, { maxWait: 5_000, timeout: 10_000 })
}

type SalaryInput = { creatorId: string; weekStart: Date; eligibleProjectCount: number }
type SalaryFailure = { code: string; eligibleProjectCount: number }
function salaryFailure(error: unknown, eligibleProjectCount: number): SalaryFailure {
  const code = error instanceof FrameMarketError ? error.code : 'SALARY_RETRY_REQUIRED'
  return { code: /^[A-Z0-9_]{1,64}$/.test(code) ? code : 'SALARY_RETRY_REQUIRED', eligibleProjectCount }
}

async function paySalary(db: PrismaClient, now: Date, input: SalaryInput, policy: FrameCreatorSalaryPolicy) {
  if (!policy.enabled) throw new Error('FRAME_SALARY_POLICY_DISABLED')
  await settleFrameCreatorSalarySnapshot({ ...input, activationWeekStart: input.weekStart, tiers: policyTiers(policy) }, {
    db, clock: () => now,
  })
}

/** Run one bounded scan page and a small retry batch. Live flag defaults off. */
export async function runFrameCreatorSalaryJob(options: { db?: PrismaClient; clock?: () => Date; enabled?: boolean; limit?: number } = {}) {
  const enabled = options.enabled ?? process.env.FRAME_CREATOR_WEEKLY_SALARY_V2 === '1'
  const result = { disabled: !enabled, scanned: 0, settled: 0, failed: 0, retried: 0 }
  if (!enabled) return result
  const db = options.db ?? prisma, now = options.clock?.() ?? new Date()
  const limit = options.limit ?? DEFAULT_SCAN_LIMIT
  if (!Number.isInteger(limit) || limit < 1 || limit > DEFAULT_SCAN_LIMIT) throw new Error('INVALID_FRAME_SALARY_BATCH')
  const deadline = Date.now() + 45_000
  const retries = await db.frameCreatorSalaryRetry.findMany({ where: { nextAttemptAt: { lte: now } },
    include: { Period: { include: { Policy: true } } }, orderBy: [{ nextAttemptAt: 'asc' }, { weekStart: 'asc' }, { creatorId: 'asc' }], take: RETRY_LIMIT })
  for (const retry of retries) {
    if (Date.now() >= deadline) return result
    const where = { weekStart: retry.weekStart, creatorId: retry.creatorId, attempts: retry.attempts }
    try {
      await paySalary(db, now, retry, retry.Period.Policy)
      await db.frameCreatorSalaryRetry.deleteMany({ where: { weekStart: retry.weekStart, creatorId: retry.creatorId } })
      result.retried++
    } catch (error) {
      const delay = Math.min(360, 10 * 2 ** Math.min(retry.attempts, 6)) * MINUTE
      const { code } = salaryFailure(error, retry.eligibleProjectCount)
      await db.frameCreatorSalaryRetry.updateMany({ where, data: { attempts: { increment: 1 }, lastError: code, nextAttemptAt: new Date(now.getTime() + delay) } })
      result.failed++
    }
  }
  const period = await nextPeriod(db, now)
  if (!period || period.status !== 'OPEN' || Date.now() >= deadline) return result
  const candidates = await readFrameSalaryEligibleCounts(db, { ...period, afterCreatorId: period.cursorCreatorId, limit })
  let cursorCreatorId = period.cursorCreatorId
  for (const row of candidates) {
    if (Date.now() >= deadline) return result
    const input = { ...row, weekStart: period.weekStart }
    let failure: SalaryFailure | null = null
    try { await paySalary(db, now, input, period.Policy) }
    catch (error) { failure = salaryFailure(error, row.eligibleProjectCount) }
    // If the process dies after credit but before advancing, the same row is replayed idempotently.
    // An unsuccessful row and its cursor share a transaction so it can never be silently dropped.
    const moved = await db.$transaction(async tx => {
      const changed = await tx.frameCreatorSalaryPeriod.updateMany({ where: { weekStart: period.weekStart, cursorCreatorId, status: 'OPEN' },
        data: { cursorCreatorId: row.creatorId } })
      if (!changed.count) return false
      if (failure) await tx.frameCreatorSalaryRetry.upsert({
        where: { weekStart_creatorId: { weekStart: period.weekStart, creatorId: row.creatorId } },
        create: { weekStart: period.weekStart, creatorId: row.creatorId, eligibleProjectCount: failure.eligibleProjectCount,
          lastError: failure.code, nextAttemptAt: new Date(now.getTime() + 10 * MINUTE) },
        update: {},
      })
      return true
    })
    if (!moved) return result
    cursorCreatorId = row.creatorId
    result.scanned++
    if (failure) result.failed++
    else result.settled++
  }
  if (candidates.length < limit) await db.frameCreatorSalaryPeriod.updateMany({ where: { weekStart: period.weekStart, cursorCreatorId, status: 'OPEN' },
    data: { status: 'SCANNED', scannedAt: now } })
  return result
}
