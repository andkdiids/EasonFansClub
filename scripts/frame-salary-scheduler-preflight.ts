import { constants, closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import type { FrameCreatorSalaryPolicy, PrismaClient } from '@prisma/client'
import { firstCoveredFrameSalaryWeek } from '../lib/avatar-frame-creator-salary-eligibility'

const WEEK_MS = 7 * 86_400_000
const CLOCK_MARGIN = 2 * 60_000
const CRON_MAX_AGE = 25 * 60_000
const CRON_HEAD = '# BEGIN ECFC FRAME MARKET'
const CRON_TAIL = '# END ECFC FRAME MARKET'
const CRON_RE = /^\*\/10 \* \* \* \* cd \/home\/apps\/easonfansclub\/current && \/usr\/bin\/flock -n \/home\/apps\/easonfansclub\/shared\/frame-market-jobs\.lock (\/[a-zA-Z0-9_./-]+) scripts\/run-frame-market-jobs\.mjs >> \/home\/apps\/easonfansclub\/shared\/frame-market-jobs\.log 2>&1$/

export function verifyFrameSalaryCronEvidence(crontab: string, logTail: string, releaseAt: Date, now: Date) {
  const lines = crontab.split(/\r?\n/)
  const starts = lines.flatMap((line, i) => line === CRON_HEAD ? [i] : [])
  const ends = lines.flatMap((line, i) => line === CRON_TAIL ? [i] : [])
  const scheduled = lines.flatMap((line, i) => !line.trimStart().startsWith('#') && line.includes('run-frame-market-jobs.mjs') ? [i] : [])
  if (starts.length !== 1 || ends.length !== 1 || scheduled.length !== 1 || starts[0] >= scheduled[0] || scheduled[0] >= ends[0]) {
    throw new Error('FRAME_SALARY_CRON_UNVERIFIED')
  }
  const script = CRON_RE.exec(lines[scheduled[0]])
  if (!script) throw new Error('FRAME_SALARY_CRON_UNVERIFIED')
  const last = logTail.split(/\r?\n/).filter(line => / frame-creator-revenue=/.test(line)).at(-1) ?? ''
  const receipt = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z) frame-creator-revenue=PASS$/.exec(last)
  const at = new Date(receipt?.[1] ?? NaN)
  if (!Number.isFinite(at.getTime()) || at < releaseAt || at > now || now.getTime() - at.getTime() > CRON_MAX_AGE) {
    throw new Error('FRAME_SALARY_CRON_RECEIPT_UNVERIFIED')
  }
  return { nodePath: script[1], lastPass: at }
}

const baselineTiers = {
  tier1Count: 1, tier1Points: 27, tier2Count: 3, tier2Points: 74, tier3Count: 7, tier3Points: 127, payoutMinute: 10,
} as const

export function verifyFrameSalarySchedulerPolicy(input: {
  now: Date; coveredFrom: Date; firstEnabled: FrameCreatorSalaryPolicy | null; latest: FrameCreatorSalaryPolicy | null;
  expectedWeek: Date; expectedVersion: number; hasHistoricalPayroll: boolean; auditRecord: unknown;
}) {
  const { latest, firstEnabled, expectedWeek, coveredFrom, now, auditRecord } = input
  if (input.hasHistoricalPayroll) throw new Error('FRAME_SALARY_PAYROLL_HISTORY_PRESENT')
  if (!latest?.enabled || latest.id !== firstEnabled?.id || latest.version !== input.expectedVersion ||
      latest.effectiveWeekStart.getTime() !== expectedWeek.getTime() ||
      expectedWeek.getTime() !== firstCoveredFrameSalaryWeek(expectedWeek).getTime() ||
      expectedWeek < firstCoveredFrameSalaryWeek(coveredFrom) ||
      expectedWeek.getTime() - now.getTime() <= CLOCK_MARGIN || latest.createdAt >= expectedWeek ||
      Object.entries(baselineTiers).some(([key, value]) => latest[key as keyof typeof baselineTiers] !== value)) {
    throw new Error('FRAME_SALARY_EXACT_FUTURE_POLICY_UNVERIFIED')
  }
  if (!auditRecord || typeof auditRecord !== 'object' || !('after' in auditRecord) ||
      !auditRecord.after || typeof auditRecord.after !== 'object') throw new Error('FRAME_SALARY_POLICY_AUDIT_UNVERIFIED')
  const saved = auditRecord.after as Record<string, unknown>
  const expected = { ...latest, effectiveWeekStart: latest.effectiveWeekStart.toISOString(), createdAt: latest.createdAt.toISOString() }
  if (Object.entries(expected).some(([key, value]) => saved[key] !== value)) {
    throw new Error('FRAME_SALARY_POLICY_AUDIT_UNVERIFIED')
  }
  return { policyVersion: latest.version, effectiveWeekStart: expectedWeek,
    coveredFrom, firstDueAt: new Date(expectedWeek.getTime() + WEEK_MS + latest.payoutMinute * 60_000),
    tiers: baselineTiers, historicalPayrollPresent: false, workerMustRemainOff: true }
}

