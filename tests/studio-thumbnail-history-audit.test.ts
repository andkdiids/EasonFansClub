import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeStudioThumbnailHistory } from '../lib/studio/thumbnail-history-audit'

const artwork = { version: 1, tool: 'beads', pattern: { width: 2, height: 1, palette: [{ hex: '#123456' }], cells: [0, -1] } }
const base = { toolSlug: 'beads', visibility: 'PUBLIC', reviewStatus: 'APPROVED', userActive: true,
  thumbnailUrl: null, physicalCoverImage: null, data: artwork }

test('thumbnail history audit records count-only results and never touches the original', () => {
  const rows = [
    base,
    { ...base, id: 'sensitive-row-id', data: { ...artwork, pattern: { ...artwork.pattern, cells: [-1, -1] } } },
    { ...base, data: null },
    { ...base, data: { ...artwork, pattern: { ...artwork.pattern, cells: [0] } } },
    { ...base, data: { ...artwork, pattern: { ...artwork.pattern, palette: [{ hex: 'invalid' }] } } },
    { ...base, thumbnailUrl: 'studio-thumb:v1:' + 'a'.repeat(64) },
    { ...base, thumbnailUrl: 'https://unknown.test/possibly-valid.jpg' },
    { ...base, physicalCoverImage: '/a-real-original.png' },
    { ...base, thumbnailUrl: ' ' },
    { ...base, visibility: 'PRIVATE' },
    { ...base, visibility: 'UNLISTED' },
    { ...base, reviewStatus: 'PENDING' },
    { ...base, reviewStatus: 'REJECTED' },
    { ...base, userActive: false },
    { ...base, toolSlug: 'avatar-frame' },
  ]
  const originals = JSON.stringify(rows)
  const result = summarizeStudioThumbnailHistory(rows)
  assert.deepEqual(result, { eligible: 2, 'existing-or-ambiguous-cover': 3, 'outside-public-scope': 6,
    'missing-original': 1, 'invalid-grid': 1, 'invalid-color': 1, 'empty-original': 1 })
  assert.equal(JSON.stringify(rows), originals)
  assert.doesNotMatch(JSON.stringify(result), /https|row-id|123456/)
  assert.deepEqual(summarizeStudioThumbnailHistory(rows), result)
})

test('thumbnail history audit rejects a page larger than the hard batch limit', () => {
  assert.equal(summarizeStudioThumbnailHistory(Array(100).fill(base)).eligible, 100)
  assert.throws(() => summarizeStudioThumbnailHistory(Array(101).fill(base)), /exceeds 100/)
})
