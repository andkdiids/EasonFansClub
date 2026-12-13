import type { Prisma } from '@prisma/client'
import { getMemoirAvailability } from '@/lib/annual-memoir-policy'
import { buildPublicPostWhere } from '@/lib/post-moderation'
import { prisma } from '@/lib/prisma'
import { collectBestGame, collectFirstMemoirPost, collectMemoirPeer, isFirstMemoirPostVisible, isMemoirMemoryVisible, isMemoirPeerVisible } from '@/lib/annual-memoir-moments'
import { collectMemoirBadges, visibleMemoirBadges } from '@/lib/annual-memoir-badge-data'
import { memoirIdentity } from '@/lib/annual-memoir-identity'
import { collectShunMemoir, type ShunMemoirStats } from '@/lib/annual-memoir-shun'

async function presentSnapshot(snapshot: Awaited<ReturnType<typeof prisma.annualMemoirSnapshot.findFirst>>) {
  if (!snapshot) return null
  const payload = snapshot.payload as unknown as MemoirReport & {
    communityMemory?: Parameters<typeof isMemoirMemoryVisible>[2] | null
  }
  const memory = payload.communityMemory
  const { firstPost, topPeer } = payload
  // 旧快照生成于顺大师篇章之前：按快照自己的统计区间惰性补齐，
  // 只读、幂等、只针对当前查看者，不重写历史快照，也不做全量重算。
  let shunMaster: ShunMemoirStats | undefined = payload.shunMaster
  if (shunMaster === undefined) {
    try {
      shunMaster = await collectShunMemoir(prisma, snapshot.userId, snapshot.statisticsStartAt, snapshot.statisticsEndAt)
    } catch {
      shunMaster = { taken: 0, received: 0, mostStolenFrom: null, mostStolenBy: null, unavailable: true }
    }
  }
  const [visible, badgeCollage, firstVisible, peerVisible] = await Promise.all([
    memory && isMemoirMemoryVisible(prisma, snapshot.userId, memory),
    visibleMemoirBadges(prisma, snapshot.userId, payload.badgeCollage ?? []),
    firstPost && isFirstMemoirPostVisible(prisma, snapshot.userId, firstPost),
    topPeer && isMemoirPeerVisible(prisma, snapshot.userId, topPeer),
  ])
  return { ...snapshot, payload: { ...payload, badgeCollage, featuredBadge: null, featuredBadgeDate: null,
    firstPost: firstPost && firstVisible ? { excerpt: firstPost.excerpt, date: firstPost.date } : firstPost === undefined ? undefined : null,
    topPeer: topPeer && peerVisible ? { nickname: topPeer.nickname, wall: topPeer.wall, comments: topPeer.comments } : null,
    communityMemory: memory && visible ? { kind: memory.kind, excerpt: memory.excerpt, date: memory.date } : null,
    shunMaster } }
}

export async function readMemoir(activityId: string, userId: string) {
  return presentSnapshot(await prisma.annualMemoirSnapshot.findFirst({ where: { activityId, userId } }))
}

