import { requireRequestAdmin, rejectInvalidRequestOrigin, enforceApiRateLimit } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { queueTopicActivityV2FailedReward } from '@/lib/topic-activity-v2'
import { readTopicV2Body, topicV2ErrorResponse, topicV2IdPattern, topicV2Json } from '@/lib/topic-activity-v2-http'

export const dynamic = 'force-dynamic'
type Context = { params: Promise<{ activityId: string }> }

export async function GET(request: Request, context: Context) {
  const guard = await requireRequestAdmin(request, 'activity_manage')
  if (!guard.user) return guard.response
  const { activityId } = await context.params
  const after = new URL(request.url).searchParams.get('after')
  if (!topicV2IdPattern.test(activityId) || (after !== null && !topicV2IdPattern.test(after))) return topicV2Json({ message: '活动或分页参数无效' }, 400)
  const rows = await prisma.topicActivityRewardGrant.findMany({
    where: { activityId, origin: { in: ['PLATFORM', 'FIXED', 'BADGE'] }, ...(after ? { id: { gt: after } } : {}) },
    orderBy: { id: 'asc' }, take: 51,
    select: { id: true, kind: true, origin: true, status: true, points: true, rewardSnapshot: true, grantedAt: true, updatedAt: true,
      User: { select: { uid: true } }, Badge: { select: { name: true } } },
  })
  return topicV2Json({ rewards: rows.slice(0, 50).map(({ rewardSnapshot, ...row }) => {
    const approval = rewardSnapshot && typeof rewardSnapshot === 'object' && !Array.isArray(rewardSnapshot) ? rewardSnapshot.approvalStatus : null
    return { ...row, status: row.origin === 'FIXED' && row.status === 'PENDING' && approval !== 'APPROVED' ? (approval === 'REJECTED' ? 'REJECTED' : 'REVIEW') : row.status }
  }), next: rows.length > 50 ? rows[49].id : null })
}

export async function POST(request: Request, context: Context) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const guard = await requireRequestAdmin(request, 'activity_manage')
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: 'admin:topic-activity-v2-reward-retry', user: { limit: 12, windowSeconds: 60 }, ip: { limit: 30, windowSeconds: 60 },
  })
  if (limited) return limited
  const { activityId } = await context.params
  const body = await readTopicV2Body(request)
  if (!topicV2IdPattern.test(activityId) || !body || typeof body.rewardId !== 'string' || !topicV2IdPattern.test(body.rewardId)) {
    return topicV2Json({ message: '奖励参数无效' }, 400)
  }
  try {
    return topicV2Json(await queueTopicActivityV2FailedReward({ activityId, rewardId: body.rewardId, actorId: guard.user.id }))
  } catch (error) { return topicV2ErrorResponse(error) }
}
