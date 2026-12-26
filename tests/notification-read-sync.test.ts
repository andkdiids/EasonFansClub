import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const read = (path: string) => readFileSync(path, 'utf8')

test('通知卡片、乐观计数和返回页面使用同一 readAt 已读状态', () => {
  const client = read('app/notifications/NotificationsClient.tsx')

  assert.match(client, /function isNotificationRead\(item: UnifiedNotification\)/)
  assert.match(client, /isNotificationRead\(item\) \? 'is-read' : 'is-unread'/)
  assert.match(client, /updateSummary\(\(current\) => decrementUnreadSummary\(current, \[item\]\)\)/)
  assert.match(client, /notificationReadMemory\.put[\s\S]*persistOptimisticRead\(viewerId, itemKey, safeReadAt \?\? optimisticReadAt\)/)
  assert.match(client, /notificationStorageKey\(OPTIMISTIC_READ_STORAGE_KEY, viewerId\)/)
  assert.match(client, /notificationStorageKey\(DISMISSED_SYSTEM_STORAGE_KEY, viewerId\)/)
  assert.match(client, /window\.addEventListener\('pageshow', sync\)/)
  assert.doesNotMatch(client, /window\.addEventListener\('unread-summary:refresh', sync\)/)
  assert.match(client, /shouldRefreshNotificationList/)
  assert.match(client, /new URLSearchParams\(\{ page: String\(currentPage\), pageSize: String\(NOTIFICATION_LIST_PAGE_SIZE\), order: 'time' \}\)/)
  assert.match(client, /fetch\(`\/api\/notifications\?\$\{params\.toString\(\)\}`,[\s\S]*cache: 'no-store'/)
  assert.match(client, /mergeServerNotifications\(initialNotifications, initialPagination\)/)
  assert.match(client, /await Promise\.all\(\[refreshNotifications\(\), refreshUnreadSummary\(\)\]\)/)
  assert.match(client, /matchesItem\(row\) && row\.readAt === optimisticReadAt/)
})

test('通知列表 API 禁止缓存，返回服务端最新已读字段', () => {
  const route = read('app/api/notifications/route.ts')
  const service = read('lib/notifications.ts')

  assert.match(route, /export const dynamic = 'force-dynamic'/)
  assert.match(route, /Cache-Control.*private, no-store/)
  assert.match(route, /totalPages/)
  assert.match(route, /pageSize/)
  assert.match(service, /isRead: Boolean\(item\.readAt\)/)
  assert.match(service, /read: Boolean\(item\.readAt\)/)
  assert.match(service, /readAt: item\.readAt/)
  assert.match(service, /CASE WHEN n\.readAt IS NULL THEN 0 ELSE 1 END AS isRead/)
})