async function collect(tx: Prisma.TransactionClient, userId: string, start: Date, end: Date) {
  const range = { gte: start, lt: end }
  const publicPost = buildPublicPostWhere(end)
  const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { uid: true, nickname: true, createdAt: true } })
  const formatter = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short' })
  const [checkIns, posts, replies, likesGiven, likesReceived, friends, followers, games, badges, badgeCollage, topicApprovals, topicRegistrations, attendance, firstPost, topPeer, bestGame, wantListen, duels, shunMaster] = await Promise.all([
    tx.checkIn.findMany({ where: { userId, checkDate: range }, select: { checkDate: true, exp: true } }),
    tx.post.findMany({ where: { ...publicPost, authorId: userId, publishedAt: range }, select: { publishedAt: true } }),
    tx.reply.findMany({ where: { authorId: userId, createdAt: range, isDeleted: false, moderationStatus: 'NORMAL', Post: publicPost }, select: { createdAt: true } }),
    tx.like.count({ where: { userId, createdAt: range, Post: publicPost } }),
    tx.like.count({ where: { createdAt: range, Post: { ...publicPost, authorId: userId } } }),
    tx.friendship.count({ where: { createdAt: range, OR: [{ userAId: userId }, { userBId: userId }] } }),
    tx.friendFollow.count({ where: { followedId: userId, createdAt: range } }),
    tx.guessSongSession.aggregate({ where: { userId, completedAt: range, status: 'COMPLETED', isValid: true }, _count: true, _max: { score: true } }),
    tx.userBadge.count({ where: { userId, obtainedAt: range, revokedAt: null } }),
    collectMemoirBadges(tx, userId, range),
    tx.topicActivityParticipation.findMany({
      where: { userId, firstApprovedAt: range, approvedSubmissionCount: { gt: 0 }, Activity: { type: 'TOPIC_ACTIVITY' } },
      select: { activityId: true },
    }),
    tx.activityRegistration.findMany({
      where: { userId, registeredAt: range, status: 'ACTIVE', cancelledAt: null, Activity: { type: 'TOPIC_ACTIVITY' } },
      select: { activityId: true },
    }),
    tx.activityRegistration.findMany({
      where: { userId, status: 'ACTIVE', cancelledAt: null, Activity: { type: 'OFFLINE' },
        OR: [{ verifiedAt: range, OR: [{ checkInSource: { in: ['MANUAL', 'QR'] } },
          { checkInSource: null, verificationMethod: { in: ['MANUAL', 'QR'] } }] },
          { checkedInAt: range, checkInSource: { in: ['MANUAL', 'QR'] } }] },
      select: { activityId: true },
    }),
    collectFirstMemoirPost(tx, userId, range, formatter),
    collectMemoirPeer(tx, userId, range),
    collectBestGame(tx, userId, range),
    tx.wantListenSession.count({ where: { userId, completedAt: range, status: 'COMPLETED', antiCheatStatus: 'CLEAN', excludedFromLeaderboard: false } }),
    tx.guessSongDuelPlayer.count({ where: { userId, suspicious: false, Match: { status: 'FINISHED', finishedAt: range, isSuspicious: false,
      finishReason: { in: ['SCORE_THRESHOLD', 'ALL_QUESTIONS', 'TIEBREAKER'] } } } }),
    // 与所有其它篇章共用同一个 [statisticsStartAt, statisticsEndAt)，
    // 不把顺大师统计单独延长到 12 月 31 日，也不补造上线前的数据。
    collectShunMemoir(tx, userId, start, end),
  ])
  const dates = [...checkIns.map((row) => row.checkDate), ...posts.flatMap((row) => row.publishedAt ? [row.publishedAt] : []), ...replies.map((row) => row.createdAt)]
  const days = [...new Set(dates.map((date) => formatter.format(date)))].sort()
  const checkInDays = [...new Set(checkIns.map((row) => formatter.format(row.checkDate)))].sort()
  let run = 0
  let longestCheckInRun = 0
  let previous = Number.NEGATIVE_INFINITY
  for (const day of checkInDays) {
    const current = Date.parse(day)
    run = current - previous === 86_400_000 ? run + 1 : 1
    longestCheckInRun = Math.max(longestCheckInRun, run)
    previous = current
  }
  const topics = new Set([...topicApprovals, ...topicRegistrations].map((row) => row.activityId)).size
  const offlineMeetups = new Set(attendance.map((row) => row.activityId)).size
  const title = memoirIdentity({ posts: posts.length, replies: replies.length, friends,
    interactions: (topPeer?.wall ?? 0) + (topPeer?.comments ?? 0), games: games._count + wantListen + duels,
    badges, activities: topics + offlineMeetups, activeDays: days.length })
  return {
    nickname: user.nickname, uid: user.uid, registered: formatter.format(user.createdAt),
    firstRecordedDay: days[0] ?? null, activeDays: days.length,
    checkIns: checkInDays.length, longestCheckInRun,
    checkInExperience: checkIns.reduce((sum, row) => sum + row.exp, 0),
    posts: posts.length, replies: replies.length, likesGiven, likesReceived, friends, followers,
    games: games._count, bestScore: games._max.score, badges, badgeCollage,
    firstPost, topPeer, bestGame,
    // Live leaderboard entries are mutable and do not record official settlements.
    monthlyFirsts: null, weeklyFirsts: null,
    topics, offlineMeetups, title, shunMaster,
    message: '等到葡萄成熟时，才发现这一年，原来已经这么甜。',
  }
}

export type MemoirReport = Awaited<ReturnType<typeof collect>>

export async function generateMemoir(activityId: string, userId: string) {
  const saved = await readMemoir(activityId, userId)
  if (saved) return saved
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Activity WHERE id = ${activityId} FOR UPDATE`
    await tx.$queryRaw`SELECT activityId FROM AnnualMemoirConfig WHERE activityId = ${activityId} FOR UPDATE`
    const config = await tx.annualMemoirConfig.findUnique({
      where: { activityId }, include: { activity: true },
    })
    if (!config) return null
    const existing = await tx.annualMemoirSnapshot.findUnique({ where: { userId_year_activityId: { userId, year: config.year, activityId } } })
    if (existing) return existing
    const now = new Date()
    const configuredAndPublished = config.enabled && config.publishedYear === config.year && config.activity.type === 'TOPIC_ACTIVITY' &&
      config.activity.status === 'PUBLISHED' && !!config.activity.coverUrl &&
      !!config.annualBadgeId && config.reservationPoints >= 0
    if (!getMemoirAvailability({ configuredAndPublished, schedule: config, now, hasSnapshot: false }).canGenerate) return null
    const payload = await collect(tx, userId, config.statisticsStartAt, config.statisticsEndAt)
    const snapshot = await tx.annualMemoirSnapshot.create({
      data: { activityId, userId, year: config.year, templateVersion: config.templateVersion,
        statisticsStartAt: config.statisticsStartAt, statisticsEndAt: config.statisticsEndAt,
        createdAt: now, payload },
    })
    if (!config.statisticsLockedAt) await tx.annualMemoirConfig.update({ where: { activityId }, data: { statisticsLockedAt: now } })
    return snapshot
  }, { timeout: 20_000 })
  if (result) {
    const { triggerOfficialAvatarFrames } = await import('@/lib/official-frame-event')
    await triggerOfficialAvatarFrames(userId, 'MEMOIR')
  }
  return presentSnapshot(result)
}
