type LinkedPost = {
  authorId: string; isDeleted: boolean; status: string; publicationStatus: string
  visibility: string; moderationStatus: string; publishedAt: Date | null; expiresAt: Date | null
  User: {isDeleted: boolean; status: string; Profile: unknown}
}

export function postVideoAccessScope(ownerId: string, post: LinkedPost, viewerId: string | undefined, now: number) {
  if (post.authorId !== ownerId || post.isDeleted || !post.User.Profile
    || post.User.isDeleted || post.User.status !== 'ACTIVE') return 'DENIED'
  if (post.status === 'PUBLISHED' && post.publicationStatus === 'PUBLISHED' && post.publishedAt
    && post.publishedAt.getTime() <= now && post.visibility === 'PUBLIC' && post.moderationStatus === 'APPROVED'
    && (!post.expiresAt || post.expiresAt.getTime() > now)) return 'PUBLIC'
  if (viewerId === post.authorId && ['PENDING', 'APPROVED'].includes(post.moderationStatus)) return 'OWNER'
  return viewerId ? 'ADMIN' : 'DENIED'
}
