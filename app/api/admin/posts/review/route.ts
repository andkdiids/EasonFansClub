import { readPostReviewMembership, recordPostReviewTransition, isPostReviewAggregationActive, legacyPostReviewWhere, requestPostReviewAggregateWake } from '@/lib/post-review-aggregate'
import { revalidatePath, revalidateTag } from 'next/cache'
import { NextResponse } from 'next/server'
import { PostContentType, type Prisma } from '@prisma/client'
import { getConfiguredForumBoardBySelectionId, withForumBoardDisplayName } from '@/lib/boards'
import { adminAuditOperations, createAdminActionAudit, createPostModerationHistory, userSnapshotName } from '@/lib/admin-audit'
import { profileImageUrl, publicImageUrl } from '@/lib/images'
import { livePhotoIdFromUrl } from '@/lib/live-photo-markers'
import { buildPostReviewUpdate, canTransitionPostModerationStatus, isPostModerationStatus, POST_REVIEW_PAGE_SIZE, type PostModerationStatus, type PostReviewableStatus } from '@/lib/post-moderation'
import { describePostModerationHistoryError, loadPostModerationHistoryByPostIds, type PostModerationHistoryRow } from '@/lib/post-moderation-history'
import { postContentPlainText } from '@/lib/share-metadata'
import { validateRichPostContent } from '@/lib/rich-text'
import { prisma } from '@/lib/prisma'
import { emitRealtimeMany } from '@/lib/realtime'
import { rejectInvalidRequestOrigin, requireAdmin, requireRequestAdmin, sanitizeText } from '@/lib/security'
import { createNotification, createNotificationWithDb } from '@/lib/notification-write'
import { HOME_FEATURED_POSTS_CACHE_TAG } from '@/lib/home-data'
import { reverseGrowthRewardForEvent } from '@/lib/growth-tasks/service'
import { resolvePostExpiry } from '@/lib/post-lifecycle'
import { rejectedPostDeadline, rejectedPostNoticeLink, rejectedPostNoticeSuffix } from '@/lib/rejected-post-retention'
import { formatScheduledPostTime, shouldPublishPostOnApproval } from '@/lib/post-scheduling'
import { processPostPublicationEventForPost } from '@/lib/post-publication'

export const dynamic = 'force-dynamic'

const reviewSelect = {
  id: true,
  boardId: true,
  title: true,
  contentType: true,
  content: true,
  richContent: true,
  summary: true,
  expiryType: true,
  expiresAt: true,
  createdAt: true,
  moderationStatus: true,
  publicationStatus: true,
  scheduledPublishAt: true,
  publishedAt: true,
  reviewedAt: true,
  rejectionReason: true,
  isPinned: true,
  isFeatured: true,
  User: { select: { uid: true, nickname: true, role: true, Profile: { select: { displayName: true, avatarUrl: true } } } },
  ReviewedBy: { select: { id: true, uid: true, nickname: true, Profile: { select: { displayName: true } } } },
  Board: { select: { name: true, slug: true } },
  PostMedia: { orderBy: { sortOrder: 'asc' as const }, select: { id: true, type: true, url: true, thumbnail: true } },
} as const

type ReviewPostRow = Prisma.PostGetPayload<{ select: typeof reviewSelect }>

type ReviewStatus = 'APPROVED' | 'REJECTED'
type ReviewAction = 'APPROVE_POST' | 'REJECT_POST'

function safeReviewErrorMeta(value: unknown) {
  if (!value || typeof value !== 'object') return undefined
  const entries = Object.entries(value as Record<string, unknown>).slice(0, 20)
  return Object.fromEntries(entries.map(([key, item]) => {
    if (/authorization|cookie|database|password|secret|token|url/i.test(key)) return [key, '[redacted]']
    if (typeof item === 'string') return [key, item.slice(0, 500)]
    return [key, item]
  }))
}

