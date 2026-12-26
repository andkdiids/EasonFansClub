import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { buildUnreadSummary } from '../lib/notifications'

const read = (path: string) => readFileSync(path, 'utf8')

test('unread summary counts full database categories as notification items', () => {
  const summary = buildUnreadSummary({
    replies: 2,
    likes: 1,
    friendRequests: 1,
    messages: 0,
    feedback: 0,
    system: 1,
    review: 0,
  }, 0, 0)

  assert.equal(summary.total, 5)
  assert.equal(summary.notifications, 5)
  assert.equal(summary.replies, 2)
  assert.equal(summary.likes, 1)
  assert.equal(summary.friendRequests, 1)
  assert.equal(summary.system, 1)
})

test('summary is independent of notification pagination', () => {
  const summary = buildUnreadSummary({
    replies: 45,
    likes: 0,
    friendRequests: 0,
    messages: 0,
    feedback: 0,
    system: 0,
  }, 0, 0)

  assert.equal(summary.total, 45)
  assert.equal(summary.replies, 45)
})

test('all unread sources use the same readAt authority and preserve failures', () => {
  const service = read('lib/notifications.ts')
  const layout = read('app/layout.tsx')
  const summaryRoute = read('app/api/notifications/unread-summary/route.ts')
  const countRoute = read('app/api/notifications/unread-count/route.ts')
  const provider = read('components/NotificationProvider.tsx')

  assert.match(service, /readAt: null/)
  assert.match(service, /AND n\.readAt IS NULL/)
  assert.match(service, /export async function getUnreadNotificationCount\(userId: string, canReview = false\)[\s\S]*getUnreadSummary\(userId, canReview\)/)
  assert.match(layout, /adminPermission === null \? null : await getUnreadSummary\(sessionUser\.id, canAccessAdmin\)\.catch/)
  assert.doesNotMatch(summaryRoute, /hasAdminPermission\(guard\.user\)\.catch/)
  assert.doesNotMatch(countRoute, /hasAdminPermission\(guard\.user\)\.catch/)
  assert.match(layout, /layout\.unread-summary/)
  assert.match(summaryRoute, /UNREAD_SUMMARY_UNAVAILABLE/)
  assert.match(summaryRoute, /status: 503/)
  assert.match(countRoute, /UNREAD_SUMMARY_UNAVAILABLE/)
  const realtimeClient = read('lib/realtime-client.ts')
  assert.doesNotMatch(provider, /fetch\('\/api\/notifications\/unread-summary'/)
  assert.match(realtimeClient, /fetch\('\/api\/notifications\/unread-summary',[\s\S]*cache: 'no-store'/)
  assert.match(realtimeClient, /if \(!response\.ok\) return/)
})

test('unread-summary and list stay read-only while summary requests are deduplicated', () => {
  const service = read('lib/notifications.ts')
  const summaryStart = service.indexOf('async function loadUnreadSummary')
  const summaryEnd = service.indexOf('export async function getUnreadNotificationCount')
  assert.ok(summaryStart >= 0)
  const summary = service.slice(summaryStart, summaryEnd)

  assert.doesNotMatch(summary, /reconcileLikeNotifications|reconcileStalePersonalNotifications/)
  assert.match(service, /unreadSummaryInFlight/)
  assert.doesNotMatch(service, /scheduleNotificationReconciliation/)
})

test('mark-all-read and clear-all are server-side full-user operations', () => {
  const service = read('lib/notifications.ts')
  const route = read('app/api/notifications/route.ts')

  assert.match(service, /markAllUnifiedNotificationsRead\(userId: string, cutoff = new Date\(\), canReview = false\)/)
  assert.match(service, /readAt: null[\s\S]*data: \{ isRead: true, readAt: now \}/)
  assert.match(route, /const clearAll = body\?\.all === true/)
  assert.match(route, /notification\.deleteMany\(\{[\s\S]*where: \{ recipientId: guard\.user\.id, \.\.\.clearable \}/)
  assert.match(route, /const clearable = .*POST_REVIEW_AGGREGATE_KEY.*NOT: legacyPostReviewWhere/)
  assert.match(route, /id: \{ in: ids \}, \.\.\.clearable/)
})
