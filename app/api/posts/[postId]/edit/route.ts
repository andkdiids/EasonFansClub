import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { publicContentImageMarkers } from '@/lib/content-images'
import { requireRequestUser } from '@/lib/security'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { isSupabaseStorageUrl, publicImageUrl } from '@/lib/images'
import { validateRichPostContent } from '@/lib/rich-text'
import { livePhotoIdFromUrl } from '@/lib/live-photo-markers'

type Params = { params: Promise<{ postId: string }> }

// 返回帖子可编辑字段 + 媒体（含「是否已失效」标记）+ 当前用户是否可编辑。
export async function GET(request: Request, { params }: Params) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const { postId } = await params
  const post = await prisma.post.findFirst({
    where: { id: postId, isDeleted: false },
    select: {
      id: true,
      title: true,
      content: true,
      richContent: true,
      boardId: true,
      authorId: true,
      moderationStatus: true,
      status: true,
      visibility: true,
      updatedAt: true,
      publicationStatus: true,
      PostMedia: {
        where: { type: { in: ['IMAGE', 'LIVE_PHOTO'] } },
        orderBy: { sortOrder: 'asc' },
        select: { id: true, url: true, sortOrder: true, type: true },
      },
    },
  })

  if (!post) {
    return NextResponse.json({ message: '帖子不存在' }, { status: 404 })
  }

  const isOwner = post.authorId === guard.user.id
  const canManagePosts = await hasAdminPermission(guard.user, 'post_manage')
  const canEdit = canManagePosts || (isOwner && post.publicationStatus !== 'CANCELLED')
  if (!canEdit) {
    return NextResponse.json({ message: '只有作者或管理员可以编辑该帖子', canEdit: false }, { status: 403 })
  }

  return NextResponse.json({
    canEdit: true,
    post: {
      id: post.id,
      title: post.title,
      content: publicContentImageMarkers(post.content),
      richContent: (() => {
        const result = validateRichPostContent(post.richContent)
        return result.valid ? result.value : null
      })(),
      boardId: post.boardId,
      moderationStatus: post.moderationStatus,
      status: post.status,
      publicationStatus: post.publicationStatus,
      updatedAt: post.updatedAt.toISOString(),
      visibility: post.visibility,
      media: post.PostMedia.map((media) => ({
        id: media.id,
        url: publicImageUrl(media.url) || media.url,
        sortOrder: media.sortOrder,
        broken: isSupabaseStorageUrl(media.url),
        mediaType: media.type,
        videoUrl: livePhotoIdFromUrl(media.url) ? `/api/media/live-photo/${livePhotoIdFromUrl(media.url)}/video` : null,
      })),
    },
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' } })
}
