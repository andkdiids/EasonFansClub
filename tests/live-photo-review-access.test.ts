import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mayViewLivePhoto } from '../lib/live-photo-access'

test('delegated reviewers can view only media attached to an undeleted pending post', () => {
  let posts: { Post: { isDeleted: boolean; moderationStatus: string; publicationStatus: string; visibility?: string } }[] = []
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
  posts[0].Post = { isDeleted: false, moderationStatus: 'APPROVED', publicationStatus: 'PUBLISHED', visibility: 'PUBLIC' }
  assert.ok(view(null))
})

test('「仅自己可见」帖子的实况照片不再对第三方开放', () => {
  const posts = [{ Post: { isDeleted: false, moderationStatus: 'APPROVED', publicationStatus: 'PUBLISHED', visibility: 'PRIVATE' } }]
  const view = (user: string | null, privileged = false, reviewer = false) => mayViewLivePhoto({ ownerId: 'owner', PostMedia: posts }, user, privileged, reviewer)

  assert.equal(view(null), false, '未登录访客不能读取私密帖子的实况照片')
  assert.equal(view('other'), false, '其他登录用户不能读取私密帖子的实况照片')
  assert.equal(view('reviewer', false, true), false, '审核权限不等同于作者授权')
  assert.ok(view('owner'), '作者本人仍可查看')
  assert.ok(view(null, true), '管理员受控访问保留')
})
