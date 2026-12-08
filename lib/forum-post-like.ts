import { Prisma, type PrismaClient } from '@prisma/client'
import { getShanghaiDateKey } from '@/lib/checkin'
import { grantGrowthReward } from '@/lib/growth-tasks/service'
import { buildPublicPostWhere } from '@/lib/post-moderation'
import { prisma } from '@/lib/prisma'

function isPostLikeWriteConflict(error: unknown) {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false
  return error.code === 'P2034' || (error.code === 'P2010' && String(error.meta?.code) === '1213')
}

const awaitDelay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))

export async function setForumPostLike(
  input: { postId: string; userId: string; desired: boolean; now?: Date },
  db: PrismaClient = prisma,
) {
  const { postId, userId, desired } = input
  const now = input.now ?? new Date()
  const dateKey = getShanghaiDateKey(now)
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(async tx => {
        await tx.$queryRaw(Prisma.sql(['SELECT id FROM Post WHERE id = ', ' FOR UPDATE'], postId))
        const post = await tx.post.findFirst({ where: { ...buildPublicPostWhere(), id: postId },
          select: { authorId: true, likeCount: true } })
        if (!post) return null

        const existing = await tx.like.findUnique({ where: { postId_userId: { postId, userId } }, select: { id: true } })
        const changed = Boolean(existing) !== desired
        if (changed && desired) {
          if (post.authorId !== userId) {
            // Acquire both ledger-account locks in one consistent order before
            // FK checks and before recording either user's growth event.
            const userIds = [post.authorId, userId].sort()
            for (const id of userIds) await tx.$queryRaw(Prisma.sql(['SELECT id FROM User WHERE id = ', ' FOR UPDATE'], id))
          }
          await tx.like.create({ data: { postId, userId } })
        } else if (changed) {
          await tx.like.deleteMany({ where: { postId, userId } })
        }
        const likeCount = await tx.like.count({ where: { postId } })
        if (likeCount !== post.likeCount) await tx.post.update({ where: { id: postId }, data: { likeCount }, select: { id: true } })
        const notifiedUserId = changed && post.authorId !== userId ? post.authorId : null
        if (desired && notifiedUserId) {
          await grantGrowthReward(tx, {
            userId: notifiedUserId, taskCode: 'POST_LIKED', sourceEventId: 'post:' + postId + ':liker:' + userId,
            reason: '帖子获得有效点赞', postId, now,
          })
          await grantGrowthReward(tx, {
            userId, taskCode: 'POST_LIKE_ACTIVE', sourceEventId: 'post:' + postId + ':date:' + dateKey,
            reason: '给其他用户帖子点赞', postId, now,
          })
        }
        return { isLiked: desired, likeCount, notifiedUserId }
      }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 15_000, maxWait: 5_000 })
    } catch (error) {
      if (attempt >= 2 || !isPostLikeWriteConflict(error)) throw error
      await awaitDelay(25 * (attempt + 1) + Math.floor(Math.random() * 20))
    }
  }
}
