import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeBadgeReviewMonths } from '../lib/badge-review-months'

test('December card and December bar use the same bucket, not the busiest month', () => {
  const now = new Date('2026-12-01T00:00:00+08:00')
  const dates = [
    ...Array.from({ length: 17 }, () => new Date('2026-11-30T15:59:59.999Z')),
    ...Array.from({ length: 12 }, () => new Date('2026-11-30T16:00:00.000Z')),
  ]
  const review = summarizeBadgeReviewMonths(dates, now)
  assert.deepEqual(review.mostActiveMonth, { month: 11, count: 17 })
  assert.deepEqual(review.calendarMonth, { month: 12, count: 12 })
  assert.equal(review.calendarMonth, review.months[11])
  assert.equal(review.months.reduce((sum, row) => sum + row.count, 0), 29)
})

test('zero months stay zero and ties still resolve to the earliest month', () => {
  const now = new Date('2026-07-01T00:00:00+08:00')
  const review = summarizeBadgeReviewMonths([new Date('2026-01-03T00:00:00+08:00'), new Date('2026-02-01T00:00:00+08:00')], now)
  assert.deepEqual(review.mostActiveMonth, { month: 1, count: 1 })
  assert.deepEqual(review.calendarMonth, { month: 7, count: 0 })
})