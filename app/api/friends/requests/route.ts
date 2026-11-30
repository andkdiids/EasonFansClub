import { NextResponse } from 'next/server'
import { createFriendRequest } from '@/lib/friends'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'

export async function POST(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/friends/requests',
    ip: { limit: 50, windowSeconds: 60 * 60 },
    user: { limit: 10, windowSeconds: 60 * 60 },
  }, '好友申请过于频繁，请稍后再试')
  if (limited) return limited

  const body = await request.json().catch(() => null)
  const targetUid = Number(body?.uid ?? body?.receiverUid)
  if (!Number.isInteger(targetUid)) return NextResponse.json({ message: '请输入正确 UID' }, { status: 400 })

  // 双向关注 V2：理由不再是必填（关注无需审核）。旧版 App 仍会携带
  // reason/message 字段，签名兼容但不再使用。
  const legacyReason = typeof (body?.reason ?? body?.message) === 'string' ? String(body?.reason ?? body?.message) : ''

  const result = await createFriendRequest(user, targetUid, legacyReason)
  return NextResponse.json(result.body, {
    status: result.status,
    headers: { 'Cache-Control': 'private, no-store, max-age=0' },
  })
}
