import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { getProfileConnectionCounts, loadProfileConnections } from '@/lib/profile-connections'
import { resolveRequestAuth } from '@/lib/security'
import { canViewSocialConnections, getProfileVisibility } from '@/lib/user-privacy'

type RouteContext = { params: Promise<{ userId: string }> }

const privateHeaders = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Cookie, Authorization',
}

/**
 * 关注/粉丝列表读取接口。公开与否只由目标用户的 hideSocialConnections 决定，
 * 本人始终可读；所有分支都返回 no-store，避免旧公开数据被缓存复用。
 */
export async function GET(request: Request, context: RouteContext) {
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response

  const { userId } = await context.params
  const target = await prisma.user.findFirst({
    where: { id: userId, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    select: { id: true },
  })
  if (!target) return NextResponse.json({ message: '用户不存在或不可见' }, { status: 404, headers: privateHeaders })

  const visibility = await getProfileVisibility(target.id, auth.user?.id)
  if (!canViewSocialConnections(visibility.settings, visibility.isSelf)) {
    return NextResponse.json({ message: '该用户未公开关注与粉丝列表' }, { status: 404, headers: privateHeaders })
  }

  const { searchParams } = new URL(request.url)
  const kind = searchParams.get('tab') === 'followers' ? 'followers' : 'following'
  const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1)
  const [counts, list] = await Promise.all([
    getProfileConnectionCounts(target.id),
    loadProfileConnections(target.id, kind, page, auth.user?.id),
  ])

  return NextResponse.json({
    kind,
    users: list.users,
    total: list.total,
    page: list.page,
    totalPages: list.totalPages,
    counts: { following: counts.following, followers: counts.followers },
  }, { headers: privateHeaders })
}
