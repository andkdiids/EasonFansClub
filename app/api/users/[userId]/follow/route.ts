import { NextResponse } from 'next/server'
import { followUser, unfollowUser } from '@/lib/friends'
import { triggerBadgeEvaluation } from '@/lib/badge-rule-engine'
import { requireRequestUser } from '@/lib/security'

type RouteContext = { params: Promise<{ userId: string }> }

/**
 * FRIEND_RELATION_V3：旧主页关注接口保留路径，但关系写入统一走 lib/friends，
 * 同时维护 FriendFollow（权威）与 Follow（兼容投影），避免双轨状态不一致。
 */
export async function POST(request: Request, context: RouteContext) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const { userId } = await context.params
  const result = await followUser({ id: guard.user.id, nickname: guard.user.nickname }, userId)
  if (result.status === 200 && result.body.friendshipCreated) {
    triggerBadgeEvaluation(userId, 'FOLLOW_CREATED', null)
  }
  return NextResponse.json(result.body, { status: result.status })
}

export async function DELETE(request: Request, context: RouteContext) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const { userId } = await context.params
  const result = await unfollowUser(guard.user.id, userId)
  return NextResponse.json(result.body, { status: result.status })
}
