import { NextResponse } from 'next/server'
import { listUnifiedNotificationsPage, markAllUnifiedNotificationsRead, markUnifiedNotificationRead, markVisibleNotificationsRead, parseNotificationCategory } from '@/lib/notifications'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'
import { prisma } from '@/lib/prisma'
import { emitRealtime } from '@/lib/realtime'
import { effectiveSystemNotificationWhere } from '@/lib/system-notifications'
import { logNotificationError } from '@/lib/notification-errors'
import { getSiteAppearance } from '@/lib/site-config'
import { publicImageUrl } from '@/lib/images'

const NOTIFICATION_ID_BATCH_LIMIT = 100
const NOTIFICATION_PAGE_SIZE = 20
const MAX_NOTIFICATION_PAGE_SIZE = 50
const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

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
  let canReview = false
  if (category === 'review') {
    canReview = await hasAdminPermission(guard.user).catch(() => false)
    if (!canReview) return NextResponse.json({ ok: false, code: 'FORBIDDEN', message: '当前用户无权查看审核通知' }, { status: 403, headers: privateHeaders })
  } else {
    canReview = await hasAdminPermission(guard.user).catch(() => false)
  }
  try {
    const result = await listUnifiedNotificationsPage(guard.user.id, { unreadOnly, page: requestedPage, pageSize, category, canReview })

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
    if (body?.mode === 'visible') {
      // This mode must never fall through to the legacy mark-all contract.
      if (body.viewerId !== guard.user.id) {
        return NextResponse.json({ ok: false, code: 'NOTIFICATION_VIEWER_CHANGED' }, { status: 409, headers: privateHeaders })
      }
      const visible = body.ids
      const validItem = (item: unknown): item is { id: string; source: 'personal' | 'system' } => {
        if (!item || typeof item !== 'object') return false
        const value = item as { id?: unknown; source?: unknown }
        return typeof value.id === 'string' && value.id.length > 0 && value.id.length <= 191
          && (value.source === 'personal' || value.source === 'system')
      }
      if (!Array.isArray(visible) || !visible.length || visible.length > NOTIFICATION_PAGE_SIZE || !visible.every(validItem)) {
        return NextResponse.json({ ok: false, code: 'INVALID_NOTIFICATION_VIEW' }, { status: 400, headers: privateHeaders })
      }
      const canReview = await hasAdminPermission(guard.user).catch(() => false)
      const receipts = await markVisibleNotificationsRead(guard.user.id, visible, canReview)
      if (receipts.length) emitRealtime(guard.user.id, 'notification')
      return NextResponse.json({ ok: true, receipts }, { headers: privateHeaders })
    }

    const ids: NotificationReadInput[] = Array.isArray(body?.ids)
      ? body.ids.filter((item: unknown): item is NotificationReadInput => {
          return typeof item === 'object' && item !== null && typeof (item as { id?: unknown }).id === 'string'
        }).slice(0, NOTIFICATION_ID_BATCH_LIMIT)
      : []

    if (!ids.length) {
      await markAllUnifiedNotificationsRead(guard.user.id)
      emitRealtime(guard.user.id, 'notification')
      return NextResponse.json({ ok: true }, { headers: privateHeaders })
    }

    await Promise.all(ids.map((item) => markUnifiedNotificationRead(guard.user.id, item.source || 'personal', item.id)))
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
    const clearAll = body?.all === true || !Array.isArray(body?.ids)
    if (clearAll) {
      const result = await prisma.notification.deleteMany({
        where: { recipientId: guard.user.id },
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
        systemIds: systemNotifications.map((item) => item.id),
      }, { headers: privateHeaders })
    }
    const ids = Array.isArray(body?.ids)
      ? body.ids.filter((id: unknown): id is string => typeof id === 'string').slice(0, NOTIFICATION_ID_BATCH_LIMIT)
      : []
    const result = await prisma.notification.deleteMany({
      where: { recipientId: guard.user.id, ...(ids.length ? { id: { in: ids } } : {}) },
    })
    emitRealtime(guard.user.id, 'notification')
    return NextResponse.json({ ok: true, deleted: result.count }, { headers: privateHeaders })
  } catch (error) {
    logNotificationError('clear', { userId: guard.user.id }, error)
    return NextResponse.json({ ok: false, code: 'NOTIFICATIONS_ACTION_UNAVAILABLE', message: '通知暂时无法清除，请稍后重试' }, {
      status: 503,
      headers: privateHeaders,
    })
  }
}
