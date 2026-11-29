import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mayViewLivePhoto } from '../lib/live-photo-access'

test('delegated reviewers can view only media attached to an undeleted pending post', () => {
  let posts: { Post: { isDeleted: boolean; moderationStatus: string; publicationStatus: string } }[] = []
  const view = (user: string | null, privileged = false, reviewer = false) => mayViewLivePhoto({ ownerId: 'owner', PostMedia: posts }, user, privileged, reviewer)

  assert.equal(view('reviewer', false, true), false, 'an unsubmitted upload remains private')
  posts = [{ Post: { isDeleted: false, moderationStatus: 'PENDING', publicationStatus: 'DRAFT' } }]
  assert.equal(view(null), false)
  assert.equal(view('other'), false)
  assert.ok(view('reviewer', false, true))
  assert.ok(view('owner'))
  posts[0].Post.isDeleted = true
  assert.equal(view('reviewer', false, true), false)
  posts[0].Post = { isDeleted: false, moderationStatus: 'REJECTED', publicationStatus: 'DRAFT' }
  assert.equal(view('reviewer', false, true), false)
  posts[0].Post = { isDeleted: false, moderationStatus: 'APPROVED', publicationStatus: 'PUBLISHED' }
  assert.ok(view(null))
})
