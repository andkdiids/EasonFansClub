import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')

test('only an explicit alternative action sends the bulk POST; it never zeros the shared summary', () => {
  const client = read('app/notifications/NotificationsClient.tsx')
  assert.doesNotMatch(client, /acknowledgeEntry|entryReadCandidate|zeroSummary/)
  assert.match(client, /async function markAllRead\(\) \{\s*await markBatchRead\(\)/)
  assert.match(client, /async function markBatchRead\(category\?: NotificationCategory\) \{\s*if \(accountRetiredRef\.current \|\| categoryReadPending\.current\) return\s*categoryReadPending\.current = true/)
  assert.match(client, /fetch\(url, \{ method: 'POST', keepalive: true \}\)/)
  assert.match(client, /if \(!response\.ok \|\| data\?\.ok !== true\)[\s\S]*?await Promise\.all\(\[refreshNotifications\(\), refreshUnreadSummary\(\)\]\)/)
  assert.match(client, /disabled=\{isMarkingAllRead \|\| isMarkingCategoryRead \|\| unreadCount === null \|\| unreadCount === 0\}/)
  assert.match(client, /router\.push\(url\.pathname \+ url\.search \+ url\.hash\)/)
  for (const path of ['app/posts/[postId]/page.tsx', 'app/clinic/[recordId]/page.tsx', 'app/user/[uid]/wall/page.tsx', 'app/checkin/page.tsx']) {
    assert.match(read(path), /if \([^\n]+notificationEntry !== '1'/)
  }
})

test('bulk read is authenticated, scoped to request start, and does not mutate from a list request', () => {
  const service = read('lib/notifications.ts')
  const route = read('app/api/notifications/read-all/route.ts')
  const listRoute = read('app/api/notifications/route.ts')
  assert.match(route, /const cutoff = new Date\(\)\s+const guard = await requireRequestUser\(request\)/)
  assert.match(route, /await markAllUnifiedNotificationsRead\(guard\.user\.id, cutoff, canReview\)/)
  assert.match(service, /where: getUnreadNotificationWhere\(userId, \{ AND: \[getNotificationCategoryFilter\('all', canReview\), visibility,nativeNotificationScopeWhere\(nativeScope\)\], createdAt: \{ lt: cutoff \}, updatedAt: \{ lt: cutoff \} \}\)/)
  assert.match(service, /prisma\.\$transaction\(async tx => \{[\s\S]*markPostReviewAggregateRead\(tx, userId, \{ cutoff, now \}\)/)
  assert.doesNotMatch(service, /scheduleNotificationReconciliation/)
  assert.match(listRoute, /mode === 'visible'[\s\S]*?receipts: \[\]/)
  assert.match(listRoute, /body\?\.all !== true.*EXPLICIT_READ_INTENT_REQUIRED/)
  assert.match(read('components/NotificationProvider.tsx'), /export function useNotificationSummary\(\)/)
  assert.match(read('components/layout/AppShell.tsx'), /const \{ summary: currentUnreadSummary, summaryAvailable \} = useNotificationSummary\(\)/)
})
