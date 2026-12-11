import assert from 'node:assert/strict'
import test from 'node:test'
import { getRecentActivityPage, unavailablePostStatus } from '../lib/recent-activity'
import type { Prisma } from '@prisma/client'

type Db = NonNullable<Parameters<typeof getRecentActivityPage>[1]>
const asDb = (delegates: object) => delegates as Db
function track<T, U>(reader: (args: T) => Promise<U>) {
  const calls: T[] = []
  const run = async (args: T) => {
    calls.push(args)
    return reader(args)
  }
  return Object.assign(run, { calls })
}

const now = new Date('2026-12-11T02:00:00Z')
const when = new Date('2026-12-11T01:00:00Z')

const visiblePost = {
  id: 'visible',
  title: 'visible title',
  content: 'public text',
  richContent: null,
  moderationStatus: 'APPROVED',
  User: { id: 'another', uid: 42, nickname: 'public author', usernameModerationStatus: 'NORMAL', nicknameModerationStatus: 'NORMAL', nicknameViolationDisplay: null, avatarUrl: null, Profile: { avatarUrl: null } },
  Board: { slug: 'forum', name: 'forum' },
  PostMedia: [],
}

test('footprint paginates own likes before hydrating accessible posts; restricted cards contain no post data', async () => {
  const likeCount = track(async (args: Prisma.LikeCountArgs) => args.where?.userId === 'viewer' ? 23 : 0)
  const likes = track(async (args: Prisma.LikeFindManyArgs) => args.where?.userId === 'viewer' ? [
    { id: 'like-expired', postId: 'expired', createdAt: when },
    { id: 'like-private', postId: 'hidden-private', createdAt: when },
    { id: 'like-deleted', postId: 'deleted', createdAt: when },
    { id: 'like-visible', postId: 'visible', createdAt: when },
  ] : [])
  const posts = track(async ({ select }: Prisma.PostFindManyArgs) =>
    select?.content ? [visiblePost] : [
      { id: 'expired', isDeleted: false, expiresAt: now, moderationStatus: 'APPROVED' },
      { id: 'hidden-private', isDeleted: false, expiresAt: null, moderationStatus: 'APPROVED' },
      { id: 'deleted', isDeleted: true, expiresAt: null, moderationStatus: 'APPROVED' },
    ],
  )
  const result = await getRecentActivityPage({ userId: 'viewer', tab: 'likes', range: 'today', page: 2, now }, asDb({ like: { count: likeCount, findMany: likes }, post: { findMany: posts } }))
  assert.equal(posts.calls.length, 2)
  assert.equal(result.total, 23)
  assert.equal(likes.calls[0]?.skip, 20)
  assert.deepEqual(likeCount.calls[0]?.where, likes.calls[0]?.where)
  assert.equal(likes.calls[0]?.where?.userId, 'viewer')
  assert.ok(!('Post' in (likes.calls[0]?.where ?? {})))
  const fullQuery = posts.calls.find(query => query.select?.content) as { where?: unknown }
  assert.match(JSON.stringify(fullQuery.where), /"visibility":"PRIVATE","authorId":"viewer"/)
  assert.deepEqual(result.items.slice(0, 3).map(item => item.postStatus), ['EXPIRED', 'UNAVAILABLE', 'DELETED'])
  for (const item of result.items.slice(0, 3)) {
    assert.deepEqual(Object.keys(item).sort(), ['id', 'kind', 'occurredAt', 'post', 'postStatus'])
    assert.equal(item.post, null)
  }
  assert.equal(result.items[3].post?.title, 'visible title')
})

test('same-post replies remain distinct; only own valid comment body and safe attachments are hydrated', async () => {
  const reply = track(async ({ select }: Prisma.ReplyFindManyArgs) => select?.content
    ? [{ id: 'ok', content: 'emoji \u{1F44B}\n[[content-image:/uploads/photo.jpg]]', sticker: null }]
    : [
      { id: 'ok', postId: 'visible', createdAt: when, isDeleted: false, moderationStatus: 'NORMAL' },
      { id: 'removed', postId: 'visible', createdAt: when, isDeleted: true, moderationStatus: 'NORMAL' },
      { id: 'moderated', postId: 'visible', createdAt: when, isDeleted: false, moderationStatus: 'VIOLATION' },
      { id: 'hidden', postId: 'private', createdAt: when, isDeleted: false, moderationStatus: 'NORMAL' },
    ])
  const posts = track(async ({ select }: Prisma.PostFindManyArgs) =>
    select?.content ? [visiblePost] : [{ id: 'private', isDeleted: false, expiresAt: null, moderationStatus: 'APPROVED' }])
  const removals = track(async () => [{ replyId: 'removed' }])
  const result = await getRecentActivityPage({ userId: 'viewer', tab: 'comments', range: 'all', page: 1, now }, asDb({ reply: { findMany: reply }, post: { findMany: posts }, adminAction: { findMany: removals } }))
  assert.equal(reply.calls.length, 2)
  const bodyQuery = reply.calls.find(query => query.select?.content) as { where?: unknown }
  assert.match(JSON.stringify(bodyQuery.where), /"id":\{"in":\["ok"\]\},"authorId":"viewer"/)
  assert.deepEqual(result.items.map(item => item.id), ['ok', 'removed', 'moderated', 'hidden'])
  const [visible, removed, moderated, hidden] = result.items
  assert.equal(visible.postStatus, 'VISIBLE')
  if (visible.postStatus !== 'VISIBLE') assert.fail()
  assert.equal(visible.commentSummary, 'emoji \u{1F44B}')
  assert.equal(visible.commentImageUrls?.length, 1)
  assert.equal(removed.postStatus === 'VISIBLE' && removed.commentStatus, 'REMOVED')
  assert.equal(moderated.postStatus === 'VISIBLE' && moderated.commentStatus, 'UNAVAILABLE')
  assert.equal(hidden.post, null)
  assert.ok(!('commentSummary' in hidden))
})

test('unavailable data keeps exact expiration boundary and is never hydrated as content', () => {
  assert.equal(unavailablePostStatus(undefined, now), 'DELETED')
  assert.equal(unavailablePostStatus({ isDeleted: false, expiresAt: now, moderationStatus: 'APPROVED' }, now), 'EXPIRED')
  assert.equal(unavailablePostStatus({ isDeleted: false, expiresAt: null, moderationStatus: 'REJECTED' }, now), 'REJECTED')
})


test('browse-history reads only the owner page and returns a content-free unavailable card', async () => {
  const history = track(async (...[]: [Prisma.ProfilePostViewHistoryFindManyArgs]) => [
    { id: 'opaque-history-id', postId: 'private-post-id', viewedAt: now },
  ])
  const posts = track(async (...[]: [Prisma.PostFindManyArgs]) => [])
  const result = await getRecentActivityPage({ userId: 'viewer', tab: 'views', range: 'today', page: 2, now },
    asDb({ profilePostViewHistory: { findMany: history }, post: { findMany: posts } }))
  assert.equal(history.calls[0]?.where?.userId, 'viewer')
  assert.equal(history.calls[0]?.skip, result.pageSize)
  assert.equal(history.calls[0]?.take, result.pageSize + 1)
  assert.ok(history.calls[0]?.where?.viewedAt)
  assert.deepEqual(result.items, [{ id: 'opaque-history-id', kind: 'VIEW', occurredAt: now.toISOString(), post: null, postStatus: 'DELETED' }])
  assert.doesNotMatch(JSON.stringify(result), /private-post-id/)
})
