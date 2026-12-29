import type { Prisma, PrismaClient } from '@prisma/client'
import { getForumBoardDisplayName } from '@/lib/boards'
import { getShanghaiDateKey, parseBeijingDate, shiftShanghaiDateKey } from '@/lib/checkin'
import { contentImageSrc, publicContentImageMarkers, splitContentImages } from '@/lib/content-images'
import { getPublicUserDisplayName } from '@/lib/friend-display'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { publicModerationText } from '@/lib/content-moderation'
import { postContentPlainText, summarizePlainText } from '@/lib/share-metadata'
import { prisma } from '@/lib/prisma'
import { publicPostWhere } from '@/lib/post-moderation'
import { buildPostExpiryWhere } from '@/lib/post-lifecycle'
import { POST_MEDIA_VISIBLE_TYPES } from '@/lib/post-media-view'

export const RECENT_ACTIVITY_PAGE_SIZE = 20
export const RECENT_ACTIVITY_MAX_PAGE = 10_000

export const recentActivityTabs = ['likes', 'comments', 'views'] as const
export type RecentActivityTab = typeof recentActivityTabs[number]

export const recentActivityRanges = ['today', 'week', 'month', 'all'] as const
export type RecentActivityRange = typeof recentActivityRanges[number]

export function parseRecentActivityTab(value: unknown): RecentActivityTab {
  return recentActivityTabs.includes(value as RecentActivityTab) ? value as RecentActivityTab : 'likes'
}

export function parseRecentActivityRange(value: unknown): RecentActivityRange {
  return recentActivityRanges.includes(value as RecentActivityRange) ? value as RecentActivityRange : 'week'
}

export function parseRecentActivityPage(value: unknown) {
  const parsed = Number.parseInt(typeof value === 'string' || typeof value === 'number' ? String(value) : '', 10)
  return Math.min(RECENT_ACTIVITY_MAX_PAGE, Math.max(1, Number.isFinite(parsed) ? parsed : 1))
}

export type RecentActivityDateRange = Readonly<{
  start: Date | null
  end: Date | null
}>

/**
 * Date filters use Shanghai calendar days rather than the server's local
 * timezone. `end` is exclusive so a record at exactly the next midnight is
 * never included in the previous range.
 */
export function getRecentActivityDateRange(range: RecentActivityRange, now = new Date()): RecentActivityDateRange {
  if (range === 'all') return { start: null, end: null }

  const todayKey = getShanghaiDateKey(now)
  const startKey = range === 'today'
    ? todayKey
    : shiftShanghaiDateKey(todayKey, range === 'week' ? -6 : -29)
  const start = parseBeijingDate(startKey)
  const end = parseBeijingDate(shiftShanghaiDateKey(todayKey, 1))
  if (!start || !end) throw new Error('Unable to calculate Shanghai activity range')
  return { start, end }
}

function dateWhere(range: RecentActivityRange, now = new Date()) {
  const { start, end } = getRecentActivityDateRange(range, now)
  return start && end ? { createdAt: { gte: start, lt: end } } : {}
}

export function visiblePostWhere(viewerId: string, now: Date): Prisma.PostWhereInput {
  return {
    ...publicPostWhere,
    visibility: { in: ['PUBLIC', 'PRIVATE'] },
    OR: [{ visibility: 'PUBLIC' }, { visibility: 'PRIVATE', authorId: viewerId }],
    moderationStatus: 'APPROVED',
    AND: [buildPostExpiryWhere(now)],
    User: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    Board: { isActive: true },
  }
}

export const activityPostSelect = {
  id: true,
  title: true,
  content: true,
  richContent: true,
  moderationStatus: true,
  User: {
    select: {
      id: true,
      uid: true,
      nickname: true,
      usernameModerationStatus: true,
      nicknameModerationStatus: true,
      nicknameViolationDisplay: true,
      avatarUrl: true,
      Profile: { select: { avatarUrl: true } },
    },
  },
  Board: { select: { name: true, slug: true } },
  PostMedia: {
    where: { type: { in: [...POST_MEDIA_VISIBLE_TYPES] } },
    orderBy: [{ sortOrder: 'asc' as const }, { createdAt: 'asc' as const }, { id: 'asc' as const }],
    take: 9,
    select: { url: true, thumbnail: true },
  },
} satisfies Prisma.PostSelect

type ActivityPostRow = Prisma.PostGetPayload<{ select: typeof activityPostSelect }>

export type RecentActivityPost = Readonly<{
  id: string
  title: string
  summary: string
  author: Readonly<{
    id: string
    uid: number
    name: string
    avatarUrl: string | null
  }>
  board: Readonly<{ name: string; slug: string }>
  imageUrl: string | null
  imageCount: number
}>

type UnavailablePostStatus = 'DELETED' | 'EXPIRED' | 'REJECTED' | 'UNAVAILABLE'
type CommentStatus = 'DELETED' | 'REMOVED' | 'UNAVAILABLE'
type RecordIdentity = Readonly<{ kind: 'LIKE' | 'COMMENT' | 'VIEW'; id: string; occurredAt: string }>

