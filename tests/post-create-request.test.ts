import assert from 'node:assert/strict'
import test from 'node:test'
import { postIdForCreateRequest } from '../lib/post-create-request'

const requestKey = '7d7f887d-ef36-4c56-9644-3a069805a381'

test('one creation intent maps to one compatible post ID and is scoped to the authenticated author', () => {
  const id = postIdForCreateRequest('viewer-one', requestKey)
  assert.match(id!, /^cp[a-f0-9]{23}$/)
  assert.equal(postIdForCreateRequest('viewer-one', requestKey.toUpperCase()), id)
  assert.notEqual(postIdForCreateRequest('viewer-two', requestKey), id)
  assert.notEqual(postIdForCreateRequest('viewer-one', '7d7f887d-ef36-4c56-9644-3a069805a382'), id)
})

test('only a well-formed UUID v4 can opt in to create replay', () => {
  for (const invalid of ['', 'x'.repeat(200), '7d7f887d-ef36-1c56-9644-3a069805a381', '7d7f887d-ef36-4c56-0644-3a069805a381']) {
    assert.equal(postIdForCreateRequest('viewer-one', invalid), null)
  }
})
