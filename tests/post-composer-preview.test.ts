import { mergeRestoredPostDraft, normalizeServerPostDraft, parseDraftPublishSettings } from '../lib/post-draft'
import { markForumComposerSource, markSavedDraftForumReturn, consumeSavedDraftForumReturn, savedDraftForumHref } from '../lib/post-draft-forum-return'
import assert from 'node:assert/strict'
import test from 'node:test'
import { postIdForCreateRequest } from '../lib/post-create-request'
import { previewPostIdForCreateRequest } from '../lib/post-create-request-shared'
import { textCoverForPost } from '../lib/text-post-artistic-cover'

test('composer cover preview derives the exact future post/template without any network or write', async () => {
  const key = 'db2819ea-c7ed-41df-9f6e-1ad976570dd8'
  const identity = 'draft-account-中文'
  const preview = await previewPostIdForCreateRequest(identity, key.toUpperCase())
  const posted = postIdForCreateRequest(identity, key)
  assert.ok(preview && posted)
  assert.equal(preview, posted)
  assert.deepEqual(textCoverForPost(preview), textCoverForPost(posted))
  assert.notEqual(await previewPostIdForCreateRequest('another-account', key), posted)
  assert.equal(await previewPostIdForCreateRequest(identity, 'not-a-request-key'), null)
})

test('cloud draft preserves private scheduled settings while historical payloads still parse', () => {
  const draft = { id: 'draft-1', version: 2, updatedAt: '2026-12-08T19:00:00Z', title: 'title', content: 'body' }
  const publication = { visibility: 'PRIVATE', mode: 'SCHEDULED', scheduledLocal: '2026-12-09T09:30' }
  assert.equal(normalizeServerPostDraft(draft)?.publishSettings, undefined)
  assert.deepEqual(normalizeServerPostDraft({ ...draft, publishSettings: publication })?.publishSettings, publication)
  const stored = normalizeServerPostDraft({ ...draft, publishSettings: publication })!
  const baseline = normalizeServerPostDraft(draft)!
  assert.deepEqual(mergeRestoredPostDraft(stored, baseline, baseline).publishSettings, publication)
  assert.equal(parseDraftPublishSettings({ ...publication, scheduledLocal: '2026-02-30T10:00' }), undefined)
  assert.equal(parseDraftPublishSettings({ ...publication, visibility: 'FRIENDS' }), undefined)
})

test('cloud-save return restores the original forum position only once and only for the same viewer and route', () => {
  const values = new Map<string, string>()
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  } as Storage
  const route = '/forum?board=music'
  assert.equal(savedDraftForumHref('https://evil.example/forum'), '/forum')
  assert.equal(savedDraftForumHref('/forum-extra'), '/forum')
  assert.equal(savedDraftForumHref(route + '#composer'), route)
  markForumComposerSource(storage, 'viewer:one', route, 1740, 1000)
  assert.deepEqual(markSavedDraftForumReturn(storage, 'viewer:one', route, 3000), { route, restoreScroll: true })
  assert.equal(consumeSavedDraftForumReturn(storage, 'viewer:two', route, 3001), null)
  assert.equal(consumeSavedDraftForumReturn(storage, 'viewer:one', '/forum', 3001), null)
  assert.equal(consumeSavedDraftForumReturn(storage, 'viewer:one', route, 3001)?.y, 1740)
  assert.equal(consumeSavedDraftForumReturn(storage, 'viewer:one', route, 3001), null)
  // A cloud draft deep link cannot silently take the user to an arbitrary filtered feed.
  assert.deepEqual(markSavedDraftForumReturn(storage, 'viewer:one', route, 4000), { route: '/forum', restoreScroll: false })
  assert.equal(consumeSavedDraftForumReturn(storage, 'viewer:one', '/forum', 4001)?.y, null)
})
