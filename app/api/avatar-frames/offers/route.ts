import { NextResponse } from 'next/server'
import { requireRequestUser } from '@/lib/security'
import { getOfficialFrameOffers } from '@/lib/official-frame-catalog'
import { toPublicInfo } from '@/lib/avatar-frame-service'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }
export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const search = (new URL(request.url).searchParams.get('search') || '').trim().slice(0, 100)
  const now = new Date()
  const offers = await getOfficialFrameOffers(guard.user.id, search, now)
  return NextResponse.json({ serverTime: now.toISOString(), offers: offers.map(({ frame, offer, current, progress, valid }) => ({
    frame: toPublicInfo(frame), description: frame.description, series: frame.Series,
    mode: offer.mode, rotation: offer.rotation, points: offer.points ?? null,
    owned: current ? { status: current.status, expiresAt: current.expiresAt?.toISOString() ?? null } : null,
    valid, eligible: progress?.eligible ?? false,
    conditions: offer.conditions.map((rule, index) => ({
      kind: rule.kind,
      ...('date' in rule ? { date: rule.date } : {}), ...('year' in rule ? { year: rule.year } : {}),
      progress: progress?.progress[index] ?? null,
    })),
    canClaim: !current && valid && Boolean(progress?.eligible) && ['FREE', 'CONDITIONAL_CLAIM', 'POINTS'].includes(offer.mode),
  })) }, { headers })
}
