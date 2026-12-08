import { NextResponse } from 'next/server'
import { equipAvatarFrame, unequipAvatarFrame } from '@/lib/avatar-frame-service'
import { rejectInvalidRequestOrigin, requireUser } from '@/lib/security'

export const dynamic = 'force-dynamic'

const idPattern = /^[A-Za-z0-9_-]{1,191}$/

/** 佩戴：只接受自己的一条获得记录 id，所有权与有效期在服务端复核。 */
export async function POST(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireUser()
  if (!guard.user) return guard.response

  const body = await request.json().catch(() => null)
  const userAvatarFrameId = typeof body?.userAvatarFrameId === 'string' ? body.userAvatarFrameId.trim() : ''
  if (!idPattern.test(userAvatarFrameId)) return NextResponse.json({ message: '请选择要佩戴的头像框' }, { status: 400 })

  const result = await equipAvatarFrame(guard.user.id, userAvatarFrameId)
  if (!result.ok) {
    return NextResponse.json({ message: result.message, code: result.code }, { status: result.code === 'NOT_OWNED' ? 403 : 409 })
  }
  return NextResponse.json({ ok: true, frameId: result.frameId, uid: guard.user.uid, frame: result.frame }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
}

/** 取消佩戴：恢复默认头像显示。 */
export async function DELETE(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireUser()
  if (!guard.user) return guard.response
  await unequipAvatarFrame(guard.user.id)
  return NextResponse.json({ ok: true, uid: guard.user.uid, frame: null }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
}
