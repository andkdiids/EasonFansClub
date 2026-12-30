import { NextResponse } from 'next/server'
import { badgeGifPublicDetailPosterKey, badgeGifPublicDisplayKey } from '@/lib/badge-gif-public-display'
import { buildPublicMediaUrl } from '@/lib/media-url'
import { BADGE_GIF_DISPLAY_LIMIT_BYTES } from '@/lib/gif-display-verification'
import { prisma } from '@/lib/prisma'
import { requireRequestUser } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', Vary: 'Cookie, Authorization' }
const missing = () => new Response(null, { status: 404, headers: noStore })

export async function GET(request: Request, { params }: { params: Promise<{ badgeId: string }> }) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  if (process.env.BADGE_GIF_DETAIL_ENABLED !== '1') return missing()
  const { badgeId } = await params
  if (!/^[a-zA-Z0-9_-]{1,191}$/.test(badgeId) || new URL(request.url).search) return missing()
  const badge = await prisma.badge.findUnique({ where: { id: badgeId }, select: {
    isEnabled: true, isActive: true, visibility: true,
    MotionAsset: { select: { id: true, state: true, displayKey: true, displayBytes: true, verifiedAt: true } },
  } })
  if (!badge?.isEnabled || !badge.isActive || badge.visibility !== 'PUBLIC') return missing()
  const asset = badge.MotionAsset
  if (asset?.state !== 'READY' || !asset.verifiedAt || !asset.displayKey || !asset.displayBytes ||
      asset.displayBytes < 1 || asset.displayBytes >= BADGE_GIF_DISPLAY_LIMIT_BYTES) return missing()
  const key = badgeGifPublicDisplayKey(asset.displayKey, asset.id)
  const detailKey = badgeGifPublicDetailPosterKey(asset.displayKey, asset.id)
  return key ? NextResponse.json({ url: buildPublicMediaUrl(key), displayBytes: asset.displayBytes,
    detailPosterUrl: detailKey ? buildPublicMediaUrl(detailKey) : null, expiresInSeconds: 60 }, { headers: noStore }) : missing()
}
