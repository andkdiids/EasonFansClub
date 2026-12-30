import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { requireRequestUser, rejectInvalidRequestOrigin } from '@/lib/security'
import { activityPostSelect, mapPost, parseRecentActivityPage, RECENT_ACTIVITY_PAGE_SIZE, visiblePostWhere } from '@/lib/recent-activity'
import { persistAccountPostBrowse } from '@/lib/post-browse-history'
import { verifyPostBrowsePermit } from '@/lib/post-browse-permit'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Authorization, Cookie' }
const supportedTypes = ['POST'] as const
const categories = ['POST', 'SALON', 'ASPIRIN', 'BEETHOVEN']
const json = (data: unknown, status = 200) => NextResponse.json(data, { status, headers })

export async function GET(request: Request) {
  const auth = await requireRequestUser(request)
  if (auth.response) return auth.response
  const params = new URL(request.url).searchParams
  const category = params.get('entityType')
  const page = parseRecentActivityPage(params.get('page'))
  const q = (params.get('q') || '').trim().slice(0, 100)
  const pagination = { page, pageSize: RECENT_ACTIVITY_PAGE_SIZE, hasMore: false }
  if (category && !categories.includes(category)) return json({ message: '无效历史类型' }, 400)
  if (category && category !== 'POST') return json({ items: [], pagination, supportedTypes })
  try {
    // Opt-in clients render a neutral, non-navigable footprint when access is lost.
    // Title search and older clients retain their existing visible-only pagination.
    if (params.get('includeUnavailable') === '1' && !q) {
      const rows = await prisma.profilePostViewHistory.findMany({
        where: { userId: auth.user.id },
        orderBy: [{ viewedAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * RECENT_ACTIVITY_PAGE_SIZE,
        take: RECENT_ACTIVITY_PAGE_SIZE + 1,
        select: { id: true, postId: true, viewedAt: true },
      })
      const selected = rows.slice(0, RECENT_ACTIVITY_PAGE_SIZE)
      const visible = selected.length ? await prisma.post.findMany({
        where: { ...visiblePostWhere(auth.user.id, new Date()), id: { in: selected.map(row => row.postId) } },
        select: activityPostSelect,
      }) : []
      const byId = new Map(visible.map(row => [row.id, mapPost(row)]))
      return json({
        supportedTypes,
        pagination: { ...pagination, hasMore: rows.length > RECENT_ACTIVITY_PAGE_SIZE },
        items: selected.map(row => {
          const post = byId.get(row.postId)
          const identity = { id: row.id, entityType: 'POST', viewedAt: row.viewedAt.toISOString() }
          // No target identifier, old title, image, author or access reason is exposed.
          return post ? { ...identity, entityId: post.id, title: post.title, previewUrl: post.imageUrl }
            : { ...identity, entityId: null, title: '原帖已不可查看', previewUrl: null, unavailable: true }
        }),
      })
    }
    // Apply owner, access and search before skip/take; never expose deleted/private-other details.
    const rows = await prisma.profilePostViewHistory.findMany({
      where: {
        userId: auth.user.id,
        Post: { AND: [visiblePostWhere(auth.user.id, new Date()), ...(q ? [{ title: { contains: q } }] : [])] },
      },
      orderBy: [{ viewedAt: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * RECENT_ACTIVITY_PAGE_SIZE,
      take: RECENT_ACTIVITY_PAGE_SIZE + 1,
      select: { id: true, viewedAt: true, Post: { select: activityPostSelect } },
    })
    return json({
      supportedTypes,
      pagination: { ...pagination, hasMore: rows.length > RECENT_ACTIVITY_PAGE_SIZE },
      items: rows.slice(0, RECENT_ACTIVITY_PAGE_SIZE).map(row => {
        const post = mapPost(row.Post)
        return { id: row.id, entityType: 'POST', entityId: post.id, viewedAt: row.viewedAt.toISOString(), title: post.title, previewUrl: post.imageUrl }
      }),
    })
  } catch {
    return json({ message: '浏览历史暂时无法加载，请重试。' }, 503)
  }
}

export async function POST(request: Request) {
  const origin = rejectInvalidRequestOrigin(request)
  if (origin) return origin
  const auth = await requireRequestUser(request)
  if (auth.response) return auth.response
  const body = await request.json().catch(() => null)
  if (!body || body.entityType !== 'POST' || typeof body.entityId !== 'string' || !body.entityId || body.entityId.length > 191) {
    return json({ message: '无效历史记录' }, 400)
  }
  const now = Date.now()
  // A verified detail read issues an owner/post-bound, expiring permit. No other actor or guessed ID can create a footprint.
  if (!verifyPostBrowsePermit(typeof body.browsePermit === 'string' ? body.browsePermit : null, auth.user.id, body.entityId, now)) {
    return json({ message: '浏览记录需来自有效帖子详情' }, 403)
  }
  try {
    const post = await prisma.post.findFirst({ where: { ...visiblePostWhere(auth.user.id, new Date(now)), id: body.entityId }, select: { id: true } })
    if (!post) return json({ message: '帖子不存在或不可见' }, 404)
    await persistAccountPostBrowse(prisma, auth.user.id, post.id, now)
    return json({ ok: true })
  } catch {
    return json({ message: '暂时无法保存浏览记录' }, 503)
  }
}
