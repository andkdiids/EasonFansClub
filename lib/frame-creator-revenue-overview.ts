import type { Prisma, PrismaClient } from '@prisma/client'
import { completedFrameRevenueWeek, frameRevenueMonth } from './avatar-frame-market-rules'
import { firstCoveredFrameSalaryWeek } from './avatar-frame-creator-salary-eligibility'

type SqlAmount = Prisma.Decimal | bigint | number | string | null
const DAY=86_400_000
const amount=(value:SqlAmount|undefined)=>BigInt(String(value??0))
const tally=(value:SqlAmount|undefined)=>Number(value??0)

export async function creatorRevenueOverview(db: PrismaClient, now=new Date(), enabled=process.env.FRAME_CREATOR_WEEKLY_SALARY_V2==='1') {
 const month=frameRevenueMonth(now),[year,monthNo]=month.split('-').map(Number),weekStart=completedFrameRevenueWeek(now).end
 const monthStart=new Date(Date.UTC(year,monthNo-1,1)-8*3_600_000),monthEnd=new Date(Date.UTC(year,monthNo,1)-8*3_600_000)
 const lookback=new Date(monthStart.getTime()-7*DAY),forecastMonth=frameRevenueMonth(new Date(weekStart.getTime()+7*DAY))
 const [coverage,policy,capRule,salaryReport,commissionReport,cappedCount,retryCount]=await Promise.all([
  db.frameSalaryEligibilityTracking.findUnique({where:{id:1},select:{coveredFrom:true}}),
  db.frameCreatorSalaryPolicy.findFirst({where:{effectiveWeekStart:{lte:weekStart},createdAt:{lt:weekStart}},orderBy:[{effectiveWeekStart:'desc'},{version:'desc'}]}),
  db.frameMarketRule.findFirst({where:{capEffectiveMonth:{lte:forecastMonth},effectiveAt:{lte:now}},orderBy:[{capEffectiveMonth:'desc'},{effectiveAt:'desc'},{version:'desc'}],select:{monthlyCapUnits:true}}),
  db.$queryRaw<Array<{monthly:SqlAmount;weekly:SqlAmount;reconcile:SqlAmount}>>`
   SELECT
    SUM(CASE WHEN verified AND sameMonth THEN paidPoints ELSE 0 END) AS monthly,
    SUM(CASE WHEN verified AND thisWeek THEN paidPoints ELSE 0 END) AS weekly,
    SUM(CASE WHEN verified THEN 0 ELSE 1 END) AS reconcile
   FROM (
    SELECT s.paidPoints,m.month=${month} AS sameMonth,(s.settledAt>=${weekStart} AND s.settledAt<=${now}) AS thisWeek,
     (l.id IS NOT NULL AND l.points=s.paidPoints AND l.userId=s.creatorId AND l.businessKey=CONCAT('avatar-frame-salary:',s.id)) AS verified
    FROM FrameCreatorWeeklySalary s JOIN FrameRevenueMonth m ON m.id=s.monthId LEFT JOIN PointLog l ON l.id=s.pointLogId
    WHERE s.paidPoints>0 AND (m.month=${month} OR (s.settledAt>=${weekStart} AND s.settledAt<=${now}))
   ) AS salaryReceipts
  `,
  db.$queryRaw<Array<{paid:SqlAmount;reconcile:SqlAmount}>>`
   SELECT
    SUM(CASE WHEN proof AND FLOOR((carryBefore+allUnits)/1000)=paidPoints
     THEN FLOOR((carryBefore+earlierUnits+monthUnits)/1000)-FLOOR((carryBefore+earlierUnits)/1000) ELSE 0 END) AS paid,
    SUM(CASE WHEN proof AND FLOOR((carryBefore+allUnits)/1000)=paidPoints THEN 0 ELSE 1 END) AS reconcile
   FROM (
    SELECT r.carryBefore,r.paidPoints,
     (r.paidPoints=0 AND r.pointLogId IS NULL OR (l.id IS NOT NULL AND l.points=r.paidPoints
      AND l.userId=r.creatorId AND l.businessKey=CONCAT('avatar-frame-settlement:',r.id))) AS proof,
     SUM(CASE WHEN m.month<${month} THEN e.effectiveUnits ELSE 0 END) AS earlierUnits,
     SUM(CASE WHEN m.month=${month} THEN e.effectiveUnits ELSE 0 END) AS monthUnits,
     SUM(e.effectiveUnits) AS allUnits
    FROM FrameRevenueSettlement r JOIN FrameRevenueEntry e ON e.settlementId=r.id
    JOIN FrameRevenueMonth m ON m.id=e.monthId AND m.creatorId=r.creatorId LEFT JOIN PointLog l ON l.id=r.pointLogId
    WHERE r.status='COMPLETED' AND r.weekStart>=${lookback} AND r.weekStart<${monthEnd}
    GROUP BY r.id,r.carryBefore,r.paidPoints,r.pointLogId,r.creatorId,l.id,l.points,l.userId,l.businessKey
    HAVING SUM(CASE WHEN m.month=${month} THEN 1 ELSE 0 END)>0
   ) AS commissionReceipts
  `,
  db.$queryRaw<Array<{count:bigint}>>`SELECT COUNT(*) AS count FROM FrameRevenueMonth WHERE month=${month} AND effectiveUnits>=capUnits`,
  db.frameCreatorSalaryRetry.count(),
 ])
 const active=Boolean(enabled&&policy?.enabled&&coverage?.coveredFrom&&weekStart>=firstCoveredFrameSalaryWeek(coverage.coveredFrom))
 const t1=policy?.tier1Count??1,t2=policy?.tier2Count??3,t3=policy?.tier3Count??7
 const p1=policy?.tier1Points??27,p2=policy?.tier2Points??74,p3=policy?.tier3Points??127
 const capUnits=capRule?.monthlyCapUnits??BigInt(1874000)
 // Constant-result aggregate. No per-creator scans or application-side enumeration.
 const [population]=await db.$queryRaw<Array<{activeCreators:bigint;zeroTier:SqlAmount;tier1:SqlAmount;tier2:SqlAmount;tier3:SqlAmount;projection:SqlAmount}>>`
  WITH validCounts AS (
   SELECT p.creatorId,COUNT(*) AS workCount FROM FrameMarketProduct p
   JOIN User u ON u.id=p.creatorId AND u.isDeleted=FALSE AND u.status='ACTIVE'
   JOIN AvatarFrame f ON f.id=p.avatarFrameId AND f.status='ACTIVE'
   JOIN FrameSubmission s ON s.id=p.activeSubmissionId AND s.projectId=p.projectId AND s.creatorId=p.creatorId AND s.status='APPROVED'
   JOIN StudioProject project ON project.id=p.projectId AND project.userId=p.creatorId AND project.toolSlug='avatar-frame'
   WHERE p.violationDisabled=FALSE AND NOT EXISTS (
    SELECT 1 FROM FrameSalaryEligibilityEvent e WHERE e.projectId=p.projectId AND e.invalidDuplicate=TRUE
     AND NOT EXISTS (SELECT 1 FROM FrameSalaryEligibilityEvent n WHERE n.projectId=e.projectId AND n.id>e.id)
   )
   GROUP BY p.creatorId
  )
  SELECT COUNT(*) AS activeCreators,
   SUM(CASE WHEN v.workCount<${t1} THEN 1 ELSE 0 END) AS zeroTier,
   SUM(CASE WHEN v.workCount>=${t1} AND v.workCount<${t2} THEN 1 ELSE 0 END) AS tier1,
   SUM(CASE WHEN v.workCount>=${t2} AND v.workCount<${t3} THEN 1 ELSE 0 END) AS tier2,
   SUM(CASE WHEN v.workCount>=${t3} THEN 1 ELSE 0 END) AS tier3,
   SUM(LEAST(CASE WHEN v.workCount>=${t3} THEN ${p3} WHEN v.workCount>=${t2} THEN ${p2}
    WHEN v.workCount>=${t1} THEN ${p1} ELSE 0 END,
    FLOOR(GREATEST(0,COALESCE(m.capUnits,${capUnits})-COALESCE(m.effectiveUnits,0))/1000))) AS projection
  FROM validCounts v LEFT JOIN FrameRevenueMonth m ON m.creatorId=v.creatorId AND m.month=${forecastMonth}
 `
 const salary=salaryReport[0],commission=commissionReport[0]
 return {month,weekStart:weekStart.toISOString(),forecastMonth,active,
  creatorCount:tally(population?.activeCreators),zeroTier:tally(population?.zeroTier),
  tiers:[{threshold:t1,points:p1,count:tally(population?.tier1)},{threshold:t2,points:p2,count:tally(population?.tier2)},{threshold:t3,points:p3,count:tally(population?.tier3)}],
  expectedWeeklySalary:active?String(amount(population?.projection)):null,
  actualWeeklySalary:String(amount(salary?.weekly)),monthSalaryPaid:String(amount(salary?.monthly)),monthCommissionPaid:String(amount(commission?.paid)),
  monthTotalPaid:String(amount(salary?.monthly)+amount(commission?.paid)),cappedCount:tally(cappedCount[0]?.count),retryCount,
  reconcileCount:tally(salary?.reconcile)+tally(commission?.reconcile)}
}
