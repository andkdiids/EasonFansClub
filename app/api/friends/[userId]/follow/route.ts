import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/security'
import { followUser, unfollowUser } from '@/lib/friends'

type RouteContext = { params: Promise<{ userId: string }> }

/**
 * 双向关注好友机制：关注不再要求已是好友，也无需对方审核。
 * 对方已关注自己时自动建立好友关系（派生 Friendship + 系统消息 + 通知）。
 */
export async function POST(_request: Request, context: RouteContext) {
  const guard = await requireUser()
  if (!guard.user) return guard.response
  const viewer = guard.user

  const { userId } = await context.params
  if (!userId) {
    return NextResponse.json({ ok: false, message: '用户不存在或不可用' }, { status: 400 })
  }

  const result = await followUser({ id: viewer.id, nickname: viewer.nickname }, userId)
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}

export async function DELETE(_request: Request, context: RouteContext) {
  const guard = await requireUser()
  if (!guard.user) return guard.response
  const viewer = guard.user

  const { userId } = await context.params
  if (!userId) {
    return NextResponse.json({ ok: false, message: '用户不存在或不可用' }, { status: 400 })
  }

  const result = await unfollowUser(viewer.id, userId)
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}
