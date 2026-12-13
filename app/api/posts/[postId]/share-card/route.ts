import { NextResponse } from 'next/server'
import { getOrCreatePublicShareCard, isValidShareCardContentId, readPublicPostVideoShareCard, ShareCardContentNotFoundError, ShareCardVideoCoverUnavailableError } from '@/lib/share-card-service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type RouteContext = { params: Promise<{ postId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { postId } = await context.params
  if (!isValidShareCardContentId(postId)) return NextResponse.json({ message: '帖子标识无效' }, { status: 400 })
  try {
    const hash = new URL(request.url).searchParams.get('video-card')
    if (hash !== null) {
      const image = await readPublicPostVideoShareCard(postId, hash)
      return new Response(new Uint8Array(image.body), { headers: {
        'Content-Type': 'image/png', 'Content-Length': String(image.body.byteLength),
        'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff',
      } })
    }
    const result = await getOrCreatePublicShareCard('post', postId)
    return NextResponse.json(result, { headers: { 'Cache-Control': 'no-store, max-age=0' } })
  } catch (error) {
    if (error instanceof ShareCardContentNotFoundError) return NextResponse.json({ message: '帖子不存在或暂不可公开分享' }, { status: 404 })
    if (error instanceof ShareCardVideoCoverUnavailableError) return NextResponse.json({
      code: 'VIDEO_SHARE_COVER_UNAVAILABLE', message: '视频封面暂不可用，请重试。',
    }, {status: 503, headers: {'Cache-Control': 'no-store'}})
    console.error('[share-card.post]', { postId, errorName: error instanceof Error ? error.name : 'unknown' })
    return NextResponse.json({ message: '分享卡片暂时无法生成，请稍后重试' }, { status: 503 })
  }
}
