import { startQaRouteWait } from '@/lib/qa-route-wait.mjs'
import { NextResponse } from 'next/server'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { getUnreadNotificationCount } from '@/lib/notifications'
import { logNotificationError } from '@/lib/notification-errors'
import { requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }

export async function GET(request: Request) {
  const timing = startQaRouteWait(request, 'notifications')
  const guard = await requireRequestUser(request)
  timing?.mark('auth')
  if (!guard.user) return guard.response

  try {
    const canReview = await hasAdminPermission(guard.user).catch(() => false)
    timing?.mark('admin-permission')
    const count = await getUnreadNotificationCount(guard.user.id, canReview)
    timing?.mark('unread-summary-wall')
    const response = NextResponse.json({ count }, { headers: privateHeaders })
    timing?.mark('response-sync')
    timing?.finish()
    return response
  } catch (error) {
    logNotificationError('unread-count', { userId: guard.user.id }, error)
    return NextResponse.json({ ok: false, code: 'UNREAD_SUMMARY_UNAVAILABLE', message: '未读统计暂时不可用，请稍后重试' }, {
      status: 503,
      headers: privateHeaders,
    })
  }
}
