import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Prisma, PrismaClient } from '@prisma/client'
import { setForumPostLike } from '../lib/forum-post-like'
import { awardCommunityCommentRewards } from '../lib/community-rewards'

const url = process.env.FRAME_MARKET_DATABASE_URL
if (!url || !['127.0.0.1', 'localhost', 'mysql'].includes(new URL(url).hostname) ||
  !/(qa|test)/i.test(new URL(url).pathname)) throw Error('ISOLATED_FORUM_REWARD_DATABASE_REQUIRED')
const db = new PrismaClient({ datasourceUrl: url })

test('isolated MySQL: twenty parallel likes, crossing accounts, daily caps and same-post retry', { timeout: 90_000 }, async () => {
  const key = randomUUID().slice(0, 12)
  const now = new Date('2026-12-10T04:00:00Z')
  const [actor, author] = ['actor', 'author'].map(value => 'qa-' + value + '-' + key)
  const boardId = 'qa-forum-' + key
  try {
    await db.user.createMany({ data: [actor, author].map(id => ({ id, username: id, usernameNormalized: id, nickname: id, passwordHash: 'qa-only' })) })
    await db.board.create({ data: { id: boardId, slug: boardId, name: 'Isolated forum likes' } })
    const posts = await Promise.all(Array.from({ length: 20 }, (_, i) => db.post.create({ data: {
      title: 'Forum QA ' + i, content: 'Isolated QA fixture', boardId, authorId: author, publishedAt: now,
    }, select: { id: true } })))
    const opposite = await db.post.create({ data: { title: 'Opposite edge', content: 'Isolated QA fixture', boardId, authorId: actor, publishedAt: now }, select: { id: true } })
    const like = (postId: string, userId = actor, desired = true) => setForumPostLike({ postId, userId, desired, now }, db)
    // Reproduce the old author's-then-actor lock order when reciprocal likes
    // start from different posts. This intentionally uses only fixture accounts.
    let firstLocks = 0
    let bothLocked!: () => void
    const barrier = new Promise<void>(resolve => { bothLocked = resolve })
    const legacyLockOrder = (first: string, second: string) => db.$transaction(async tx => {
      await tx.$queryRaw(Prisma.sql(['SELECT id FROM User WHERE id = ', ' FOR UPDATE'], first))
      if (++firstLocks === 2) bothLocked()
      await barrier
      await tx.$queryRaw(Prisma.sql(['SELECT id FROM User WHERE id = ', ' FOR UPDATE'], second))
    }, { timeout: 5000 })
    const legacy = await Promise.allSettled([legacyLockOrder(author, actor), legacyLockOrder(actor, author)])
    const conflict = legacy.find(result => result.status === 'rejected')
    assert.ok(conflict && ('P2034' === conflict.reason?.code ||
      ('P2010' === conflict.reason?.code && String(conflict.reason.meta?.code) === '1213')), 'old lock inversion reproduces a real MySQL conflict')
    const results = await Promise.all([...posts.map(post => like(post.id)), like(opposite.id, author)])
    assert.ok(results.every(result => result?.isLiked && result.likeCount === 1))
    assert.equal(await db.like.count({ where: { userId: actor, postId: { in: posts.map(post => post.id) } } }), 20)
    const scoped = { userId: actor, growthTaskCode: 'POST_LIKE_ACTIVE', points: { gt: 0 } }
    assert.equal(await db.pointLog.count({ where: scoped }), 10)
    assert.equal((await db.pointLog.aggregate({ where: scoped, _sum: { points: true } }))._sum.points, 10)
    await like(posts[0].id, actor, false)
    assert.equal((await like(posts[0].id))?.likeCount, 1)
    assert.equal((await like(posts[0].id))?.notifiedUserId, null)
    assert.equal(await db.pointLog.count({ where: scoped }), 10)
    const own = await like(opposite.id)
    assert.equal(own?.likeCount, 2)
    assert.equal(own?.notifiedUserId, null)

    const replyReward = async (postId: string) => db.$transaction(async tx => {
      const reply = await tx.reply.create({ data: { postId, authorId: actor, content: 'Isolated eligible reply body' } })
      return awardCommunityCommentRewards(tx, { commentId: reply.id, postId, commenterId: actor, postAuthorId: author, now })
    }, { isolationLevel: 'ReadCommitted' })
    const amounts = []
    for (const post of posts.slice(0, 9)) amounts.push((await replyReward(post.id)).commenterRewardPoints)
    assert.deepEqual(amounts, Array(9).fill(2))
    assert.equal((await replyReward(posts[0].id)).commenterRewardPoints, 0, 'no second reward for same post/week')
    assert.equal((await replyReward(posts[9].id)).commenterRewardPoints, 2)
    assert.equal((await replyReward(posts[10].id)).commenterRewardPoints, 0)
    const replies = { userId: actor, action: 'COMMENT_POST', points: { gt: 0 } } as const
    assert.equal(await db.pointLog.count({ where: replies }), 10)
    assert.equal((await db.pointLog.aggregate({ where: replies, _sum: { points: true } }))._sum.points, 20)
  } finally {
    await db.reply.deleteMany({ where: { Post: { boardId } } })
    await db.like.deleteMany({ where: { Post: { boardId } } })
    await db.post.deleteMany({ where: { boardId } })
    await db.board.deleteMany({ where: { id: boardId } })
    await db.user.deleteMany({ where: { id: { in: [actor, author] } } })
    await db.$disconnect()
  }
})
