import type { Prisma, PrismaClient } from '@prisma/client'

const TRACKER_ID = 1
const WEEK_MS = 7 * 86_400_000
const SHANGHAI_MS = 8 * 3_600_000

type EligibilityTracker = { coveredFrom: Date | null }

/** Acquired before changing an eligibility source. Sharing keeps normal writers concurrent. */
export async function lockFrameSalaryEligibilityWriter(tx: Prisma.TransactionClient) {
  const [row] = await tx.$queryRaw<EligibilityTracker[]>`SELECT coveredFrom FROM FrameSalaryEligibilityTracking WHERE id=${TRACKER_ID} FOR SHARE`
  if (!row) throw new Error('FRAME_SALARY_TRACKER_MISSING')
  return row.coveredFrom !== null
}

/**
 * Explicit activation only, after every frame publication/moderation writer is
 * running the event-writing version. No past dates are reconstructed.
 */
export async function initializeFrameSalaryEligibility(db: PrismaClient, expectedFirstWeek?: Date) {
  return db.$transaction(async tx => {
    const [row] = await tx.$queryRaw<EligibilityTracker[]>`SELECT coveredFrom FROM FrameSalaryEligibilityTracking WHERE id=${TRACKER_ID} FOR UPDATE`
    if (!row) throw new Error('FRAME_SALARY_TRACKER_MISSING')
    const [{ capturedAt: now }] = await tx.$queryRaw<Array<{ capturedAt: Date }>>`SELECT UTC_TIMESTAMP(3) AS capturedAt`
    if (row.coveredFrom) return { coveredFrom: row.coveredFrom, capturedAt: now, initialized: false, inserted: null }
    if (expectedFirstWeek && expectedFirstWeek.getTime() !== nextConfigurableFrameSalaryWeek(now, now).getTime()) {
      throw new Error('FRAME_SALARY_EXPECTED_WEEK_CHANGED')
    }
    await requireUninitializedSalaryHistory(tx)
    const inserted = await tx.$executeRaw`
      INSERT INTO FrameSalaryEligibilityEvent (projectId, creatorId, eligible, invalidDuplicate, effectiveAt)
      SELECT p.projectId, p.creatorId,
             (s.status='APPROVED' AND f.status='ACTIVE' AND NOT p.violationDisabled), FALSE, ${now}
      FROM FrameMarketProduct p
      JOIN StudioProject project ON project.id=p.projectId AND project.userId=p.creatorId AND project.toolSlug='avatar-frame'
      JOIN FrameSubmission s ON s.id=p.activeSubmissionId AND s.projectId=p.projectId AND s.creatorId=p.creatorId
      JOIN AvatarFrame f ON f.id=p.avatarFrameId
    `
    const changed = await tx.frameSalaryEligibilityTracking.updateMany({
      where: { id: TRACKER_ID, coveredFrom: null }, data: { coveredFrom: now },
    })
    if (changed.count !== 1) throw new Error('FRAME_SALARY_TRACKER_CHANGED')
    return { coveredFrom: now, capturedAt: now, initialized: true, inserted }
  }, { isolationLevel: 'ReadCommitted', maxWait: 15_000, timeout: 30_000 })
}

/** Called in a creator-serialized source transaction, after its source update. */
export async function recordFrameSalaryEligibility(
  tx: Prisma.TransactionClient, tracking: boolean, input: { projectId: string; creatorId: string; invalidDuplicate?: boolean },
) {
  if (!tracking) return
  const { projectId, creatorId } = input
  const [previous, product] = await Promise.all([
    tx.frameSalaryEligibilityEvent.findFirst({ where: { projectId }, orderBy: { id: 'desc' }, select: { creatorId: true, eligible: true, invalidDuplicate: true } }),
    tx.frameMarketProduct.findUnique({ where: { projectId }, select: {
      creatorId: true, violationDisabled: true, Project: { select: { userId: true, toolSlug: true } },
      AvatarFrame: { select: { status: true } }, ActiveSubmission: { select: { status: true, creatorId: true, projectId: true } },
    } }),
  ])
  if (previous && previous.creatorId !== creatorId) throw new Error('FRAME_SALARY_CREATOR_CHANGED')
  const invalidDuplicate = input.invalidDuplicate ?? previous?.invalidDuplicate ?? false
  const eligible = Boolean(product && product.creatorId === creatorId && product.Project.userId === creatorId &&
    product.Project.toolSlug === 'avatar-frame' && product.ActiveSubmission.creatorId === creatorId &&
    product.ActiveSubmission.projectId === projectId && product.ActiveSubmission.status === 'APPROVED' &&
    product.AvatarFrame.status === 'ACTIVE' && !product.violationDisabled && !invalidDuplicate)
  if (previous?.eligible === eligible && previous.invalidDuplicate === invalidDuplicate) return
  await tx.$executeRaw`INSERT INTO FrameSalaryEligibilityEvent (projectId, creatorId, eligible, invalidDuplicate, effectiveAt)
    VALUES (${projectId}, ${creatorId}, ${eligible}, ${invalidDuplicate}, UTC_TIMESTAMP(3))`
}

