import {deliverWebPostVideo} from '@/lib/web-post-video-delivery'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request, {params}: {params: Promise<{assetId: string; kind: string}>}) {
  const {assetId, kind} = await params
  if (kind !== 'video' && kind !== 'cover') return new Response(null, {status: 404})
  return deliverWebPostVideo(request, assetId, kind)
}
