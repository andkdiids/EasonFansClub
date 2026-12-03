import { NextResponse } from 'next/server'
import { getEquippedAvatarFramesByUids } from '@/lib/avatar-frame-service'

export const dynamic = 'force-dynamic'

/**
 * 批量读取“公开展示所需”的佩戴头像框，供全站头像统一叠加装饰层。
 * 只返回展示参数，不返回发放记录、来源或有效期，避免泄露内部数据。
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const raw = params.get('uids') || ''
  const uids = raw
    .split(',')
    .map((value) => Number.parseInt(value, 10))
    .filter((value) => Number.isSafeInteger(value) && value > 0)
    .slice(0, 200)

  const frames = await getEquippedAvatarFramesByUids(uids)
  return NextResponse.json({ frames }, {
    headers: {
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=60',
      Vary: 'Cookie',
    },
  })
}
