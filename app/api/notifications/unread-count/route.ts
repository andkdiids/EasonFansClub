import { NextResponse } from 'next/server'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { getUnreadNotificationCount,getNativeNotificationScopeUnreadCount } from '@/lib/notifications'
import { isNativeNotificationScope } from '@/lib/native-notification-scope'
import { logNotificationError } from '@/lib/notification-errors'
import { requireRequestUser } from '@/lib/security'

export const dynamic = 'force-dynamic'
export const revalidate = 0

const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }

export async function GET(request: Request) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const scope=new URL(request.url).searchParams.get('nativeScope')
  if(scope!==null&&!isNativeNotificationScope(scope))return NextResponse.json({ok:false,code:'INVALID_NATIVE_SCOPE'},{status:400,headers:privateHeaders})
  try {
    if(isNativeNotificationScope(scope))return NextResponse.json({count:await getNativeNotificationScopeUnreadCount(guard.user.id,scope),nativeScope:scope},{headers:privateHeaders})
    const canReview = await hasAdminPermission(guard.user)
    const count = await getUnreadNotificationCount(guard.user.id, canReview)
    return NextResponse.json({ count }, { headers: privateHeaders })
  } catch (error) {
    logNotificationError('unread-count', { userId: guard.user.id }, error)
    return NextResponse.json({ ok: false, code: 'UNREAD_SUMMARY_UNAVAILABLE', message: '未读统计暂时不可用，请稍后重试' }, {
      status: 503,
      headers: privateHeaders,
    })
  }
}
