import { Prisma } from '@prisma/client'
import { annualMemoirPlatforms } from '@/lib/annual-memoir-platforms'
import { hasValidActivityParticipation } from '@/lib/activity-participation'
import { bestFrameCheckinStreak, evaluateOfficialFrameOffer, frameDayKey, type OfficialFrameOffer } from '@/lib/official-frame-offer'

type FrameEvidenceDb = Pick<Prisma.TransactionClient,
  'checkIn' | 'entertainmentDailyDraw' | 'growthTaskCompletion' | 'pointLog' |
  'userBadge' | 'activityRegistration' | 'annualMemoirSnapshot' | '$queryRaw'>

export async function readOfficialFrameProgress(db: FrameEvidenceDb, userId: string, offer: OfficialFrameOffer, now: Date) {
  const from = offer.eligibility.from ? new Date(offer.eligibility.from) : undefined
  const until = offer.eligibility.until ? new Date(offer.eligibility.until) : undefined
  const within = { gte: from, lt: until, lte: now }
  const inWindow = (at: Date | null | undefined) => !!at && at <= now && (!from || at >= from) && (!until || at < until)
  return evaluateOfficialFrameOffer(offer, async rule => {
    switch (rule.kind) {
      case 'CHECKIN_DATE':
        return db.checkIn.count({ where: { userId, checkinDateKey: rule.date, type: 'NORMAL', createdAt: within } })
      case 'CHECKIN_TOTAL':
        return db.checkIn.count({ where: { userId, createdAt: within } })
      case 'CHECKIN_STREAK': {
        const rows = await db.checkIn.findMany({ where: { userId, createdAt: within }, select: { checkinDateKey: true } })
        return bestFrameCheckinStreak(rows.map(row => row.checkinDateKey))
      }
      case 'PRESCRIPTION':
        return db.entertainmentDailyDraw.count({ where: { userId, createdAt: within } })
      case 'POST':
        // This completion is recorded for every publish that qualifies, even after points cap.
        return db.growthTaskCompletion.count({ where: { userId, taskCode: 'PUBLISH_POST_ACTIVE', completedAt: within } })
      case 'COMMENT':
        // The existing community rewards ledger is the authority for eligible replies.
        return db.pointLog.count({ where: { userId, action: 'COMMENT_POST', points: { gt: 0 }, createdAt: within } })
      case 'GAME':
        return db.growthTaskCompletion.count({
          where: { userId, taskCode: 'DAILY_GAME', sourceEventId: { startsWith: rule.game + ':' }, completedAt: within },
        })
      case 'BADGE':
        return db.userBadge.count({ where: { userId, badgeId: rule.id, grantedAt: within, revokedAt: null } })
      case 'ACTIVITY': {
        const row = await db.activityRegistration.findFirst({
          where: { activityId: rule.id, userId }, orderBy: { registrationAttempt: 'desc' },
          select: {
            status: true, checkedInAt: true, verifiedAt: true, checkInSource: true,
            Activity: { select: { endsAt: true, verificationMode: true, status: true } },
          },
        })
        if (!row) return 0
        const activity = row.Activity
        const completedAt = activity.verificationMode === 'NONE' ? activity.endsAt : row.checkedInAt || row.verifiedAt
        return inWindow(completedAt) && hasValidActivityParticipation(row, activity.endsAt, now, activity.verificationMode, activity.status) ? 1 : 0
      }
      case 'ANNUAL_MEMOIR_SHARE_APPROVED': {
        const rows = await db.$queryRaw<Array<{ eligible: number | bigint }>>`
          SELECT 1 AS eligible FROM TopicActivitySubmission s
          JOIN Activity a ON a.id=s.activityId
          JOIN AnnualMemoirConfig m ON m.activityId=a.id AND m.enabled=TRUE AND m.publishedYear=m.year
          JOIN TopicActivityRewardEntry e ON e.id=s.rewardEntryId AND e.activityId=a.id
          JOIN Reply c ON c.id=s.commentId AND c.postId=a.activityPostId AND c.authorId=s.userId
          JOIN User u ON u.id=s.userId AND u.status='ACTIVE' AND u.isDeleted=FALSE
          WHERE a.id=${rule.id} AND a.type='TOPIC_ACTIVITY' AND a.status='PUBLISHED' AND s.userId=${userId}
            AND s.status='APPROVED' AND s.commentDeletedAt IS NULL AND c.isDeleted=FALSE AND c.parentId IS NULL
            AND (a.startsAt IS NULL OR s.submittedAt>=a.startsAt) AND (a.endsAt IS NULL OR s.submittedAt<=a.endsAt)
            AND e.platformKey IN (${Prisma.join(annualMemoirPlatforms.map(([key]) => key))})
            AND s.reviewedAt<=${now}
            ${from ? Prisma.sql`AND s.reviewedAt>=${from}` : Prisma.empty}
            ${until ? Prisma.sql`AND s.reviewedAt<${until}` : Prisma.empty}
          LIMIT 1
        `
        return rows.length ? 1 : 0
      }
      case 'MEMOIR':
        // Snapshot creation is the existing completed annual-report generation event.
        return db.annualMemoirSnapshot.count({ where: { userId, year: rule.year, createdAt: within } })
      case 'DAILY_ALL_TASKS': {
        const [checkins, prescriptions, games, comments] = await Promise.all([
          db.checkIn.findMany({ where: { userId, createdAt: within }, select: { checkinDateKey: true } }),
          db.entertainmentDailyDraw.findMany({ where: { userId, createdAt: within }, select: { dateKey: true } }),
          db.growthTaskCompletion.findMany({ where: { userId, taskCode: 'DAILY_GAME', completedAt: within }, select: { periodKey: true } }),
          db.pointLog.findMany({ where: { userId, action: 'COMMENT_POST', points: { gt: 0 }, createdAt: within }, select: { dateKey: true, createdAt: true } }),
        ])
        const rx = new Set(prescriptions.map(row => row.dateKey))
        const game = new Set(games.map(row => row.periodKey))
        const comment = new Set(comments.map(row => row.dateKey || frameDayKey(row.createdAt)))
        return checkins.filter(row => rx.has(row.checkinDateKey) && game.has(row.checkinDateKey) && comment.has(row.checkinDateKey)).length
      }
    }
  })
}
