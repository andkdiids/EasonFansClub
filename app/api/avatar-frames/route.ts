import { NextResponse } from 'next/server'
import { getAvatarFrameCollection } from '@/lib/avatar-frame-service'
import { requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'

/** 收藏馆只允许读取本人数据；不存在按 userId 参数读取他人收藏馆的入口。 */
export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const now = new Date()
  const { items, equippedRecordId } = await getAvatarFrameCollection(guard.user.id, now)
  return NextResponse.json({
    frames: items,
    equippedRecordId,
    serverTime: now.toISOString(),
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' } })
}
