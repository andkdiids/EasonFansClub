import type { Prisma } from '@prisma/client'
import { buildPostExpiryWhere } from '@/lib/post-lifecycle'

export const postModerationStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'VIOLATION'] as const
export const postReviewableStatuses = ['PENDING', 'APPROVED', 'REJECTED'] as const
export const postVisibilities = ['PUBLIC', 'PRIVATE'] as const
export const POST_REVIEW_PAGE_SIZE = 50

export type PostModerationStatus = typeof postModerationStatuses[number]
export type PostReviewableStatus = typeof postReviewableStatuses[number]
export type PostVisibility = typeof postVisibilities[number]
export type PostModerationAccess = 'VISIBLE' | 'PENDING' | 'REJECTED'

const publicPostModerationStatuses: PostModerationStatus[] = ['APPROVED', 'VIOLATION']

type PublicPostWhere = {
  concertShowId: null
  isDeleted: false
  visibility: 'PUBLIC'
  status: 'PUBLISHED'
  publicationStatus: 'PUBLISHED'
  publishedAt: { not: null }
  moderationStatus: { in: PostModerationStatus[] }
  OR: Prisma.PostWhereInput[]
}

type ProfilePostWhere = Prisma.PostWhereInput

/**
 * The moderation state is deliberately separate from Post.status.
 * Post.status describes the publication lifecycle; this type describes review.
 */
export function isPostModerationStatus(value: unknown): value is PostModerationStatus {
  return postModerationStatuses.includes(value as PostModerationStatus)
}

export function isPostVisibility(value: unknown): value is PostVisibility {
  return postVisibilities.includes(value as PostVisibility)
}

/** Old clients omit visibility; absent means the historical PUBLIC audience. */
export function parsePostVisibility(value: unknown, fallback: PostVisibility = 'PUBLIC'): PostVisibility | null {
  if (value === undefined || value === null || value === '') return fallback
  return isPostVisibility(value) ? value : null
}

/** Statuses that an administrator may move through the normal review flow. */
export function isPostReviewableStatus(value: unknown): value is PostReviewableStatus {
  return postReviewableStatuses.includes(value as PostReviewableStatus)
}

export function isPublicPostModerationStatus(value: unknown): value is PostModerationStatus {
  return publicPostModerationStatuses.includes(value as PostModerationStatus)
}

/**
 * The normal admin review state machine is intentionally one-way at the
 * decision boundary: a pending post may be approved or rejected, and an
 * approved post may be revoked. Rejected is absorbing so a stale approve
 * request can never reopen it.
 */
export function canTransitionPostModerationStatus(from: unknown, to: unknown): from is PostReviewableStatus {
  return (from === 'PENDING' && (to === 'APPROVED' || to === 'REJECTED'))
    || (from === 'APPROVED' && to === 'REJECTED')
}

export function buildPostReviewUpdate({
  status,
  reviewedAt,
  reviewedById,
  rejectionReason,
}: {
  status: Exclude<PostModerationStatus, 'PENDING'>
  reviewedAt: Date
  reviewedById: string
  rejectionReason: string | null
}) {
  return {
    moderationStatus: status,
    reviewedAt,
    reviewedById,
    // An approval must never retain a stale rejection reason.
    rejectionReason: status === 'REJECTED' ? rejectionReason : null,
  } as const
}

export function getPostModerationAccess(
  status: PostModerationStatus,
  viewerIsAdmin: boolean,
  viewerIsAuthor = false,
): PostModerationAccess {
  if (viewerIsAdmin || viewerIsAuthor || status === 'APPROVED' || status === 'VIOLATION') return 'VISIBLE'
  return status
}

/** Shared filter for every ordinary-user-facing post query. */
export const publicPostWhere = {
  // Legacy V1 concert discussions were stored as plaza Posts. Keep them out of
  // every ordinary-user feed while V2 uses its own isolated discussion table.
  concertShowId: null,
  isDeleted: false as const,
  visibility: 'PUBLIC' as const,
  status: 'PUBLISHED' as const,
  publicationStatus: 'PUBLISHED' as const,
  publishedAt: { not: null },
  moderationStatus: { in: publicPostModerationStatuses },
}

/** Evaluate expiration at query time; never freeze `now` in a module constant. */
export function buildPublicPostWhere(now = new Date()): PublicPostWhere {
  return { ...publicPostWhere, ...buildPostExpiryWhere(now) }
}

/**
 * The canonical fact used by growth actions that require a valid published
 * post. A pending, rejected, deleted, draft, or moderation-violation post is
 * not an effective publication for reward purposes. This deliberately reads
 * the persisted public state, so review-bypass authors follow the same path
 * as ordinary authors once their post is public.
 */
export function isQualifiedPublishedPost(post: {
  status: unknown
  moderationStatus: unknown
  isDeleted: unknown
  publicationStatus: unknown
  publishedAt: unknown
  visibility?: unknown
}) {
  return post.isDeleted === false
    && post.visibility !== 'PRIVATE'
    && post.status === 'PUBLISHED'
    && post.moderationStatus === 'APPROVED'
    && post.publicationStatus === 'PUBLISHED'
    && post.publishedAt != null
}

/**
 * Profile post history uses the same public lifecycle filter as every other
 * ordinary-user-facing post query. The profile owner (and the existing admin
 * preview path) may additionally see their moderation-private pending and
 * rejected posts; the caller only enables this branch for that trusted viewer.
 */
export function buildProfilePostWhere(authorId: string, includePending = false, now = new Date()): ProfilePostWhere {
  if (!includePending) return { ...buildPublicPostWhere(now), authorId }

  return {
    concertShowId: null,
    isDeleted: false,
    authorId,
    OR: [
      { status: 'DRAFT', publicationStatus: 'WAITING_REVIEW', WebVideoSubmission: { is: { state: { in: ['PROCESSING', 'FAILED'] } } } },
      {
        status: 'PUBLISHED',
        moderationStatus: { in: ['PENDING', 'REJECTED', ...publicPostModerationStatuses] },
        OR: [
          { publicationStatus: 'PUBLISHED' },
          { publicationStatus: 'WAITING_REVIEW' },
        ],
      },
      {
        status: 'DRAFT',
        publicationStatus: { in: ['SCHEDULED', 'CANCELLED'] },
        moderationStatus: { in: ['PENDING', 'REJECTED', 'APPROVED'] },
      },
    ],
  }
}