/** First full Beijing week for which the source timeline exists. */
export function firstCoveredFrameSalaryWeek(coveredFrom: Date) {
  const shifted = new Date(coveredFrom.getTime() + SHANGHAI_MS)
  if (!Number.isFinite(shifted.getTime())) throw new Error('INVALID_FRAME_SALARY_COVERAGE')
  const monday = Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()) -
    ((shifted.getUTCDay() + 6) % 7) * 86_400_000 - SHANGHAI_MS
  return new Date(coveredFrom.getTime() === monday ? monday : monday + WEEK_MS)
}

/** The next fully covered week which can still be configured prospectively. */
export function nextConfigurableFrameSalaryWeek(coveredFrom: Date, now: Date) {
  const nowBoundary = firstCoveredFrameSalaryWeek(now)
  const future = nowBoundary.getTime() > now.getTime() ? nowBoundary : new Date(nowBoundary.getTime() + WEEK_MS)
  return new Date(Math.max(firstCoveredFrameSalaryWeek(coveredFrom).getTime(), future.getTime()))
}

/** Read-only operator evidence. A drifted uninitialized history fails closed. */
export async function previewFrameSalaryEligibility(db: PrismaClient) {
  return db.$transaction(async tx => {
    const marker = await tx.frameSalaryEligibilityTracking.findUnique({ where: { id: TRACKER_ID } })
    if (!marker) throw new Error('FRAME_SALARY_TRACKER_MISSING')
    const [{ capturedAt }] = await tx.$queryRaw<Array<{ capturedAt: Date }>>`SELECT UTC_TIMESTAMP(3) AS capturedAt`
    if (!marker.coveredFrom) await requireUninitializedSalaryHistory(tx)
    const [{ eligibleWorks }] = await tx.$queryRaw<Array<{ eligibleWorks: bigint }>>`
      SELECT COUNT(*) AS eligibleWorks FROM FrameMarketProduct p
      JOIN StudioProject project ON project.id=p.projectId AND project.userId=p.creatorId AND project.toolSlug='avatar-frame'
      JOIN FrameSubmission s ON s.id=p.activeSubmissionId AND s.projectId=p.projectId AND s.creatorId=p.creatorId
      JOIN AvatarFrame f ON f.id=p.avatarFrameId
      WHERE s.status='APPROVED' AND f.status='ACTIVE' AND NOT p.violationDisabled
    `
    const firstConfigurableWeek = nextConfigurableFrameSalaryWeek(marker.coveredFrom ?? capturedAt, capturedAt)
    return { coveredFrom: marker.coveredFrom, capturedAt, firstConfigurableWeek, eligibleWorks: marker.coveredFrom ? null : Number(eligibleWorks) }
  }, { isolationLevel: 'RepeatableRead', maxWait: 5_000, timeout: 10_000 })
}

async function requireUninitializedSalaryHistory(tx: Prisma.TransactionClient) {
  const [events, periods, salaries] = await Promise.all([
    tx.frameSalaryEligibilityEvent.findFirst({ select: { id: true } }),
    tx.frameCreatorSalaryPeriod.findFirst({ select: { weekStart: true } }),
    tx.frameCreatorWeeklySalary.findFirst({ select: { id: true } }),
  ])
  if (events || periods || salaries) throw new Error('FRAME_SALARY_UNINITIALIZED_HISTORY')
}

export async function readFrameSalaryEligibleCounts(
  db: PrismaClient, input: { weekStart: Date; weekEnd: Date; afterCreatorId?: string; limit?: number },
) {
  const marker = await db.frameSalaryEligibilityTracking.findUnique({ where: { id: TRACKER_ID } })
  if (!marker?.coveredFrom) throw new Error('FRAME_SALARY_BASELINE_NOT_READY')
  const start = firstCoveredFrameSalaryWeek(input.weekStart)
  if (start.getTime() !== input.weekStart.getTime() || input.weekStart < firstCoveredFrameSalaryWeek(marker.coveredFrom) ||
      input.weekEnd.getTime() !== start.getTime() + WEEK_MS) throw new Error('FRAME_SALARY_WEEK_NOT_COVERED')
  const cursor = input.afterCreatorId ?? ''
  const limit = input.limit ?? 50
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('INVALID_FRAME_SALARY_BATCH')
  const rows = await db.$queryRaw<Array<{ creatorId: string; workCount: bigint }>>`
    SELECT e.creatorId, COUNT(*) AS workCount FROM FrameSalaryEligibilityEvent e
    WHERE e.creatorId>${cursor} AND e.eligible=TRUE AND e.effectiveAt<${input.weekEnd}
      AND NOT EXISTS (
        SELECT 1 FROM FrameSalaryEligibilityEvent n WHERE n.projectId=e.projectId AND n.id>e.id AND n.effectiveAt<${input.weekEnd}
      )
    GROUP BY e.creatorId ORDER BY e.creatorId LIMIT ${limit}
  `
  return rows.map(r => ({ creatorId: r.creatorId, eligibleProjectCount: Number(r.workCount) }))
}
