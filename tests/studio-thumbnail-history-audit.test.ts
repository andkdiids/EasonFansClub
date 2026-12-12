import assert from 'node:assert/strict'
import test from 'node:test'
import { createLegacyStudioCoverInspector } from '../lib/studio/thumbnail-history-legacy-cover'
import { inspectLegacyStudioThumbnailPage } from '../lib/studio/thumbnail-history-reader'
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


test('legacy Studio audit scopes object metadata, never repairs ambiguous covers, and bounds the exported census', async () => {
  const baseUrl = 'https://media.example.invalid/public'
  const key = 'studio/projects/owner1/project1/0123456789abcdef01234567.webp'
  const url = baseUrl + '/' + key
  const owner = { userId: 'owner1', id: 'project1', thumbnailUrl: url, physicalCoverImage: null }
  const calls: string[] = []
  const inspect = createLegacyStudioCoverInspector([baseUrl], async k => { calls.push(k); return 'missing' })
  assert.equal(await inspect({ ...owner, physicalCoverImage: url }), 'confirmed-missing')
  assert.deepEqual(calls, [key])
  for (const other of [
    url + '?download', url.replace('project1', 'project2'), url.replace('owner1', 'owner2'),
    url.replace('.invalid', '.invalid.evil.invalid'), url.replace('project1', '%70roject1'),
    baseUrl + '/arbitrary-physical-cover.webp', 'http://media.example.invalid/public/' + key,
    url.replace('/project1/', '/project1/../project1/'),
  ]) assert.equal(await inspect({ ...owner, physicalCoverImage: other }), 'unverified')
  assert.deepEqual(calls, [key])
  assert.equal(await createLegacyStudioCoverInspector([baseUrl], async () => 'present')(owner), 'present')
  assert.equal(await createLegacyStudioCoverInspector([baseUrl], async () => 'unknown')(owner), 'unverified')
  assert.equal(await createLegacyStudioCoverInspector([baseUrl], async () => { throw new Error() })(owner), 'unverified')
  assert.throws(() => createLegacyStudioCoverInspector(['http://localhost'], async () => 'unknown'))
  const reader = { studioProject: { findMany: async (query: Record<string, unknown>) => {
    assert.deepEqual(query.select, { id: true, userId: true, thumbnailUrl: true, physicalCoverImage: true })
    assert.deepEqual(query.orderBy, { id: 'asc' })
    assert.equal(query.take, 1)
    assert.match(JSON.stringify(query.where), /PUBLIC.*APPROVED.*ACTIVE/)
    return [owner]
  } } } as unknown as Parameters<typeof inspectLegacyStudioThumbnailPage>[0]
  const page = await inspectLegacyStudioThumbnailPage(reader, inspect, { cutoff: new Date('2026-12-01'), limit: 1 })
  assert.equal(page.counts['confirmed-missing'], 1)
  assert.equal(page.next, 'project1')
  assert.doesNotMatch(JSON.stringify(page.counts), /project1|owner1|https/)
  await assert.rejects(inspectLegacyStudioThumbnailPage(reader, inspect, { cutoff: new Date(), limit: 26 }), /page limit/)
})
