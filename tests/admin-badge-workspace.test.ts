import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EMPTY_BADGE_FILTERS, filterBadgeWorkspace, isLimitedBadge, paginateBadgeWorkspace, parseBadgeWorkspacePageSize, type BadgeWorkspaceRow } from '../app/admin/badges/badge-workspace'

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
  assert.deepEqual(paginateBadgeWorkspace([], 3), { page: 1, pageCount: 1, rows: [], first: 0, last: 0 })
  assert.deepEqual(paginateBadgeWorkspace(Array.from({ length: 51 }, (_, index) => index + 1), 30, 50), { page: 2, pageCount: 2, rows: [51], first: 51, last: 51 })
})

test('inventory defaults to fifty and each page size returns the full ordered result', () => {
  const inventory = Array.from({ length: 138 }, (_, index) => index + 1)
  const seventyEight = inventory.slice(0, 78)
  const firstPage = paginateBadgeWorkspace(seventyEight, 1)
  assert.equal(firstPage.rows.length, 50)
  assert.equal(firstPage.pageCount, 2)
  assert.equal(firstPage.last, 50)
  assert.deepEqual(paginateBadgeWorkspace(seventyEight, 2).rows, seventyEight.slice(50))
  for (const size of [50, 60, 120, 'all'] as const) {
    const first = paginateBadgeWorkspace(inventory, 1, size)
    const pages = Array.from({ length: first.pageCount }, (_, index) => paginateBadgeWorkspace(inventory, index + 1, size))
    assert.deepEqual(pages.flatMap(({ rows }) => rows), inventory)
    assert.equal(pages.at(-1)?.last, 138)
    assert.equal(first.rows.length, size === 'all' ? 138 : size)
  }
  assert.equal(parseBadgeWorkspacePageSize('all'), 'all')
  assert.equal(parseBadgeWorkspacePageSize('24'), 50)
  assert.equal(parseBadgeWorkspacePageSize('120'), 120)
  assert.equal(parseBadgeWorkspacePageSize('60'), 60)
  assert.equal(parseBadgeWorkspacePageSize('18'), 50)
  assert.equal(parseBadgeWorkspacePageSize(null), 50)
})
