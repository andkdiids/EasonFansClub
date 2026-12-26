import { readPostReviewMembership, recordPostReviewTransition, requestPostReviewAggregateWake } from '@/lib/post-review-aggregate'
import { NextResponse } from 'next/server'
import { revalidatePath, revalidateTag } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { requireUser } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { HOME_FEATURED_POSTS_CACHE_TAG } from '@/lib/home-data'
import { isPostVisibility, type PostVisibility } from '@/lib/post-moderation'

type RouteContext = { params: Promise<{ postId: string }> }

export async function PATCH(request: Request, context: RouteContext) {
  const guard = await requireUser()
  if (!guard.user) return guard.response

  const { postId } = await context.params
  const body = await request.json().catch(() => null) as { visibility?: unknown } | null
  if (!body || !isPostVisibility(body.visibility)) {
    return NextResponse.json({ message: '帖子可见范围无效' }, { status: 400 })
  }
  const visibility: PostVisibility = body.visibility

  const canBypassReview = await hasAdminPermission(guard.user, 'post_manage')
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM Post WHERE id = ${postId} FOR UPDATE`
    const post = await tx.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        isDeleted: true,
        visibility: true,
        moderationStatus: true,
        User: { select: { uid: true } },
      },
    })
    if (!post || post.isDeleted) return NextResponse.json({ message: '帖子不存在或已经被删除' }, { status: 404 })
    if (post.authorId !== guard.user.id) {
      return NextResponse.json({ message: '只能设置自己发布的帖子' }, { status: 403 })
    }

    const reviewBefore = await readPostReviewMembership(tx, postId)
    const becomesPublic = post.visibility === 'PRIVATE' && visibility === 'PUBLIC'
    const nextModerationStatus = becomesPublic && !canBypassReview && post.moderationStatus !== 'PENDING'
      ? 'PENDING' as const
      : post.moderationStatus

    const updated = await tx.post.update({
      where: { id: postId },
      data: {
        visibility,
        ...(becomesPublic && !canBypassReview ? {
          moderationStatus: nextModerationStatus,
          rejectionReason: null,
          reviewedAt: null,
          reviewedById: null,
        } : {}),
      },
      select: { id: true, visibility: true, moderationStatus: true },
    })

    await recordPostReviewTransition(tx, postId, reviewBefore)
    return { post, updated }
  })
  if (result instanceof NextResponse) return result
  const { post, updated } = result
  requestPostReviewAggregateWake()

  revalidatePath('/profile')
  revalidatePath(`/user/${post.User.uid}`)
  revalidatePath('/forum')
  revalidatePath('/community')
  revalidatePath('/trending')
  revalidatePath('/rankings')
  revalidatePath('/search')
  revalidatePath(`/posts/${postId}`)
  revalidateTag('trending-posts')
  revalidateTag(HOME_FEATURED_POSTS_CACHE_TAG)

  return NextResponse.json({
    ok: true,
    postId: updated.id,
    visibility: updated.visibility,
    moderationStatus: updated.moderationStatus,
    message: updated.visibility === 'PRIVATE' ? '已设为仅自己可见' : '已恢复公开可见',
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
}
