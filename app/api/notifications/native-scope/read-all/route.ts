import { NextResponse } from 'next/server'
import { isNativeNotificationScope } from '@/lib/native-notification-scope'
import { getNativeNotificationScopeUnreadCount,markScopedUnifiedNotificationsRead } from '@/lib/notifications'
import { emitRealtime } from '@/lib/realtime'
import { enforceApiRateLimit,rejectInvalidRequestOrigin,requireRequestUser } from '@/lib/security'
import { logNotificationError } from '@/lib/notification-errors'
export const dynamic='force-dynamic'
const headers={'Cache-Control':'private, no-store, max-age=0',Vary:'Cookie, Authorization'}
export async function POST(request:Request){
 const cutoff=new Date()
 const invalid=rejectInvalidRequestOrigin(request);if(invalid)return invalid
 const guard=await requireRequestUser(request);if(!guard.user)return guard.response
 const scope=new URL(request.url).searchParams.get('scope')
 if(!isNativeNotificationScope(scope))return NextResponse.json({ok:false,code:'INVALID_NATIVE_SCOPE'},{status:400,headers})
 const limited=await enforceApiRateLimit(request,guard.user.id,{endpoint:'/api/notifications/native-scope/read-all',ip:{limit:120,windowSeconds:60},user:{limit:60,windowSeconds:60}});if(limited)return limited
 try{await markScopedUnifiedNotificationsRead(guard.user.id,cutoff,false,scope);emitRealtime(guard.user.id,'notification');const unreadCount=await getNativeNotificationScopeUnreadCount(guard.user.id,scope).catch(()=>undefined);return NextResponse.json({ok:true,nativeScope:scope,unreadCount},{headers})}
 catch(error){logNotificationError('native-scope.read-all',{userId:guard.user.id,scope},error);return NextResponse.json({ok:false,code:'NOTIFICATIONS_ACTION_UNAVAILABLE'},{status:503,headers})}
}