export type RecentActivityItem = RecordIdentity & (
  | { post: null; postStatus: UnavailablePostStatus }
  | { post: RecentActivityPost; postStatus: 'VISIBLE'; commentStatus?: CommentStatus; commentSummary?: string; commentImageUrls?: string[] }
)

export type RecentActivityPage = Readonly<{
  tab: RecentActivityTab
  range: RecentActivityRange
  page: number
  pageSize: number
  items: RecentActivityItem[]
  total?: number
  hasMore: boolean
  available: boolean
  unavailableMessage?: string
}>

export function mapPost(row: ActivityPostRow): RecentActivityPost {
  const publicContent = publicContentImageMarkers(row.content)
  const richContent = row.moderationStatus === 'VIOLATION' ? null : row.richContent
  const summarySource = postContentPlainText(publicContent, richContent)
  const embeddedImages = splitContentImages(publicContent).images.map(contentImageSrc)
  const mediaImages = row.PostMedia.flatMap((media) => {
    const imageUrl = publicImageVariantUrl(media.thumbnail || media.url, 'thumb-md')
    return imageUrl ? [imageUrl] : []
  })
  const imageUrls = [...new Set([...mediaImages, ...embeddedImages])]

  return {
    id: row.id,
    title: publicModerationText(row.title, row.moderationStatus),
    summary: publicModerationText(summarizePlainText(summarySource, 180), row.moderationStatus) || '暂无正文摘要',
    author: {
      id: row.User.id,
      uid: row.User.uid,
      name: getPublicUserDisplayName(row.User),
      avatarUrl: publicImageVariantUrl(row.User.Profile?.avatarUrl || row.User.avatarUrl, 'avatar-sm'),
    },
    board: { name: getForumBoardDisplayName(row.Board), slug: row.Board.slug },
    imageUrl: imageUrls[0] || null,
    imageCount: imageUrls.length,
  }
}

type ActivityRow = { id: string; postId: string; createdAt: Date; isDeleted?: boolean; deletedAt?: Date | null; moderationStatus?: string }

export function unavailablePostStatus(
  post: { isDeleted: boolean; expiresAt: Date | null; moderationStatus: string } | undefined,
  now: Date,
): UnavailablePostStatus {
  if (!post || post.isDeleted) return 'DELETED'
  if (post.moderationStatus === 'REJECTED' || post.moderationStatus === 'VIOLATION') return 'REJECTED'
  if (post.expiresAt && post.expiresAt <= now) return 'EXPIRED'
  return 'UNAVAILABLE'
}

type ActivityDb = Pick<PrismaClient, 'like' | 'reply' | 'post' | 'adminAction' | 'profilePostViewHistory'>

const referenceSelect = { id: true, postId: true, createdAt: true } as const

async function hydrateActivity(db: ActivityDb, userId: string, kind: 'LIKE' | 'COMMENT' | 'VIEW', rows: ActivityRow[], now: Date): Promise<RecentActivityItem[]> {
  if (!rows.length) return []
  const ids = [...new Set(rows.map(row => row.postId))]
  const visible = visiblePostWhere(userId, now)
  const [statuses, visibleRows] = await Promise.all([
    db.post.findMany({
      where: { id: { in: ids } },
      select: { id: true, isDeleted: true, expiresAt: true, moderationStatus: true },
    }),
    // The query must enforce access before fetching any post text, images, or authors.
    db.post.findMany({ where: { ...visible, id: { in: ids } }, select: activityPostSelect }),
  ])
  const statusById = new Map(statuses.map(post => [post.id, post]))
  const postById = new Map(visibleRows.map(post => [post.id, mapPost(post)]))
  const rawCommentIds = kind === 'COMMENT' ? rows.filter(row => postById.has(row.postId) && !row.isDeleted && !row.deletedAt && row.moderationStatus === 'NORMAL').map(row => row.id) : []
  const removedCommentIds = kind === 'COMMENT' ? rows.filter(row => postById.has(row.postId) && (row.isDeleted || row.deletedAt)).map(row => row.id) : []
  const [comments, removals] = await Promise.all([
    rawCommentIds.length ? db.reply.findMany({
      where: { id: { in: rawCommentIds }, authorId: userId, isDeleted: false, deletedAt: null, moderationStatus: 'NORMAL', Post: visible },
      select: { id: true, content: true, sticker: { select: { url: true, moderationStatus: true } } },
    }) : [],
    removedCommentIds.length ? db.adminAction.findMany({
      where: { replyId: { in: removedCommentIds }, action: 'DELETE_REPLY', result: 'SUCCESS' },
      select: { replyId: true },
    }) : [],
  ])
  const commentById = new Map(comments.map(comment => [comment.id, comment]))
  const removedByAdmin = new Set(removals.map(removal => removal.replyId))
  return rows.map((row) => {
    const identity = { id: row.id, kind, occurredAt: row.createdAt.toISOString() }
    const post = postById.get(row.postId)
    if (!post) return { ...identity, post: null, postStatus: unavailablePostStatus(statusById.get(row.postId), now) }
    if (kind !== 'COMMENT') return { ...identity, post, postStatus: 'VISIBLE' }
    if (row.isDeleted || row.deletedAt) return { ...identity, post, postStatus: 'VISIBLE', commentStatus: removedByAdmin.has(row.id) ? 'REMOVED' : 'DELETED' }
    const comment = commentById.get(row.id)
    if (!comment) return { ...identity, post, postStatus: 'VISIBLE', commentStatus: 'UNAVAILABLE' }
    const { text, images } = splitContentImages(comment.content)
    const sticker = comment.sticker?.moderationStatus === 'NORMAL' ? publicImageVariantUrl(comment.sticker.url, 'thumb-md') : null
    return {
      ...identity,
      post,
      postStatus: 'VISIBLE',
      commentSummary: text,
      commentImageUrls: [...new Set([...images.map(contentImageSrc), ...(sticker ? [sticker] : [])])],
    }
  })
}

