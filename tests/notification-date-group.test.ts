import assert from 'node:assert/strict'
import test from 'node:test'
import { notificationDateGroup } from '../lib/notification-date-group'

test('notification labels use Beijing midnight, including across years', () => {
  const now = Date.parse('2026-12-31T16:30:00Z')
  assert.equal(notificationDateGroup('2026-12-31T16:00:00Z', now), 'today')
  assert.equal(notificationDateGroup('2026-12-31T15:59:59Z', now), 'yesterday')
  assert.equal(notificationDateGroup('2026-12-30T15:59:59Z', now), 'older')
  assert.equal(notificationDateGroup('bad input', now), 'older')
})
