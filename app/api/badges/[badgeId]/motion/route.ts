import { NextResponse } from 'next/server'
import { canGrantBadgeGifMotion } from '@/lib/badge-gif-visibility'
import { BADGE_GIF_SIGNED_DETAIL_SECONDS, createBadgeGifPrivateStorage } from '@/lib/badge-gif-private-storage'
import { BADGE_GIF_DISPLAY_LIMIT_BYTES } from '@/lib/gif-display-verification'
import { currentUserBadgeWhere } from '@/lib/badge-validity'
import { prisma } from '@/lib/prisma'
import { resolveRequestAuth } from '@/lib/security'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const noStore = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
const missing = () => new Response(null, { status: 404, headers: noStore })

export async function GET(request: Request, { params }: { params: Promise<{ badgeId: string }> }) {
  if (process.env.BADGE_GIF_DETAIL_ENABLED !== '1') return missing()
  const { badgeId } = await params
  if (!/^[a-zA-Z0-9_-]{1,191}$/.test(badgeId) || new URL(request.url).search) return missing()
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const viewerId = auth.user?.id
  const [badge, owned] = await Promise.all([
    prisma.badge.findUnique({ where: { id: badgeId }, select: {
      isEnabled: true, isActive: true, visibility: true,
      MotionAsset: { select: { state: true, displayKey: true, displayBytes: true, verifiedAt: true } },
    } }),
    viewerId ? prisma.userBadge.findFirst({
      where: { userId: viewerId, badgeId, ...currentUserBadgeWhere() },
      select: { status: true, isHidden: true },
      orderBy: [{ awardedAt: 'desc' }, { grantedAt: 'desc' }, { id: 'desc' }],
    }) : Promise.resolve(null),
  ])
  if (!badge || !canGrantBadgeGifMotion(viewerId, badge, owned)) return missing()
  const asset = badge.MotionAsset
  if (asset?.state !== 'READY' || !asset.verifiedAt || !asset.displayKey || !asset.displayBytes ||
      asset.displayBytes < 1 || asset.displayBytes >= BADGE_GIF_DISPLAY_LIMIT_BYTES) return missing()
  try {
    const url = await createBadgeGifPrivateStorage()?.signDisplay(asset.displayKey)
    if (!url) return missing()
    return NextResponse.json({ url, expiresInSeconds: BADGE_GIF_SIGNED_DETAIL_SECONDS }, { headers: noStore })
  } catch {
    return new Response(null, { status: 503, headers: noStore })
  }
}