function describeReviewError(error: unknown) {
  const details = describePostModerationHistoryError(error)
  const rawMeta = (error as { meta?: unknown } | null)?.meta
  return {
    errorName: details.name || (error instanceof Error ? error.constructor.name : 'UnknownError'),
    errorCode: details.code || details.metaCode,
    message: details.message,
    meta: safeReviewErrorMeta(rawMeta),
  }
}

function logReviewError(scope: string, postId: string, action: ReviewAction, error: unknown) {
  console.error(`[admin.posts.review.${scope}]`, {
    postId,
    action,
    ...describeReviewError(error),
  })
}

/** 审核通过时的目标发布分区（复用广场/发帖真实分区源），仅 APPROVED 需要解析。 */
type ReviewBoardTarget = { id: string; slug: string; name: string }

async function resolveReviewBoardTarget(selectionId: string): Promise<ReviewBoardTarget | null> {
  const configured = getConfiguredForumBoardBySelectionId(selectionId)
  if (configured) {
    const row = await prisma.board.upsert({
      where: { slug: configured.slug },
      update: {},
      create: {
        name: configured.name,
        slug: configured.slug,
        description: configured.description,
        sortOrder: configured.sortOrder,
      },
      select: { id: true, slug: true, name: true, isActive: true },
    })
    if (!row.isActive) return null
    return { id: row.id, slug: row.slug, name: row.name }
  }
  const row = await prisma.board.findFirst({
    where: { id: selectionId, isActive: true },
    select: { id: true, slug: true, name: true },
  })
  return row ? { id: row.id, slug: row.slug, name: row.name } : null
}

async function writeReviewAudit(input: {
  operatorId: string
  postId: string
  action: ReviewAction
  status: ReviewStatus
  title: string
  authorId: string
  authorName: string
  authorUid: number
  previousStatus: PostReviewableStatus
  rejectionReason: string | null
  category?: { originalBoardId: string; finalBoardId: string; changed: boolean }
}) {
  const operationType = input.status === 'APPROVED'
    ? adminAuditOperations.POST_REVIEW_APPROVED
    : adminAuditOperations.POST_REVIEW_REJECTED
  const metadata = {
    fromStatus: input.previousStatus,
    toStatus: input.status,
    moderationStatus: input.status,
    rejectionReason: input.rejectionReason,
    ...(input.category ? {
      originalCategoryId: input.category.originalBoardId,
      finalCategoryId: input.category.finalBoardId,
      categoryChanged: input.category.changed,
    } : {}),
  }

  try {
    // Prefer the snapshot-rich audit row when the matching schema is present.
    await createAdminActionAudit(prisma, {
      operatorId: input.operatorId,
      action: input.action,
      operationType,
      targetType: 'POST',
      targetId: input.postId,
      targetTitle: input.title,
      targetUserId: input.authorId,
      targetUserName: input.authorName,
      targetUserUid: input.authorUid,
      reason: input.rejectionReason,
      metadata,
    })
    return
  } catch (error) {
    // The audit schema was extended without a migration in older production
    // databases. Fall back to the original columns so the audit trail remains
    // append-only without allowing it to roll back the moderation decision.
    logReviewError('audit', input.postId, input.action, error)
  }

  try {
    await prisma.adminAction.create({
      data: {
        adminId: input.operatorId,
        postId: input.postId,
        action: input.action,
        reason: input.rejectionReason,
        metadata: { ...metadata, operationType, targetType: 'POST', targetTitle: input.title, targetUserId: input.authorId, targetUserName: input.authorName, targetUserUid: input.authorUid },
      },
    })
  } catch (error) {
    logReviewError('audit-fallback', input.postId, input.action, error)
  }
}

async function writeReviewHistory(input: {
  postId: string
  actorId: string
  action: 'REVIEW_APPROVED' | 'REVIEW_REJECTED'
  status: ReviewStatus
  titleSnapshot: string
  rejectionReason: string | null
}, reviewAction: ReviewAction) {
  try {
    await createPostModerationHistory(prisma, input)
  } catch (error) {
    logReviewError('history', input.postId, reviewAction, error)
  }
}

