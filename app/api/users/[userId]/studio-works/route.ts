import { studioThumbnailView } from '@/lib/studio/thumbnail-view'
import { NextResponse } from 'next/server'
import { safeDb } from '@/lib/db-timeout'
import { publicImageUrl } from '@/lib/images'
import { getProfileRecordPagination, PROFILE_RECORD_PAGE_SIZE } from '@/lib/profile-page'
import { getProfileRecordPreferences } from '@/lib/profile-record-preferences'
import { prisma } from '@/lib/prisma'
import { PUBLIC_STUDIO_PROJECT_WHERE } from '@/lib/studio/public'
import { parseUidParam } from '@/lib/uid'
import { getProfileVisibility, isProfileModuleVisible, PUBLIC_PROFILE_MODULE_KEYS } from '@/lib/user-privacy'
import { resolveRequestAuth } from '@/lib/security'

export const dynamic = 'force-dynamic'

type RouteContext = { params: Promise<{ userId: string }> }

/**
 * 「贝多芬与我」作品数据源：StudioProject 中本人发布且审核通过的公开作品。
 * 与「我的现场」观演记录（UserMusicConcert）完全隔离，互换不会显得正确。
 */
export async function GET(request: Request, context: RouteContext) {
  const { userId } = await context.params
  const uid = parseUidParam(userId)
  if (uid === null) return NextResponse.json({ message: '用户不存在' }, { status: 404 })

  const page = Math.max(1, Number.parseInt(new URL(request.url).searchParams.get('page') || '1', 10) || 1)
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const viewer = auth.user

  const target = await safeDb(
    'studioWorks.findUser',
    prisma.user.findFirst({
      where: { uid, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
      select: { id: true },
    }),
    null,
  )
  if (!target) return NextResponse.json({ message: '用户不存在' }, { status: 404 })

  const visibility = await getProfileVisibility(target.id, viewer?.id)
  const moduleKey = 'posts'
  if (!(PUBLIC_PROFILE_MODULE_KEYS as readonly string[]).includes(moduleKey)) {
    return NextResponse.json({ items: [], pagination: getProfileRecordPagination(0, page) })
  }
  if (!isProfileModuleVisible(visibility.settings, moduleKey, visibility.isSelf)) {
    return NextResponse.json({ items: [], pagination: getProfileRecordPagination(0, page), visibility: { visible: false } })
  }
  try {
    const preferences = await getProfileRecordPreferences(target.id)
    if (!visibility.isSelf && preferences.find((item) => item.key === moduleKey)?.visible === false) {
      return NextResponse.json({ items: [], pagination: getProfileRecordPagination(0, page), visibility: { visible: false } })
    }
  } catch (error) {
    console.error('[studioWorks.recordPreferences]', { userId: target.id, error })
    return NextResponse.json({ message: '作品暂时无法加载，请稍后重试' }, { status: 503 })
  }

  const where = { ...PUBLIC_STUDIO_PROJECT_WHERE, userId: target.id }
  const total = await safeDb('studioWorks.count', prisma.studioProject.count({ where }), 0)
  const pagination = getProfileRecordPagination(total, page, PROFILE_RECORD_PAGE_SIZE)
  const rows = await safeDb(
    'studioWorks.list',
    prisma.studioProject.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      skip: (pagination.page - 1) * pagination.pageSize,
      take: pagination.pageSize,
      select: { id: true, title: true, thumbnailUrl: true, physicalCoverImage: true, likeCount: true, updatedAt: true },
    }),
    [],
  )

  return NextResponse.json({
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      coverUrl: publicImageUrl(row.physicalCoverImage) || studioThumbnailView(row.id, row.thumbnailUrl),
      likeCount: row.likeCount,
      updatedAt: row.updatedAt.toISOString(),
    })),
    pagination,
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' } })
}
