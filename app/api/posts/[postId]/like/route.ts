import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { publicImageUrl } from '@/lib/images'
import { buildPublicPostWhere as publicPostWhere } from '@/lib/post-moderation'
import { decodePostLikeCursor, encodePostLikeCursor, POST_LIKE_PAGE_SIZE } from '@/lib/post-like-pagination'
import { prisma } from '@/lib/prisma'
import { emitRealtime } from '@/lib/realtime'
import { syncLikeNotification } from '@/lib/like-notifications'
import { logNotificationError } from '@/lib/notification-errors'
import { enforceApiRateLimit, requireRequestUser } from '@/lib/security'
import { setForumPostLike } from '@/lib/forum-post-like'

type Params = { params: Promise<{ postId: string }> }

// 点赞用户列表是公开帖子详情的一部分，不要求登录；头像点击后仍由公开用户页处理可见性。
export async function GET(request: Request, { params }: Params) {
  const limited = await enforceApiRateLimit(request, null, {
    endpoint: '/api/posts/like',
    ip: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited

  const { postId } = await params
  const cursor = decodePostLikeCursor(new URL(request.url).searchParams.get('cursor'))
  const where: Prisma.LikeWhereInput = {
    postId,
    Post: publicPostWhere(),
    ...(cursor ? {
      OR: [
        { createdAt: { lt: new Date(cursor.createdAt) } },
        { createdAt: new Date(cursor.createdAt), id: { lt: cursor.id } },
      ],
    } : {}),
  }
  const [rows, total] = await Promise.all([
    prisma.like.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: POST_LIKE_PAGE_SIZE + 1,
      select: {
        id: true,
        createdAt: true,
        User: {
          select: {
            id: true,
            uid: true,
            avatarUrl: true,
            Profile: { select: { avatarUrl: true } },
          },
        },
      },
    }),
    prisma.like.count({ where: { postId, Post: publicPostWhere() } }),
  ])
  const likes = rows.slice(0, POST_LIKE_PAGE_SIZE)
  const last = likes[likes.length - 1]
  const nextCursor = rows.length > POST_LIKE_PAGE_SIZE && last
    ? encodePostLikeCursor({ createdAt: last.createdAt.toISOString(), id: last.id })
    : null
  return NextResponse.json({
    likers: likes.map((like) => ({
      id: like.User.id,
      uid: like.User.uid,
      avatarUrl: publicImageUrl(like.User.Profile?.avatarUrl || like.User.avatarUrl),
    })),
    total,
    nextCursor,
  })
}

async function updateLike(request: Request, { params }: Params, desired: boolean) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  const limited = await enforceApiRateLimit(request, user.id, {
    ip: { limit: 120, windowSeconds: 60 },
    user: { limit: 60, windowSeconds: 60 },
    endpoint: '/api/posts/like',
  }, '点赞操作过于频繁，请稍后再试')
  if (limited) return limited

  const { postId } = await params
  const result = await setForumPostLike({ postId, userId: user.id, desired })
  if (!result) return NextResponse.json({ message: '帖子不存在' }, { status: 404 })
  if (result.notifiedUserId) {
    const recipientId = result.notifiedUserId
    const input = { recipientId, actorId: user.id, actorName: user.nickname,
      target: { kind: 'post' as const, id: postId, link: '/posts/' + postId } }
    void syncLikeNotification(input)
      .catch(error => logNotificationError('like-notification-background', { userId: recipientId, notificationType: 'LIKE' }, error))
      .finally(() => {
        try { emitRealtime(recipientId, 'notification') } catch (error) {
          logNotificationError('like-notification-realtime', { userId: recipientId, notificationType: 'LIKE' }, error)
        }
      })
  }
  return NextResponse.json(result)
}

export async function POST(request: Request, context: Params) {
  return updateLike(request, context, true)
}

export async function DELETE(request: Request, context: Params) {
  return updateLike(request, context, false)
}
