import { NextResponse } from 'next/server'
import { listBadgeOwners, pageBadgeOwners } from '@/lib/badge-service'
import { BadgeOwnerFilterError, parseBadgeOwnerPage } from '@/lib/badge-owner-page'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { requireAdmin } from '@/lib/security'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ badgeId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const guard = await requireAdmin('achievement_manage')
  if (!guard.user) return guard.response
  const { badgeId } = await context.params
  const params = new URL(request.url).searchParams
  const paged = params.has('page') || params.has('q') || params.has('from') || params.has('through')
  const headers = { 'Cache-Control': 'no-store' }
  try {
    const result = paged ? await pageBadgeOwners(badgeId, parseBadgeOwnerPage(params)) : null
    const owners = result?.owners ?? await listBadgeOwners(badgeId)
    return NextResponse.json({
      ...(result ? { page: result.page, pageSize: result.pageSize, total: result.total } : {}),
      owners: owners.map((owner) => ({
        ...owner,
        awardedAt: owner.awardedAt.toISOString(),
        obtainedAt: owner.obtainedAt.toISOString(),
        expiresAt: owner.expiresAt?.toISOString() || null,
        expiredAt: owner.expiredAt?.toISOString() || null,
        revokedAt: owner.revokedAt?.toISOString() || null,
        user: { ...owner.User, displayName: getPublicUserDisplayName(owner.User) },
      })),
    }, { headers })
  } catch (error) {
    if (error instanceof BadgeOwnerFilterError) return NextResponse.json({ message: error.message }, { status: 400, headers })
    throw error
  }
}
