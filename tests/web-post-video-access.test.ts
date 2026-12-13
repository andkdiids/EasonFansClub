import {test} from 'node:test'
import assert from 'node:assert/strict'
import {postVideoAccessScope} from '../lib/web-post-video-access'

test('video delivery checks post visibility, moderation, expiration and author state before opening storage', () => {
  const now = Date.parse('2026-12-13T09:00:00Z')
  const publicPost = {authorId: 'owner', isDeleted: false, status: 'PUBLISHED', publicationStatus: 'PUBLISHED',
    visibility: 'PUBLIC', moderationStatus: 'APPROVED', publishedAt: new Date(now - 1), expiresAt: null,
    User: {isDeleted: false, status: 'ACTIVE', Profile: {userId: 'owner'}}}
  assert.equal(postVideoAccessScope('owner', publicPost, undefined, now), 'PUBLIC')
  for (const changed of [{visibility: 'PRIVATE'}, {expiresAt: new Date(now)}, {moderationStatus: 'PENDING'},
    {publishedAt: null}, {publishedAt: new Date(now + 1)}, {publicationStatus: 'SCHEDULED'}]) {
    assert.equal(postVideoAccessScope('owner', {...publicPost, ...changed}, undefined, now), 'DENIED')
    assert.equal(postVideoAccessScope('owner', {...publicPost, ...changed}, 'owner', now), 'OWNER')
    assert.equal(postVideoAccessScope('owner', {...publicPost, ...changed}, 'other', now), 'ADMIN')
  }
  for (const changed of [{isDeleted: true}, {authorId: 'other'}, {User: {...publicPost.User, isDeleted: true}},
    {User: {...publicPost.User, status: 'SUSPENDED'}}, {User: {...publicPost.User, Profile: null}}]) {
    assert.equal(postVideoAccessScope('owner', {...publicPost, ...changed}, 'owner', now), 'DENIED')
  }
})