async function writeReviewNotification(input: {
  postId: string
  action: ReviewAction
  status: ReviewStatus
  authorId: string
  operatorId: string
  title: string
  rejectionReason: string | null
  reviewedAt: Date
  notificationKey?: string
  boardChanged?: boolean
  originalBoardName?: string | null
  finalBoardName?: string | null
  scheduledPublishAt?: Date | null
  waitingForSchedule?: boolean
}) {
  try {
    if (!await isPostReviewAggregationActive()) await prisma.notification.updateMany({
      where: {
        readAt: null,
        AND: [legacyPostReviewWhere, { OR: [{ key: `post-review:${input.postId}` }, { key: { startsWith: `post-review:${input.postId}:` } }] }],
      },
      data: { isRead: true, readAt: input.reviewedAt },
    })
  } catch (error) {
    // Marking the administrator's queue notification read is optional.
    logReviewError('notification-read', input.postId, input.action, error)
  }

  const rejectedDeadline = input.status === 'REJECTED' && process.env.POST_REJECTION_RETENTION_ENABLED === 'true'
    ? rejectedPostDeadline({ kind: 'current', reviewedAt: input.reviewedAt }) : null
  const approvedContent = input.status === 'APPROVED'
    ? input.waitingForSchedule
      ? `你的帖子《${input.title}》已通过审核，等待定时发布。计划发布时间：${formatScheduledPostTime(input.scheduledPublishAt || '')}（北京时间）。`
      : input.boardChanged && input.originalBoardName && input.finalBoardName
      ? `你的帖子《${input.title}》已通过审核。\n为了更符合内容分类，我们已将帖子从「${input.originalBoardName}」调整至「${input.finalBoardName}」。\n帖子现已发布至「${input.finalBoardName}」。`
      : `你的帖子《${input.title}》已通过审核，并发布至「${input.finalBoardName || 'E院广场'}」。`
    : input.rejectionReason
      ? `你发布的帖子《${input.title}》未通过审核。原因：${input.rejectionReason}`
      : `你发布的帖子《${input.title}》未通过审核，请修改后重新提交。`

  try {
    const notice = {
      data: {
        recipientId: input.authorId,
        actorId: input.operatorId,
        type: 'ADMIN',
        key: input.notificationKey || `post-review-result:${input.postId}:${input.status}:${input.reviewedAt.getTime()}`,
        title: input.status === 'APPROVED' ? '你的帖子已通过审核' : '帖子未通过审核',
        content: approvedContent,
        link: `/posts/${input.postId}`,
      },
    } as const
    if (!rejectedDeadline) {
      await createNotification(notice)
      return true
    }

    // Moderation is already committed. The author notice, push outbox and
    // the matching cycle marker now commit together, without affecting review.
    return await prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM Post WHERE id = ${input.postId} FOR UPDATE`
      const markedAt = new Date()
      const current = await db.postRejectionRetention.updateMany({
        where: {
          postId: input.postId,
          rejectedAt: input.reviewedAt,
          recoverableUntil: { equals: rejectedDeadline, gt: markedAt },
          noticeCommittedAt: null,
          Post: { authorId: input.authorId, reviewedAt: input.reviewedAt, moderationStatus: 'REJECTED', isDeleted: false },
        },
        data: { noticeCommittedAt: markedAt },
      })
      if (current.count !== 1) return false
      await createNotificationWithDb(db, {
        data: {
          ...notice.data,
          content: approvedContent + rejectedPostNoticeSuffix(rejectedDeadline),
          link: rejectedPostNoticeLink(input.postId, input.reviewedAt),
        },
      })
      return true
    })
  } catch (error) {
    // Notification failure must not undo a committed moderation decision.
    logReviewError('notification-create', input.postId, input.action, error)
    return false
  }
}

async function refreshReviewBoardCount(boardId: string, postId: string, action: ReviewAction) {
  try {
    const postCount = await prisma.post.count({
      where: { boardId, status: 'PUBLISHED', publicationStatus: 'PUBLISHED', publishedAt: { not: null }, isDeleted: false, moderationStatus: 'APPROVED' },
    })
    await prisma.board.update({ where: { id: boardId }, data: { postCount } })
  } catch (error) {
    logReviewError('board-count', postId, action, error)
  }
}

async function clearApprovalFriendActivity(input: { postId: string; action: ReviewAction }) {
  try {
    await prisma.friendActivity.deleteMany({ where: { type: 'POST', targetUrl: `/posts/${input.postId}` } })
  } catch (error) {
    logReviewError('friend-activity-cleanup', input.postId, input.action, error)
  }
}

function serializePost(post: ReviewPostRow, history: PostModerationHistoryRow[]) {
  const { richContent, ...postWithoutRichContent } = post
  const rich = richContent == null ? null : validateRichPostContent(richContent)
  return {
    ...postWithoutRichContent,
    ...(rich?.valid ? { richContent: rich.value } : {}),
    Board: withForumBoardDisplayName(post.Board),
    content: postContentPlainText(post.content, richContent),
    summary: post.summary ? postContentPlainText(post.summary) : post.summary,
    createdAt: post.createdAt.toISOString(),
    reviewedAt: post.reviewedAt?.toISOString() || null,
    scheduledPublishAt: post.scheduledPublishAt?.toISOString() || null,
    publishedAt: post.publishedAt?.toISOString() || null,
    User: { ...post.User, Profile: post.User.Profile ? { ...post.User.Profile, avatarUrl: profileImageUrl(post.User.Profile.avatarUrl) } : null },
    ReviewedBy: post.ReviewedBy
      ? { id: post.ReviewedBy.id, uid: post.ReviewedBy.uid, name: userSnapshotName(post.ReviewedBy) }
      : null,
    PostModerationHistory: history.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
    PostMedia: post.PostMedia.map((media) => ({
      ...media,
      url: publicImageUrl(media.url) || media.url,
      thumbnail: publicImageUrl(media.thumbnail),
      videoUrl: livePhotoIdFromUrl(media.url) ? `/api/media/live-photo/${livePhotoIdFromUrl(media.url)}/video` : null,
    })),
  }
}

export async function GET(request: Request) {
  const guard = await requireAdmin('post_manage', request)
  if (!guard.user) return guard.response
  const params = new URL(request.url).searchParams
  const postId = sanitizeText(params.get('postId'), 80).trim()
  const rawStatus = new URL(request.url).searchParams.get('status')
  const status: PostModerationStatus | 'ALL' = rawStatus === 'ALL'
    ? 'ALL'
    : isPostModerationStatus(rawStatus) ? rawStatus : 'PENDING'
  const rawPage = Number(new URL(request.url).searchParams.get('page') || '1')
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1
  // #2 关键词搜索：标题 / 正文 / 作者昵称 / UID / 帖子 ID。
  // 统一 trim；空字符串视为「不过滤」（保持原有全部列表行为）。
  // 注意：MySQL 不支持 mode: 'insensitive'，这里使用原生 contains（LIKE）即可满足中文搜索。
  const keyword = sanitizeText(params.get('keyword'), 80).trim()
  const contentType = params.get('contentType')
  const keywordFilter = keyword
    ? {
        OR: [
          { title: { contains: keyword } },
          { content: { contains: keyword } },
          { User: { nickname: { contains: keyword } } },
          { id: keyword },
          ...(/^\d+$/.test(keyword) && Number(keyword) <= 2147483647 ? [{ User: { uid: Number(keyword) } }] : []),
        ],
      }
    : {}
  const where: Prisma.PostWhereInput = status === 'ALL'
    ? { isDeleted: false, ...keywordFilter }
    : { moderationStatus: status, isDeleted: false, ...keywordFilter }
  where.NOT = { WebVideoSubmission: { is: { state: { in: ['PROCESSING', 'FAILED'] } } } }
  if (postId) where.id = postId
  if (contentType && Object.values(PostContentType).includes(contentType as PostContentType)) where.contentType = contentType as PostContentType
  try {
    const total = await prisma.post.count({ where })
    // 页码夹紧：超出范围的页码（如批量删除后当前页被清空）回退到最后一页，
    // 客户端始终拿到有效内容，无需额外往返。
    const totalPages = Math.max(1, Math.ceil(total / POST_REVIEW_PAGE_SIZE))
    const safePage = Math.min(page, totalPages)
    const pageRows = await prisma.post.findMany({
      where,
      orderBy: status === 'PENDING' || status === 'ALL'
        ? [{ createdAt: 'desc' as const }, { id: 'desc' as const }]
        : [{ reviewedAt: 'desc' as const }, { createdAt: 'desc' as const }, { id: 'desc' as const }],
      skip: (safePage - 1) * POST_REVIEW_PAGE_SIZE,
      take: POST_REVIEW_PAGE_SIZE + 1,
      select: { ...reviewSelect, Report: { take: postId ? 10 : 0, orderBy: { createdAt: 'desc' }, select: { id: true, status: true, reason: true } } },
    })
    const hasMore = pageRows.length > POST_REVIEW_PAGE_SIZE
    const posts = pageRows.slice(0, POST_REVIEW_PAGE_SIZE)
    const historyByPostId = await loadPostModerationHistoryByPostIds(posts.map((post) => post.id), 'admin.posts.review.list')
    return NextResponse.json({
      posts: posts.map(({ Report, ...post }) => ({ ...serializePost(post, historyByPostId.get(post.id) || []), ...(postId ? { reports: Report } : {}) })),
      status,
      page: safePage,
      hasMore,
      total,
      totalPages,
      keyword,
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } })
  } catch (error) {
    console.error('[admin.posts.review.list]', { status, page, keyword, error: describePostModerationHistoryError(error) })
    return NextResponse.json({ message: '审核列表暂时无法加载，请稍后重试', status, page, keyword }, { status: 503 })
  }
}

export async function PATCH(request: Request) {
  const originError = rejectInvalidRequestOrigin(request)
  if (originError) return originError
  const guard = await requireRequestAdmin(request, 'post_manage')
  if (!guard.user) return guard.response
  const body = await request.json().catch(() => null)
  const requestedStatus = body?.status
  if (requestedStatus !== 'APPROVED' && requestedStatus !== 'REJECTED') {
    return NextResponse.json({ message: '璇烽€夋嫨閫氳繃鎴栨嫆缁濓紒' }, { status: 400 })
  }
  const status: ReviewStatus = requestedStatus
  const action: ReviewAction = status === 'APPROVED' ? 'APPROVE_POST' : 'REJECT_POST'
  const postId = sanitizeText(body?.postId, 80)
  if (!postId) return NextResponse.json({ message: '甯栧瓙 ID 鏃犳晥' }, { status: 400 })
  const rejectionReason = status === 'REJECTED'
    ? (typeof body?.rejectionReason === 'string' ? body.rejectionReason.trim() : '')
    : null
  if (status === 'REJECTED' && !rejectionReason) {
    return NextResponse.json({ message: '拒绝帖子时必须填写拒绝理由' }, { status: 400 })
  }

  // 「发布分区」只对通过审核有意义，且只有审核管理员能指定（requireAdmin 已拦截普通用户）。
  // 分区必须是现有广场真实分区（含 configured: 快捷选择器，服务端会落库为真实 Board 行）；
  // 不存在的、已停用的分区一律拒绝，绝不写死名称或凭空新建分区。
  const boardSelectionId = status === 'APPROVED' && typeof body?.boardId === 'string'
    ? sanitizeText(body.boardId, 80).trim()
    : ''
  const boardTarget = boardSelectionId ? await resolveReviewBoardTarget(boardSelectionId) : null
  if (boardSelectionId && !boardTarget) {
    return NextResponse.json({ message: '板块不存在或已停用，无法发布到该分区', errors: { boardId: '板块无效' } }, { status: 400 })
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Serialize concurrent reviews of the same Post row before reading its state.
      await tx.$queryRaw`SELECT \`id\` FROM \`Post\` WHERE \`id\` = ${postId} FOR UPDATE`
      const reviewedAt = new Date()
      const current = await tx.post.findFirst({
        where: { id: postId, isDeleted: false },
        select: {
          id: true,
          authorId: true,
          boardId: true,
          title: true,
          status: true,
          isDeleted: true,
          moderationStatus: true,
          publicationStatus: true,
          scheduledPublishAt: true,
          publishedAt: true,
          reviewedAt: true,
          rejectionReason: true,
          expiryType: true,
          expiresAt: true,
          WebVideoSubmission: { select: { state: true } },
          Board: { select: { id: true, name: true, slug: true } },
          User: { select: { uid: true, nickname: true, Profile: { select: { displayName: true } } } },
        },
      })
      if (!current) throw new Error('POST_NOT_FOUND')
      if (current.WebVideoSubmission && ['PROCESSING', 'FAILED'].includes(current.WebVideoSubmission.state)) throw new Error('VIDEO_SUBMISSION_HELD')
      if (body?.expectedStatus === 'APPROVED' && current.moderationStatus !== 'APPROVED') throw new Error('POST_REVIEW_ALREADY_REVIEWED')
      if (current.moderationStatus === status) {
        throw new Error('POST_REVIEW_ALREADY_REVIEWED')
      }
      if (current.moderationStatus === 'REJECTED' && status === 'APPROVED') {
        throw new Error('REVIEW_CONFLICT_REJECT_WINS')
      }
      if (!canTransitionPostModerationStatus(current.moderationStatus, status)) throw new Error('POST_REVIEW_STATUS_UNSUPPORTED')

      // 通过审核时若管理员调整了发布分区，正式 Post.boardId 在同一个事务里更新：
      // 分区变更只随「审核通过」落库，拒绝/退出/关闭页面都不会提前改动正式帖子。
      const finalBoardId = boardTarget?.id || current.boardId
      const boardChanged = status === 'APPROVED' && finalBoardId !== current.boardId
      const finalBoardName = boardTarget?.name || current.Board?.name || null
      const publishesNow = status === 'APPROVED' && shouldPublishPostOnApproval({
        publicationStatus: current.publicationStatus,
        scheduledPublishAt: current.scheduledPublishAt,
        now: reviewedAt,
      })
      const waitingForSchedule = status === 'APPROVED' && !publishesNow
      const updateData: Prisma.PostUpdateManyMutationInput = {
        ...buildPostReviewUpdate({ status, reviewedAt, reviewedById: guard.user.id, rejectionReason }),
        ...(boardChanged ? { boardId: finalBoardId } : {}),
        ...(status === 'APPROVED' && publishesNow ? {
          status: 'PUBLISHED',
          publicationStatus: 'PUBLISHED',
          publishedAt: reviewedAt,
          ...resolvePostExpiry(current.expiryType, reviewedAt),
        } : waitingForSchedule ? {
          status: 'DRAFT',
          publicationStatus: 'SCHEDULED',
          publishedAt: null,
          expiresAt: null,
        } : {}),
      }
      const reviewBefore = await readPostReviewMembership(tx, postId)
      const updateResult = await tx.post.updateMany({
        where: { id: postId, isDeleted: false, moderationStatus: current.moderationStatus },
        data: updateData,
      })
      if (updateResult.count !== 1) throw new Error('POST_ALREADY_REVIEWED')
      await recordPostReviewTransition(tx, postId, reviewBefore)
      if (status === 'APPROVED') {
        const publicationEvent = await tx.postPublicationEvent.findUnique({ where: { postId }, select: { id: true, status: true } })
        if (!publicationEvent) {
          // Pre-feature pending submissions have no outbox row. Create their
          // first event atomically with approval so legacy reviews still run
          // the same post-publication effects exactly once.
          await tx.postPublicationEvent.create({
            data: {
              postId,
              triggerType: 'POST_APPROVED',
              status: publishesNow ? 'PENDING' : 'WAITING',
              availableAt: reviewedAt,
            },
          })
        } else if (publishesNow && publicationEvent.status === 'WAITING') {
          await tx.postPublicationEvent.update({
            where: { id: publicationEvent.id },
            data: { status: 'PENDING', availableAt: reviewedAt, lastError: null },
          })
        } else if (waitingForSchedule && publicationEvent.status !== 'WAITING') {
          throw new Error('POST_PUBLICATION_EVENT_INVALID_STATE')
        }
      } else if (status === 'REJECTED') {
        await tx.postPublicationEvent.updateMany({
          where: { postId, status: 'WAITING' },
          data: { status: 'CANCELLED', completedAt: reviewedAt, lockedAt: null, lockToken: null },
        })
      }
      if (process.env.POST_REJECTION_RETENTION_ENABLED === 'true') {
        const deadline = status === 'REJECTED' ? rejectedPostDeadline({ kind: 'current', reviewedAt }) : null
        if (deadline) {
          const cycle = { rejectedAt: reviewedAt, recoverableUntil: deadline, nextEligibleAt: deadline }
          await tx.postRejectionRetention.upsert({
            where: { postId },
            create: { postId, ...cycle },
            update: { ...cycle, noticeCommittedAt: null, editLeaseUntil: null },
          })
        } else {
          // Disarm selection without cascading a private draft when moderation wins the race.
          await tx.postRejectionRetention.updateMany({ where: { postId }, data: { nextEligibleAt: null } })
        }
      }

      const updated = await tx.post.findUniqueOrThrow({
        where: { id: postId },
        select: { id: true, status: true, isDeleted: true, moderationStatus: true, publicationStatus: true, scheduledPublishAt: true, publishedAt: true, reviewedAt: true, rejectionReason: true, boardId: true },
      })
      if (status === 'REJECTED' && current.moderationStatus === 'APPROVED') {
        // The passive publish reward belongs to the currently public state;
        // reverse only that existing ledger entry when a later rejection wins.
        // One-time FIRST_POST completion remains a separate manual claim.
        await reverseGrowthRewardForEvent(tx, {
          userId: current.authorId,
          taskCode: 'PUBLISH_POST_ACTIVE',
          sourceEventId: `post:${current.id}`,
          postId: current.id,
          reason: '帖子审核拒绝，撤销发布奖励',
          now: reviewedAt,
        })
      }
      return {
        changed: true,
        post: updated,
        previousStatus: current.moderationStatus,
        reviewedAt,
        current,
        boardChanged,
        finalBoardId,
        finalBoardName,
        originalBoardName: current.Board?.name || null,
        waitingForSchedule,
        publishesNow,
      }
    })
    requestPostReviewAggregateWake()
    const current = result.current
    const reviewStatus = result.post.moderationStatus as ReviewStatus
    await writeReviewAudit({
      operatorId: guard.user.id,
      postId,
      action,
      status: reviewStatus,
      title: current.title,
      authorId: current.authorId,
      authorName: current.User.nickname || 'E院用户',
      authorUid: current.User.uid,
      previousStatus: result.previousStatus,
      rejectionReason: result.post.rejectionReason,
      category: {
        originalBoardId: current.boardId,
        finalBoardId: result.boardChanged ? result.finalBoardId : current.boardId,
        changed: Boolean(result.boardChanged),
      },
    })
    await writeReviewHistory({
      postId,
      actorId: guard.user.id,
      action: reviewStatus === 'APPROVED' ? 'REVIEW_APPROVED' : 'REVIEW_REJECTED',
      status: reviewStatus,
      titleSnapshot: current.title,
      rejectionReason: result.post.rejectionReason,
    }, action)
    await writeReviewNotification({
      postId,
      action,
      status: reviewStatus,
      authorId: current.authorId,
      operatorId: guard.user.id,
      title: current.title,
      rejectionReason: result.post.rejectionReason,
      reviewedAt: result.reviewedAt,
      boardChanged: Boolean(result.boardChanged),
      originalBoardName: result.originalBoardName,
      finalBoardName: result.finalBoardName,
      waitingForSchedule: result.waitingForSchedule,
      scheduledPublishAt: result.current.scheduledPublishAt,
    })
    await refreshReviewBoardCount(current.boardId, postId, action)
    if (result.boardChanged) {
      await refreshReviewBoardCount(result.finalBoardId, postId, action)
    }
    if (reviewStatus === 'APPROVED' && result.publishesNow) {
      try {
        await processPostPublicationEventForPost(postId, result.reviewedAt)
      } catch (error) {
        logReviewError('publication-event', postId, action, error)
      }
    } else {
      if (reviewStatus === 'REJECTED') await clearApprovalFriendActivity({ postId, action })
    }

    try {
      emitRealtimeMany([guard.user.id, current.authorId], 'notification')
    } catch (error) {
      logReviewError('realtime', postId, action, error)
    }
    try {
      revalidatePath('/community')
      revalidatePath('/forum')
      revalidatePath('/trending')
      revalidatePath('/rankings')
      revalidatePath('/search')
      revalidatePath('/profile')
      revalidatePath('/admin/posts/review')
      revalidatePath('/user/[uid]', 'page')
      revalidatePath(`/posts/${postId}`)
      revalidateTag('trending-posts')
      revalidateTag(HOME_FEATURED_POSTS_CACHE_TAG)
    } catch (error) {
      logReviewError('cache', postId, action, error)
    }
    return NextResponse.json({ post: result.post, previousStatus: result.previousStatus, waitingForSchedule: result.waitingForSchedule, publishesNow: result.publishesNow })
  } catch (error) {
    logReviewError('core', postId, action, error)
    if (error instanceof Error && error.message === 'REVIEW_CONFLICT_REJECT_WINS') {
      return NextResponse.json({ code: 'REVIEW_CONFLICT_REJECT_WINS', message: '该内容已被拒绝，无法再次通过' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'POST_REVIEW_ALREADY_REVIEWED') {
      return NextResponse.json({ code: 'ALREADY_REVIEWED', message: '该内容已被其他管理员处理，请刷新后查看最新状态' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'POST_ALREADY_REVIEWED') {
      return NextResponse.json({ code: 'REVIEW_CONFLICT', message: '该内容已被其他管理员处理，请刷新后查看最新状态' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'VIDEO_SUBMISSION_HELD') {
      return NextResponse.json({ code: 'VIDEO_SUBMISSION_HELD', message: '视频尚未处理完成，不能进入普通审核。' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'POST_REVIEW_STATUS_UNSUPPORTED') {
      return NextResponse.json({ code: 'REVIEW_NOT_ALLOWED', message: '该帖子当前状态不支持普通审核操作，请刷新后重试' }, { status: 409 })
    }
    if (error instanceof Error && error.message === 'POST_NOT_FOUND') {
      return NextResponse.json({ message: '帖子不存在或已删除' }, { status: 404 })
    }
    return NextResponse.json({ message: '审核失败，请稍后重试' }, { status: 500 })
  }
}
