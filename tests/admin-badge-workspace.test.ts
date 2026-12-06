import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EMPTY_BADGE_FILTERS, filterBadgeWorkspace, isLimitedBadge, paginateBadgeWorkspace, type BadgeWorkspaceRow } from '../app/admin/badges/badge-workspace'

const base: BadgeWorkspaceRow = { id: 'one', name: 'Read', code: 'B074', slug: 'read', isEnabled: true, visibility: 'PUBLIC', rarity: 'COMMON', grantType: 'AUTO', seriesId: 'songs', availabilityStatus: 'PERMANENT', availableFrom: null, availableUntil: null, createdAt: '2026-12-05T16:00:00.000Z', ownerCount: 5, ownershipStats: { rate: 2 }, sortOrder: 0 }

test('workspace composes number or name search with dates in Shanghai, series, and owner ranges', () => {
  const prior = { ...base, id: 'older', createdAt: '2026-12-05T15:59:59.000Z' }
  const result = filterBadgeWorkspace([base, prior], { ...EMPTY_BADGE_FILTERS, query: 'b074', seriesId: 'songs', minOwners: '5', maxOwners: '5', createdFrom: '2026-12-06', createdThrough: '2026-12-06' })
  assert.deepEqual(result.map((row) => row.id), ['one'])
})

test('limited availability and sorting use actual data and do not mutate input', () => {
  const namedLimited = { ...base, id: 'rarity', rarity: 'LIMITED', ownerCount: 2 }
  const windowed = { ...base, id: 'window', availableUntil: '2026-12-07T16:00:00.000Z', ownerCount: 9 }
  const all = [base, namedLimited, windowed]
  assert.equal(isLimitedBadge(base), false)
  assert.deepEqual(filterBadgeWorkspace(all, { ...EMPTY_BADGE_FILTERS, availability: 'LIMITED', order: 'ownerCount' }).map((b) => b.id), ['window', 'rarity'])
  assert.equal(all[0], base)
})

test('pagination clamps after filter or removal and handles an empty inventory', () => {
  assert.deepEqual(paginateBadgeWorkspace([], 3), { page: 1, pageCount: 1, rows: [] })
  assert.deepEqual(paginateBadgeWorkspace([1, 2, 3], 30, 2), { page: 2, pageCount: 2, rows: [3] })
})
