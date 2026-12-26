import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')
const helper = read('lib/like-notifications.ts')
const notifications = read('lib/notifications.ts')
const postLikeRoute = read('app/api/posts/[postId]/like/route.ts')
const replyLikeRoute = read('app/api/replies/[replyId]/like/route.ts')
const notificationsRoute = read('app/api/notifications/route.ts')
const client = read('app/notifications/NotificationsClient.tsx')

test('帖子和评论点赞使用不同的稳定聚合 key，并通过 upsert 保持一条通知', () => {
  assert.match(helper, /return `\$\{LIKE_NOTIFICATION_KEY_PREFIX\}\$\{kind\}:\$\{id\}`/)
  assert.match(helper, /upsertNotificationWithDb\(/)
  assert.match(read('lib/notification-write.ts'), /db\.notification\.upsert\(/)
  assert.match(postLikeRoute, /target: \{[\s\S]*kind: 'post' as const,[\s\S]*id: postId/)
  assert.match(replyLikeRoute, /target: \{[\s\S]*kind: 'reply',[\s\S]*id: reply\.id/)
  assert.match(replyLikeRoute, /target: \{ kind: 'reply', id: reply\.id, link: `\/posts\/\$\{reply\.postId\}\?focus=\$\{reply\.id\}` \}/)
})

test('聚合通知人数来自 Like/ReplyLike，列表读取不会改写聚合通知', () => {
  assert.match(helper, /tx\.like\.count\(/)
  assert.match(helper, /tx\.replyLike\.count\(/)
  assert.doesNotMatch(notifications, /reconcileLikeNotifications\(userId\)/)
  assert.match(notifications, /loadLikeNotificationStats\(likeTargets\)/)
  assert.match(notifications, /formatLikeNotificationText\(actorName, likeCount, likeTarget\.kind\)/)
  assert.match(helper, /if \(snapshot\.count === 0\)/)
})

test('点击通知先等待已读，再跳转；聚合项按一条通知更新未读状态', () => {
  assert.match(client, /await markRead\(item\)/)
  assert.match(client, /await navigateToNotification\(item, [^)]*\)/,
    '点击通知仍先等待已读再跳转；第二参数只是当前条目已解析的目标')
  assert.match(client, /updateSummary\(\(current\) => decrementUnreadSummary\(current, \[item\]\)\)/)
})

test('点赞通知对账有界且通知事务不再并发读取两条查询', () => {
  assert.match(helper, /const rows = await tx\.notification\.findMany\(/)
  assert.match(helper, /take: MAX_LEGACY_NOTIFICATIONS_PER_TARGET/)
  assert.doesNotMatch(helper, /Promise\.all\(\[[\s\S]*tx\.notification\.findUnique/)
  assert.match(helper, /take: MAX_LIKE_RECONCILIATION_ROWS/)
  assert.match(helper, /slice\(0, MAX_LIKE_RECONCILIATION_TARGETS\)/)
  assert.doesNotMatch(notifications, /scheduleNotificationReconciliation|reconcileStalePersonalNotifications/)
})

test('清除全部由服务端按当前用户全量删除，不依赖当前页 ids', () => {
  assert.match(notificationsRoute, /const clearAll = body\?\.all === true/)
  assert.match(notificationsRoute, /if \(clearAll\) \{\s*const result = await prisma\.notification\.deleteMany\(\{\s*where: \{ recipientId: guard\.user\.id, \.\.\.clearable \}/)
  assert.match(notificationsRoute, /const clearable = .*POST_REVIEW_AGGREGATE_KEY.*NOT: legacyPostReviewWhere/)
  assert.match(notificationsRoute, /EXPLICIT_CLEAR_INTENT_REQUIRED.*status: 400/)
  assert.match(notificationsRoute, /id: \{ in: ids \}, \.\.\.clearable/)
  assert.match(client, /body: JSON\.stringify\(\{ all: true \}\)/)
  assert.match(client, /setNotifications\(\(current\) => current\.filter\(isPostReviewAggregate\)\)/)
  assert.match(client, /await Promise\.all\(\[refreshNotifications\(\), refreshUnreadSummary\(\)\]\)/)
})
