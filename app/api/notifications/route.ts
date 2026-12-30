import { NextResponse } from 'next/server'
import { isNativeNotificationScope } from '@/lib/native-notification-scope'
import { getUnreadSummaryAfterCurrentLoad, listUnifiedNotificationsPage, markAllUnifiedNotificationsRead, markUnifiedNotificationRead, parseNotificationCategory } from '@/lib/notifications'
import { POST_REVIEW_AGGREGATE_KEY, legacyPostReviewWhere } from '@/lib/post-review-aggregate'
import { getNotificationReviewAccess, notificationReviewVisibilityWhere } from '@/lib/notification-review-access'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { enforceApiRateLimit, rejectInvalidRequestOrigin, requireRequestUser } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { emitRealtime } from '@/lib/realtime'
import { effectiveSystemNotificationWhere } from '@/lib/system-notifications'
import { logNotificationError } from '@/lib/notification-errors'
import { getSiteAppearance } from '@/lib/site-config'
import { publicImageUrl } from '@/lib/images'

const NOTIFICATION_ID_BATCH_LIMIT = 100
const NOTIFICATION_PAGE_SIZE = 20
const MAX_NOTIFICATION_PAGE_SIZE = 50
const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }

export const dynamic = 'force-dynamic'
export const revalidate = 0

type NotificationReadInput = { id: string; source?: string }

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: '/api/notifications',
    ip: { limit: 240, windowSeconds: 60 },
    user: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited

  const { searchParams } = new URL(request.url)
  const unreadOnly = searchParams.get('unread') === '1'
  const rawPageSize = Number(searchParams.get('pageSize'))
  const rawPage = Number.parseInt(searchParams.get('page') || '1', 10)
  const pageSize = Math.min(Math.max(Number.isFinite(rawPageSize) ? rawPageSize : NOTIFICATION_PAGE_SIZE, 1), MAX_NOTIFICATION_PAGE_SIZE)
  const requestedPage = Math.min(10_000, Math.max(1, Number.isFinite(rawPage) ? rawPage : 1))
  const category = parseNotificationCategory(searchParams.get('category'))
  const rawScope=searchParams.get('nativeScope')
  if(rawScope!==null&&(!isNativeNotificationScope(rawScope)||(searchParams.has('category')&&searchParams.get('category')!=='all')))return NextResponse.json({ok:false,code:'INVALID_NATIVE_SCOPE'},{status:400,headers:privateHeaders})
  const nativeScope=isNativeNotificationScope(rawScope)?rawScope:undefined
  try {
    const canReview = await hasAdminPermission(guard.user)
    if (category === 'review') {
      if (!canReview) return NextResponse.json({ ok: false, code: 'FORBIDDEN', message: '当前用户无权查看审核通知' }, { status: 403, headers: privateHeaders })
    }
    const result = await listUnifiedNotificationsPage(guard.user.id, { unreadOnly, page: requestedPage, pageSize, category, canReview, nativeScope, order: searchParams.get('order') === 'time' ? 'time' : undefined })

    if (result.failed) {
      logNotificationError('list.failed', {
        userId: guard.user.id,
        page: requestedPage,
        pageSize,
        category,
      }, new Error('notification primary and fallback queries failed'))
      return NextResponse.json({
        ok: false,
        code: 'NOTIFICATIONS_UNAVAILABLE',
        message: '通知列表暂时无法加载，请稍后重试',
      }, { status: 503, headers: privateHeaders })
    }

    const hasModerationResults = result.items.some((item) => item.actorRole === '系统审核通知')
    let reviewAvatarUrl: string | null = null
    if (hasModerationResults) {
      const appearance = await getSiteAppearance().catch(() => null)
      reviewAvatarUrl = appearance ? publicImageUrl(appearance.images.navLogoUrl || appearance.images.logoUrl) : null
    }
    const notifications = result.items.map((item) => item.actorRole === '系统审核通知'
      ? { ...item, actorAvatarUrl: reviewAvatarUrl }
      : item)

    return NextResponse.json({
      notifications,
      items: notifications,
      ...(nativeScope?{nativeScope}:{}),
      unreadCount: result.unreadCount,
      page: result.page,
      pageSize: result.pageSize,
      limit: result.pageSize,
      total: result.total,
      totalPages: result.totalPages,
      hasMore: result.page < result.totalPages,
      degraded: result.degraded === true,
    }, { headers: privateHeaders })
  } catch (error) {
    logNotificationError('list', {
      userId: guard.user.id,
      page: requestedPage,
      pageSize,
      category,
    }, error)
    return NextResponse.json({
      ok: false,
      code: 'NOTIFICATIONS_UNAVAILABLE',
      message: '通知列表暂时无法加载，请稍后重试',
    }, { status: 503, headers: privateHeaders })
  }
}

