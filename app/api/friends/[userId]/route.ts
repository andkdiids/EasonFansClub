import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { unfollowUser } from '@/lib/friends'

type RouteContext = { params: Promise<{ userId: string }> }

/**
 * 旧版「删除好友」接口的兼容层：双向关注机制下统一为「取消关注」。
 * 语义 = unfollowUser：解除派生好友关系与双方通讯录成员，保留对方单向关注，
 * 会话与历史消息一律保留。旧版 App 调用此接口不会绕过新版规则。
 */
export async function DELETE(request: Request, context: RouteContext) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const viewer = guard.user

  const { userId } = await context.params
  if (!userId || userId === viewer.id) {
    return NextResponse.json({ ok: false, message: '不能删除自己' }, { status: 400 })
  }

  const result = await unfollowUser(viewer.id, userId)
  return NextResponse.json(
    { ok: true, isFriend: false, deleted: Boolean(result.body.unfollowed) },
    { status: result.status, headers: { 'Cache-Control': 'private, no-store, max-age=0' } },
  )
}