export async function previewFrameSalaryScheduler(db: PrismaClient, expectedWeek: Date, expectedVersion: number) {
  const starting = await db.$transaction(async tx => {
    const [marker, latest, firstEnabled, period, salary, orphan] = await Promise.all([
      tx.frameSalaryEligibilityTracking.findUnique({ where: { id: 1 } }),
      tx.frameCreatorSalaryPolicy.findFirst({ orderBy: { version: 'desc' } }),
      tx.frameCreatorSalaryPolicy.findFirst({ where: { enabled: true }, orderBy: [{ effectiveWeekStart: 'asc' }, { version: 'desc' }] }),
      tx.frameCreatorSalaryPeriod.findFirst({ select: { weekStart: true } }),
      tx.frameCreatorWeeklySalary.findFirst({ select: { id: true } }),
      tx.pointLog.findFirst({ where: { businessKey: { startsWith: 'avatar-frame-salary:' } }, select: { id: true } }),
    ])
    const [{ now }] = await tx.$queryRaw<Array<{ now: Date }>>`SELECT UTC_TIMESTAMP(3) AS now`
    if (!marker?.coveredFrom || marker.coveredFrom > now) throw new Error('FRAME_SALARY_BASELINE_UNVERIFIED')
    const logs = latest ? await tx.adminActionLog.findMany({ where: {
      action: 'FRAME_CREATOR_SALARY_POLICY_CREATED', adminId: latest.createdById, targetUserId: latest.createdById,
      createdAt: { gte: latest.createdAt }, detail: { path: '$.after.id', equals: latest.id },
    }, take: 2, select: { detail: true } }) : []
    const readiness = verifyFrameSalarySchedulerPolicy({ now, coveredFrom: marker.coveredFrom, firstEnabled, latest,
      expectedWeek, expectedVersion, hasHistoricalPayroll: Boolean(period || salary || orphan),
      auditRecord: logs.length === 1 ? logs[0].detail : null })
    return { readiness, now }
  }, { isolationLevel: 'RepeatableRead', maxWait: 5_000, timeout: 12_000 })

  let receipt
  try {
    const crontab = execFileSync('crontab', ['-l'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5_000, maxBuffer: 131_072 })
    const file = openSync('/home/apps/easonfansclub/shared/frame-market-jobs.log', constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = fstatSync(file)
      if (!info.isFile() || !info.size) throw new Error()
      const bytes = Buffer.alloc(Math.min(info.size, 16_384))
      const used = readSync(file, bytes, 0, bytes.length, info.size - bytes.length)
      const release = lstatSync('.deployed-sha')
      if (!release.isFile() || release.isSymbolicLink()) throw new Error()
      receipt = verifyFrameSalaryCronEvidence(crontab, bytes.toString('utf8', 0, used), release.mtime, starting.now)
    } finally { closeSync(file) }
  } catch (error) {
    if (error instanceof Error && /^FRAME_SALARY_CRON_[A-Z_]+$/.test(error.message)) throw error
    throw new Error('FRAME_SALARY_CRON_UNVERIFIED')
  }
  return { ...starting.readiness, lastManagedCronPass: receipt.lastPass }
}
