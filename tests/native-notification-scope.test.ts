import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {nativeNotificationScopeWhere,nativeNotificationScopeSql,nativeSystemScopeWhere,nativeSystemScopeSql} from '../lib/native-notification-scope'

test('native follow excludes duel, birthdays and other personal notices; inbox scope excludes only moved social rows and preserves feedback',()=>{
 assert.deepEqual(nativeNotificationScopeWhere('follow'),{type:{in:['FOLLOW','FRIEND_REQUEST']}})
 assert.deepEqual(nativeSystemScopeWhere('follow'),{id:{in:[]}})
 assert.deepEqual(nativeNotificationScopeWhere(undefined),{})
 assert.deepEqual(nativeSystemScopeWhere('inbox'),{})
 const inbox=JSON.stringify(nativeNotificationScopeWhere('inbox'));assert.match(inbox,/PROFILE_BACKGROUND_LIKE/);assert.match(inbox,/LIKE.*REPLY/);assert.match(inbox,/feedback/);assert.doesNotMatch(inbox,/ACTIVITY|BIRTHDAY_GREETING|REVIEW/)
 assert.match(nativeNotificationScopeSql('inbox').sql,/NOT.*LIKE.*REPLY.*feedback/);assert.doesNotMatch(nativeNotificationScopeSql('inbox').sql,/ACTIVITY|BIRTHDAY_GREETING/)
 assert.match(nativeSystemScopeSql('follow').sql,/AND 1 = 0/)
 const src=readFileSync('lib/notifications.ts','utf8');assert.match(src,/nativeNotificationScopeWhere\(options.nativeScope\)/);assert.match(src,/nativeNotificationScopeSql\(options.nativeScope\)/);assert.match(src,/nativeScope!=='follow'&&projection.canPostReview/);assert.match(src,/nativeScope!=='follow'\)await tx.feedback.updateMany/)
 const route=readFileSync('app/api/notifications/native-scope/read-all/route.ts','utf8');assert.match(route,/requireRequestUser\(request\)/);assert.match(route,/rejectInvalidRequestOrigin\(request\)/);assert.match(route,/isNativeNotificationScope\(scope\)/);assert.match(route,/markScopedUnifiedNotificationsRead\(guard.user.id,cutoff,false,scope\)/)
})
