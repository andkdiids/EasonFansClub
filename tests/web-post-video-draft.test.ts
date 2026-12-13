import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseRequestedWebPostVideoIds, postVideoSourcesFromCover} from '../lib/web-post-video-references'
import {DraftVideoUnavailable, retainAddedDraftVideos} from '../lib/web-post-video-draft'
import {hasMeaningfulPostDraftContent, mergeRestoredPostDraft, parsePostDraftPayload, serializePostDraftPayload} from '../lib/post-draft'

const id = '11111111-2222-4333-8444-555555555555'
const other = '66666666-7777-4888-8999-aaaaaaaaaaaa'

test('draft video IDs survive restore; legacy records and explicit clear remain distinct', () => {
  const baseline = parsePostDraftPayload({})!
  const restored = parsePostDraftPayload({videoAssetIds: [id]})!
  assert.equal(serializePostDraftPayload(baseline).videoAssetIds, undefined)
  assert.deepEqual(serializePostDraftPayload(restored).videoAssetIds, [id])
  assert.equal(hasMeaningfulPostDraftContent(restored), true)
  assert.deepEqual(mergeRestoredPostDraft(restored, baseline, baseline).videoAssetIds, [id])
  const cleared = {...baseline, videoAssetIds: []}
  assert.deepEqual(mergeRestoredPostDraft(restored, cleared, baseline).videoAssetIds, [])
  assert.throws(() => parseRequestedWebPostVideoIds([id, id]))
  assert.throws(() => parseRequestedWebPostVideoIds(['https://example.com/private']))
  assert.equal(postVideoSourcesFromCover('/api/media/post-video/' + id + '/cover')?.id, id)
  assert.equal(postVideoSourcesFromCover('https://example.com/api/media/post-video/' + id + '/cover'), null)
})

test('drafts retain only durably received pending or ready video objects scoped to their owner', async () => {
  const calls: unknown[] = []
  const now = new Date('2026-12-13T08:30:00Z')
  let rowCount = 1
  const tx = {webPostVideoAsset: {updateMany: async (query: unknown) => {calls.push(query); return {count: rowCount}}}} as unknown as Parameters<typeof retainAddedDraftVideos>[0]
  await retainAddedDraftVideos(tx, 'author', undefined, [id], now)
  await retainAddedDraftVideos(tx, 'author', [], [id], now)
  await retainAddedDraftVideos(tx, 'author', [id], [id], now)
  assert.equal(calls.length, 0)
  await retainAddedDraftVideos(tx, 'author', [id, other], [id], now)
  assert.deepEqual(calls, [{where: {id: {in: [other]}, ownerId: 'author', consumedByPostId: null,
    expiresAt: {gt: now}, OR: [{state: 'READY', videoKey: {not: null}, coverKey: {not: null}},
      {state: {in: ['QUEUED', 'PROCESSING']}, uploadId: {not: null}}]},
    data: {expiresAt: new Date('2026-12-20T08:30:00Z')}}])
  rowCount = 0
  await assert.rejects(retainAddedDraftVideos(tx, 'different-author', [other], [], now), DraftVideoUnavailable)
})
