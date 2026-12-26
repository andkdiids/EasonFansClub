import { NextResponse } from 'next/server'
import { getUnreadSummaryAfterCurrentLoad, markAllUnifiedNotificationsRead, markNotificationCategoryRead } from '@/lib/notifications'
import { isNotificationCategory } from '@/lib/notification-categories'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { emitRealtime } from '@/lib/realtime'
import { logNotificationError } from '@/lib/notification-errors'
import { requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

export async function POST(request: Request) {
  const cutoff = new Date()
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  try {
    const category = new URL(request.url).searchParams.get('category')
    if (category !== null && !isNotificationCategory(category)) {
      return NextResponse.json({ ok: false, code: 'INVALID_CATEGORY' }, { status: 400, headers: privateHeaders })
    }
    const canReview = (category === null || category === 'all' || category === 'review') && await hasAdminPermission(guard.user)
    if (category === null || category === 'all') {
      await markAllUnifiedNotificationsRead(guard.user.id, cutoff, canReview)
    } else {
      if (category === 'review' && !canReview) {
        return NextResponse.json({ ok: false, code: 'FORBIDDEN' }, { status: 403, headers: privateHeaders })
      }
      await markNotificationCategoryRead(guard.user.id, category, canReview, cutoff)
    }
    emitRealtime(guard.user.id, 'notification')
    const unreadCount = await hasAdminPermission(guard.user).then(canReviewNow => getUnreadSummaryAfterCurrentLoad(guard.user!.id, canReviewNow)).then(summary => summary.total).catch(error => {
      logNotificationError('read-all.summary', { userId: guard.user!.id }, error)
      return undefined
    })
    return NextResponse.json({ ok: true, unreadCount }, { headers: privateHeaders })
  } catch (error) {
    logNotificationError('read-all', { userId: guard.user.id }, error)
    return NextResponse.json({ ok: false, code: 'NOTIFICATIONS_ACTION_UNAVAILABLE', message: '通知暂时无法更新，请稍后重试' }, {
      status: 503,
      headers: privateHeaders,
    })
  }
}
