import assert from 'node:assert/strict'
import test from 'node:test'
import { isNotificationCategory, notificationCategoryValues, parseNotificationCategory } from '../lib/notification-categories'

test('read mutations accept only canonical categories, never navigation fallbacks', () => {
  for (const category of notificationCategoryValues) {
    assert.equal(isNotificationCategory(category), true)
  }
  for (const invalid of [null, undefined, 0, [], 'friend', 'ALL', 'bad', ' all', '']) {
    assert.equal(isNotificationCategory(invalid), false)
  }
  assert.equal(parseNotificationCategory('friend'), 'application')
  assert.equal(parseNotificationCategory('bad'), 'all')
})
