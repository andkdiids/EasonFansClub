import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BadgeOwnerFilterError, parseBadgeOwnerPage } from '../lib/badge-owner-page'

test('owner query matches UID and uses a closed Shanghai calendar range', () => {
  const result = parseBadgeOwnerPage(new URLSearchParams({ page: '2', q: ' 74727 ', from: '2026-12-06', through: '2026-12-06' }))
  assert.equal(result.uid, 74727)
  assert.equal(result.page, 2)
  assert.equal(result.start?.toISOString(), '2026-12-05T16:00:00.000Z')
  assert.equal(result.end?.toISOString(), '2026-12-06T16:00:00.000Z')
})

test('owner query rejects inverted or impossible dates and clamps indexing', () => {
  assert.throws(() => parseBadgeOwnerPage(new URLSearchParams({ from: '2026-02-30' })), BadgeOwnerFilterError)
  assert.throws(() => parseBadgeOwnerPage(new URLSearchParams({ from: '2026-12-06', through: '2026-12-05' })), BadgeOwnerFilterError)
  assert.equal(parseBadgeOwnerPage(new URLSearchParams({ page: '20000', q: '123abc' })).page, 10000)
  assert.equal(parseBadgeOwnerPage(new URLSearchParams({ q: '123abc' })).uid, undefined)
})