const newestFirst = [{ createdAt: 'desc' as const }, { id: 'desc' as const }]

export async function getRecentLikesPage(userId: string, range: RecentActivityRange, page: number, now = new Date(), db: ActivityDb = prisma) {
  const where: Prisma.LikeWhereInput = { userId, ...dateWhere(range, now) }
  const [total, rows] = await Promise.all([
    db.like.count({ where }),
    db.like.findMany({ where, orderBy: newestFirst, skip: (page - 1) * RECENT_ACTIVITY_PAGE_SIZE, take: RECENT_ACTIVITY_PAGE_SIZE, select: referenceSelect }),
  ])
  return { items: await hydrateActivity(db, userId, 'LIKE', rows, now), total, hasMore: page * RECENT_ACTIVITY_PAGE_SIZE < total }
}

export async function getRecentCommentsPage(userId: string, range: RecentActivityRange, page: number, now = new Date(), db: ActivityDb = prisma) {
  const rows = await db.reply.findMany({
    where: { authorId: userId, ...dateWhere(range, now) },
    orderBy: newestFirst,
    skip: (page - 1) * RECENT_ACTIVITY_PAGE_SIZE,
    take: RECENT_ACTIVITY_PAGE_SIZE + 1,
    select: { ...referenceSelect, isDeleted: true, deletedAt: true, moderationStatus: true },
  })
  return { items: await hydrateActivity(db, userId, 'COMMENT', rows.slice(0, RECENT_ACTIVITY_PAGE_SIZE), now), hasMore: rows.length > RECENT_ACTIVITY_PAGE_SIZE }
}

export async function getRecentActivityPage({
  userId,
  tab,
  range,
  page,
  now = new Date(),
}: Readonly<{
  userId: string
  tab: RecentActivityTab
  range: RecentActivityRange
  page: number
  now?: Date
}>, db: ActivityDb = prisma): Promise<RecentActivityPage> {
  const safePage = parseRecentActivityPage(page)
  if (tab === 'views') {
    const { start, end } = getRecentActivityDateRange(range, now)
    const rows = await db.profilePostViewHistory.findMany({
      where: { userId, ...(start && end ? { viewedAt: { gte: start, lt: end } } : {}) },
      orderBy: [{ viewedAt: 'desc' }, { id: 'desc' }],
      skip: (safePage - 1) * RECENT_ACTIVITY_PAGE_SIZE,
      take: RECENT_ACTIVITY_PAGE_SIZE + 1,
      select: { id: true, postId: true, viewedAt: true },
    })
    const pageRows = rows.slice(0, RECENT_ACTIVITY_PAGE_SIZE).map(row => ({
      id: row.id, postId: row.postId, createdAt: row.viewedAt,
    }))
    return {
      tab,
      range,
      page: safePage,
      pageSize: RECENT_ACTIVITY_PAGE_SIZE,
      items: await hydrateActivity(db, userId, 'VIEW', pageRows, now),
      hasMore: rows.length > RECENT_ACTIVITY_PAGE_SIZE,
      available: true,
    }
  }

  if (tab === 'likes') {
    const result = await getRecentLikesPage(userId, range, safePage, now, db)
    return {
      tab,
      range,
      page: safePage,
      pageSize: RECENT_ACTIVITY_PAGE_SIZE,
      items: result.items,
      total: result.total,
      hasMore: result.hasMore,
      available: true,
    }
  }

  const result = await getRecentCommentsPage(userId, range, safePage, now, db)
  return {
    tab,
    range,
    page: safePage,
    pageSize: RECENT_ACTIVITY_PAGE_SIZE,
    items: result.items,
    hasMore: result.hasMore,
    available: true,
  }
}
