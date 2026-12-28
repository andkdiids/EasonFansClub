import { NextResponse } from 'next/server'
import { getBadgeCollection } from '@/lib/badge-service'
import { getNoTargetsSeriesProgress, getVisitorSeriesProgress } from '@/lib/badge-series-progress'
import { parseUidParam } from '@/lib/uid'
import { prisma } from '@/lib/prisma'
import { resolveRequestAuth, unauthenticatedResponse } from '@/lib/security'

export const dynamic = 'force-dynamic'
type RouteContext = { params: Promise<{ seriesId: string }> }

export async function GET(request: Request, context: RouteContext) {
  const { seriesId } = await context.params
  if (!seriesId || seriesId.length > 191) return NextResponse.json({ message: '系列不存在' }, { status: 404 })
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const viewer = auth.user
  const requestedUid = new URL(request.url).searchParams.get('user')
  let targetId = viewer?.id || null
  if (requestedUid) {
    const uid = parseUidParam(requestedUid)
    if (uid === null || uid <= 0) return NextResponse.json({ message: '用户不存在' }, { status: 404 })
    const target = await prisma.user.findFirst({ where: { uid, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } }, select: { id: true } })
    targetId = target?.id || null
  }
  if (!targetId) return unauthenticatedResponse('请先登录或指定有效用户')
  const [series, collection] = await Promise.all([
    prisma.badgeSeries.findUnique({ where: { id: seriesId }, select: { id: true, code: true, name: true, description: true, sortOrder: true, isEnabled: true, completionRewardBadgeId: true } }),
    getBadgeCollection(targetId, viewer?.id),
  ])
  if (!series || !collection) return NextResponse.json({ message: '系列不存在' }, { status: 404 })
  const items = collection.items.filter((badge) => badge.series?.id === series.id)
  const completion = collection.isSelf ? collection.seriesCompletions?.find((entry) => entry.series.id === series.id) : undefined
  const visibleItems = items.filter((badge) => badge.status !== 'HIDDEN' || collection.isSelf)
  // A hidden-only series must not be discoverable through a guessed identifier.
  if (!completion && !visibleItems.length) return NextResponse.json({ message: '系列不存在' }, { status: 404 })
  const reward = completion?.reward || visibleItems.find((badge) => badge.id === series.completionRewardBadgeId) || null
  const progress = completion
    ? { collected: completion.collected, total: completion.total, percentage: completion.percentage, completed: completion.completed, displayPercentage: completion.displayPercentage, completionState: completion.completionState }
    : collection.isSelf
      ? getNoTargetsSeriesProgress()
      : getVisitorSeriesProgress(visibleItems.filter((badge) => badge.status === 'OBTAINED' && badge.id !== series.completionRewardBadgeId).length)
  const safeSeries = { ...series, completionRewardBadgeId: reward && reward.status !== 'HIDDEN' ? reward.id : null }
  return NextResponse.json({ series: safeSeries, ...progress, reward, items: visibleItems }, { headers: { 'Cache-Control': 'private, no-store' } })
}
