import type { Prisma, PrismaClient } from '@prisma/client'
import { completedFrameRevenueWeek } from './avatar-frame-market-rules'
import { firstCoveredFrameSalaryWeek } from './avatar-frame-creator-salary-eligibility'
import { frameCreatorWeeklySalary } from './avatar-frame-creator-revenue-v2'

type Numeric = Prisma.Decimal | bigint | number | string

/** The indivisible point belongs to the month whose accrued units cross the threshold.
 * Carry can start in an older month. A payout is never counted fully in two months.
 */
export function frameCommissionPaidForMonth({
  carryBefore, earlierUnits, monthUnits, allUnits, ledgerPoints,
}: { carryBefore: bigint; earlierUnits: bigint; monthUnits: bigint; allUnits: bigint; ledgerPoints: bigint }) {
  const divisor = BigInt(1000)
  if ([carryBefore, earlierUnits, monthUnits, allUnits, ledgerPoints].some(v => v < BigInt(0)) ||
      carryBefore >= divisor || earlierUnits + monthUnits > allUnits ||
      (carryBefore + allUnits) / divisor !== ledgerPoints) throw new Error('FRAME_CREATOR_SETTLEMENT_LEDGER_MISMATCH')
  return (carryBefore + earlierUnits + monthUnits) / divisor - (carryBefore + earlierUnits) / divisor
}


export async function readFrameCreatorRevenueActual(db: PrismaClient, creatorId: string, month: string, now: Date) {
  const monthStart = new Date(month + '-01T00:00:00+08:00')
  const [year, monthNumber] = month.split('-').map(Number)
  const monthEnd = new Date(Date.UTC(year, monthNumber, 1) - 8 * 3_600_000)
  const weekLookback = new Date(monthStart.getTime() - 7 * 86_400_000)
  const weekStart = completedFrameRevenueWeek(now).end
  const [settlements, salaryMonth, salaryLifetime, salaryRows, eligibleWorks, rule, tracking] = await Promise.all([
    db.$queryRaw<Array<{ carryBefore: bigint; earlierUnits: Numeric; monthUnits: Numeric; allUnits: Numeric; paidPoints: number; ledgerPoints: number | null }>>`
      SELECT r.carryBefore, r.paidPoints, ledger.points AS ledgerPoints,
        SUM(CASE WHEN m.month<${month} THEN e.effectiveUnits ELSE 0 END) AS earlierUnits,
        SUM(CASE WHEN m.month=${month} THEN e.effectiveUnits ELSE 0 END) AS monthUnits, SUM(e.effectiveUnits) AS allUnits
      FROM FrameRevenueSettlement r
      JOIN FrameRevenueEntry e ON e.settlementId=r.id
      JOIN FrameRevenueMonth m ON m.id=e.monthId AND m.creatorId=r.creatorId
      LEFT JOIN PointLog ledger ON ledger.id=r.pointLogId AND ledger.userId=r.creatorId AND ledger.businessKey=CONCAT('avatar-frame-settlement:',r.id)
      WHERE r.creatorId=${creatorId} AND r.status='COMPLETED' AND r.weekStart>=${weekLookback} AND r.weekStart<${monthEnd}
      GROUP BY r.id, r.carryBefore, r.paidPoints, ledger.points
      HAVING SUM(CASE WHEN m.month=${month} THEN 1 ELSE 0 END)>0
    `,
    db.frameCreatorWeeklySalary.aggregate({ where: { creatorId, Month: { month }, pointLogId: { not: null } }, _sum: { paidPoints: true } }),
    db.frameCreatorWeeklySalary.aggregate({ where: { creatorId, pointLogId: { not: null } }, _sum: { paidPoints: true } }),
    db.frameCreatorWeeklySalary.findMany({ where: { creatorId, Month: { month } }, orderBy: { weekStart: 'desc' }, take: 12,
      select: { id: true, weekStart: true, weekEnd: true, eligibleProjectCount: true, theoreticalPoints: true, paidPoints: true, excludedPoints: true, settledAt: true, pointLogId: true } }),
    db.$queryRaw<Array<{ total: bigint }>>`
      SELECT COUNT(*) AS total FROM FrameMarketProduct p JOIN AvatarFrame f ON f.id=p.avatarFrameId
      JOIN FrameSubmission s ON s.id=p.activeSubmissionId AND s.projectId=p.projectId AND s.creatorId=p.creatorId
      JOIN StudioProject project ON project.id=p.projectId AND project.userId=p.creatorId AND project.toolSlug='avatar-frame'
      WHERE p.creatorId=${creatorId} AND s.status='APPROVED' AND f.status='ACTIVE' AND p.violationDisabled=FALSE
        AND NOT EXISTS (
          SELECT 1 FROM FrameSalaryEligibilityEvent e WHERE e.projectId=p.projectId AND e.invalidDuplicate=TRUE
          AND NOT EXISTS (SELECT 1 FROM FrameSalaryEligibilityEvent n WHERE n.projectId=e.projectId AND n.id>e.id)
        )
    `,
    db.frameCreatorSalaryPolicy.findFirst({ where: { effectiveWeekStart: { lte: weekStart }, createdAt: { lt: weekStart } },
      orderBy: [{ effectiveWeekStart: 'desc' }, { version: 'desc' }] }),
    db.frameSalaryEligibilityTracking.findUnique({ where: { id: 1 } }),
  ])
  let commissionPaid = BigInt(0)
  for (const row of settlements) {
    if (row.paidPoints !== (row.ledgerPoints ?? 0)) throw new Error('FRAME_CREATOR_SETTLEMENT_LEDGER_MISMATCH')
    commissionPaid += frameCommissionPaidForMonth({ carryBefore: row.carryBefore, earlierUnits: BigInt(String(row.earlierUnits)),
      monthUnits: BigInt(String(row.monthUnits)), allUnits: BigInt(String(row.allUnits)), ledgerPoints: BigInt(row.paidPoints) })
  }
  const salaryPaid = salaryMonth._sum.paidPoints ?? 0
  const count = Number(eligibleWorks[0]?.total ?? BigInt(0))
  const active = Boolean(rule?.enabled && tracking?.coveredFrom && weekStart >= firstCoveredFrameSalaryWeek(tracking.coveredFrom) &&
    process.env.FRAME_CREATOR_WEEKLY_SALARY_V2 === '1')
  const tiers = rule ? [[rule.tier1Count, rule.tier1Points], [rule.tier2Count, rule.tier2Points], [rule.tier3Count, rule.tier3Points]] as const : undefined
  const tierPoints = Number(frameCreatorWeeklySalary(count, BigInt(0), BigInt(0), tiers).theoreticalPoints)
  const next = (tiers ?? [[1, 27], [3, 74], [7, 127]]).find(([min]) => count < min)
  return { monthPaid: String(commissionPaid + BigInt(salaryPaid)), monthCommissionPaid: String(commissionPaid), monthSalaryPaid: salaryPaid,
    lifetimeSalaryPaid: salaryLifetime._sum.paidPoints ?? 0, validWorks: count, weeklySalaryActive: active, weeklySalaryTierPoints: tierPoints,
    nextTier: next ? { additionalWorks: next[0] - count, points: next[1] } : null,
    nextPayoutAt: active && rule ? new Date(weekStart.getTime() + 7 * 86_400_000 + rule.payoutMinute * 60_000).toISOString() : null,
    salaryRows: salaryRows.map(row => ({ ...row, weekStart: row.weekStart.toISOString(), weekEnd: row.weekEnd.toISOString(), settledAt: row.settledAt.toISOString() })),
  }
}
