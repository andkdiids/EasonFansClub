import { NextResponse } from 'next/server'
import { getVerifiedPublicBadgeMotion } from '@/lib/badge-gif-public-display'
import { buildPublicMediaUrl } from '@/lib/media-url'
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
  const motion = badge && getVerifiedPublicBadgeMotion(badge)
  return motion ? NextResponse.json({ url: buildPublicMediaUrl(motion.key), displayBytes: motion.displayBytes,
    detailPosterUrl: motion.detailKey ? buildPublicMediaUrl(motion.detailKey) : null, expiresInSeconds: 60 }, { headers: noStore }) : missing()
}
