import { prisma } from '@/lib/prisma'
import { encodeSocialCommentCursor, type SocialCommentView, type SocialPostView } from '@/lib/social-posts'

/** One batched nested relation read; at most four roots per post, no per-card request. */
export async function addFeedCommentPreviews(posts: SocialPostView[], viewerId: string, database: Pick<typeof prisma, 'socialPost'> = prisma) {
  if (!posts.length) return []
  const rows = await database.socialPost.findMany({
    where: { id: { in: posts.map(p => p.id) }, status: 'READY' },
    select: { id: true, comments: {
      where: { parentId: null, deletedAt: null }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: 4,
      select: { id: true, content: true, createdAt: true, authorId: true, author: { select: { id: true, nickname: true } }, _count: { select: { replies: true } } },
    } },
  })
  const byId = new Map(rows.map(row => [row.id, row.comments]))
  return posts.map(post => {
    const roots = byId.get(post.id) || [], page = roots.slice(0, 3), last = page.at(-1)
    const commentsPreview: SocialCommentView[] = page.map(c => ({ id: c.id, content: c.content,
      createdAt: c.createdAt.toISOString(), author: c.author, canDelete: c.authorId === viewerId,
      replies: [], replyCount: c._count.replies, repliesNextCursor: null }))
    return { ...post, commentsPreview, commentsPreviewNextCursor: roots.length > 3 && last
      ? encodeSocialCommentCursor({ id: last.id, createdAt: last.createdAt.toISOString() }) : null }
  })
}