export async function PATCH(request: Request) {
  const cutoff = new Date()
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: '/api/notifications',
    ip: { limit: 120, windowSeconds: 60 },
    user: { limit: 60, windowSeconds: 60 },
  }, '通知操作过于频繁，请稍后再试')
  if (limited) return limited

  try {
    const body = await request.json().catch(() => null)
    // Old open tabs can still send the former automatic entry acknowledgement.
    // Keep their response shape but never mutate notifications.
    if (body?.mode === 'visible') {
      return NextResponse.json({ ok: true, receipts: [] }, { headers: privateHeaders })
    }

    const ids: NotificationReadInput[] = Array.isArray(body?.ids)
      ? body.ids.filter((item: unknown): item is NotificationReadInput => {
          return typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string'
        }).slice(0, NOTIFICATION_ID_BATCH_LIMIT)
      : []

    if (!ids.length) {
      if (body?.all !== true) return NextResponse.json({ ok: false, code: 'EXPLICIT_READ_INTENT_REQUIRED' }, { status: 400, headers: privateHeaders })
      await markAllUnifiedNotificationsRead(guard.user.id, cutoff, await hasAdminPermission(guard.user))
      emitRealtime(guard.user.id, 'notification')
      return NextResponse.json({ ok: true }, { headers: privateHeaders })
    }

    const canReview = ids.some(item => item.source !== 'system') && await hasAdminPermission(guard.user)
    await Promise.all(ids.map((item) => markUnifiedNotificationRead(guard.user.id, item.source || 'personal', item.id, canReview)))
    emitRealtime(guard.user.id, 'notification')
    return NextResponse.json({ ok: true }, { headers: privateHeaders })
  } catch (error) {
    logNotificationError('read', { userId: guard.user.id }, error)
    return NextResponse.json({ ok: false, code: 'NOTIFICATIONS_ACTION_UNAVAILABLE', message: '通知暂时无法更新，请稍后重试' }, {
      status: 503,
      headers: privateHeaders,
    })
  }
}

export async function DELETE(request: Request) {
  const invalidOrigin = rejectInvalidRequestOrigin(request)
  if (invalidOrigin) return invalidOrigin
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const limited = await enforceApiRateLimit(request, guard.user.id, {
    endpoint: '/api/notifications',
    ip: { limit: 120, windowSeconds: 60 },
    user: { limit: 60, windowSeconds: 60 },
  }, '通知操作过于频繁，请稍后再试')
  if (limited) return limited
  try {
    const body = await request.json().catch(() => null)
    const actualUnread = async () => {
      try { return (await getUnreadSummaryAfterCurrentLoad(guard.user!.id, await hasAdminPermission(guard.user!))).total }
      catch (error) { logNotificationError('clear.summary', { userId: guard.user!.id }, error); return undefined }
    }
    const clearAll = body?.all === true
    const validIds = Array.isArray(body?.ids) && body.ids.length > 0 && body.ids.length <= NOTIFICATION_ID_BATCH_LIMIT
      && body.ids.every((id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 191 && id === id.trim())
    // Never interpret missing, malformed or ambiguous input as permission to
    // erase this recipient's entire notification history.
    if (!body || typeof body !== 'object' || Array.isArray(body)
      || Object.keys(body).some(key => key !== 'all' && key !== 'ids')
      || (clearAll ? 'ids' in body : !validIds || ('all' in body && body.all !== false))) {
      return NextResponse.json({ ok: false, code: 'EXPLICIT_CLEAR_INTENT_REQUIRED' }, { status: 400, headers: privateHeaders })
    }
    const access=await getNotificationReviewAccess(guard.user.id)
    const clearable = { AND: [notificationReviewVisibilityWhere(access),{ OR: [{ key: null }, { key: { not: POST_REVIEW_AGGREGATE_KEY } }] }, { OR: [{ key: null }, { link: null }, { NOT: legacyPostReviewWhere }] }] }
    if (clearAll) {
      const result = await prisma.notification.deleteMany({
        where: { recipientId: guard.user.id, ...clearable },
      })
      const now = new Date()
      const systemNotifications = await prisma.systemNotification.findMany({
        where: { ...effectiveSystemNotificationWhere(now), type: { not: 'UPDATE' } },
        select: { id: true },
      })
      if (systemNotifications.length) {
        await prisma.systemNotificationRead.createMany({
          data: systemNotifications.map((item) => ({ notificationId: item.id, userId: guard.user.id, readAt: now })),
          skipDuplicates: true,
        })
      }
      emitRealtime(guard.user.id, 'notification')
      return NextResponse.json({
        ok: true,
        deleted: result.count,
        clearedAll: true,
        preservedPostReviewAggregate: true,
        unreadCount: await actualUnread(),
        systemIds: systemNotifications.map((item) => item.id),
      }, { headers: privateHeaders })
    }
    const ids = [...new Set<string>(body.ids)]
    const result = await prisma.notification.deleteMany({
      where: { recipientId: guard.user.id, id: { in: ids }, ...clearable },
    })
    emitRealtime(guard.user.id, 'notification')
    return NextResponse.json({ ok: true, deleted: result.count, preservedPostReviewAggregate: true, unreadCount: await actualUnread() }, { headers: privateHeaders })
  } catch (error) {
    logNotificationError('clear', { userId: guard.user.id }, error)
    return NextResponse.json({ ok: false, code: 'NOTIFICATIONS_ACTION_UNAVAILABLE', message: '通知暂时无法清除，请稍后重试' }, {
      status: 503,
      headers: privateHeaders,
    })
  }
}
