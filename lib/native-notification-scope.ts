import { Prisma } from '@prisma/client'
export type NativeNotificationScope='inbox'|'follow'
export function isNativeNotificationScope(value:unknown):value is NativeNotificationScope{return value==='inbox'||value==='follow'}
/** Follow is deliberately not Web application, which also contains duel and birthday notices. */
export function nativeNotificationScopeWhere(scope:NativeNotificationScope|undefined):Prisma.NotificationWhereInput {
 if(scope==='follow')return{type:{in:['FOLLOW','FRIEND_REQUEST']}}
 if(scope==='inbox')return{NOT:{OR:[{type:{in:['FOLLOW','FRIEND_REQUEST','PROFILE_BACKGROUND_LIKE']}},{type:{in:['LIKE','REPLY']},OR:[{link:null},{link:{not:{startsWith:'/feedback/'}}}]}]}}
 return{}
}
export function nativeNotificationScopeSql(scope:NativeNotificationScope|undefined){
 if(scope==='follow')return Prisma.raw("AND n.type IN ('FOLLOW','FRIEND_REQUEST')")
 if(scope==='inbox')return Prisma.raw("AND NOT (n.type IN ('FOLLOW','FRIEND_REQUEST','PROFILE_BACKGROUND_LIKE') OR (n.type IN ('LIKE','REPLY') AND (n.link IS NULL OR n.link NOT LIKE '/feedback/%')))" )
 return Prisma.empty
}
export function nativeSystemScopeWhere(scope:NativeNotificationScope|undefined):Prisma.SystemNotificationWhereInput{return scope==='follow'?{id:{in:[]}}:{}}
export function nativeSystemScopeSql(scope:NativeNotificationScope|undefined){return scope==='follow'?Prisma.raw('AND 1 = 0'):Prisma.empty}
