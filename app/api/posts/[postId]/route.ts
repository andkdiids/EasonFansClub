import { readPostReviewMembership, recordPostReviewTransition, isPostReviewAggregationActive, requestPostReviewAggregateWake } from '@/lib/post-review-aggregate'
import { parseRejectedPostRecoveryScope } from '@/lib/rejected-post-retention'
import { validateScopedDynamicReferences } from '@/lib/scoped-dynamic-content'
import { randomUUID } from 'node:crypto'
import { createPostBrowsePermit } from '@/lib/post-browse-permit'
import { Prisma } from '@prisma/client'
import { revalidatePath, revalidateTag } from 'next/cache'
import { NextResponse } from 'next/server'
import { adminAuditOperations, createAdminActionAudit, createPostModerationHistory } from '@/lib/admin-audit'
import { awardFeaturedPostRewards } from '@/lib/community-rewards'
import { type SessionUser } from '@/lib/auth'
import { triggerBadgeEvaluation } from '@/lib/badge-rule-engine'
import { hasAdminPermission, isSuperAdmin, isPrivilegedPostAuthor } from '@/lib/admin-permissions'
import { legacyRetainedAttachmentOrder, parsePostAttachmentEdit, planPostAttachmentEdit, postAttachmentRevision } from '@/lib/post-attachment-edit-order'
import { deletePost } from '@/lib/post-deletion'
import { hasTooManyContentImages, MAX_CONTENT_IMAGES, publicContentImageMarkers } from '@/lib/content-images'
import { isSupabaseStorageUrl, publicImageUrl } from '@/lib/images'
import { isLivePhotoMarker, livePhotoIdFromMarker, livePhotoIdFromUrl } from '@/lib/live-photo-markers'
import { resolveLivePhotoMedia, cleanupAssetsForDeletedPost } from '@/lib/live-photo-service'
import { prisma } from '@/lib/prisma'
import { emitRealtimeToAdmins } from '@/lib/realtime'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { getConfiguredForumBoardBySelectionId, withForumBoardDisplayName } from '@/lib/boards'
import { requireRequestUser, resolveRequestAuth, sanitizeText } from '@/lib/security'
import { checkPostForbiddenWords, formatPostForbiddenWordFieldErrors, formatPostForbiddenWordMessage, CONTENT_CONTAINS_BANNED_WORD, publicModerationText } from '@/lib/content-moderation'
import { createManyNotifications } from '@/lib/notification-write'
import { buildReviewCenterUrl } from '@/lib/review-center'
import { HOME_FEATURED_POSTS_CACHE_TAG } from '@/lib/home-data'
import {
  logPostRichContentCompatibilityMode,
  resolvePostContentInput,
} from '@/lib/post-rich-content-compat'
import { InvalidPostMusicReferenceError, validateAndNormalizePostMusicReferences } from '@/lib/post-music-references'
import {
  findPublicPostReferences,
  findPublicUserMentions,
  hydrateRichTextReferences,
  InvalidActivityReferenceError,
  InvalidMaterialReferenceError,
  InvalidPostReferenceError,
  InvalidUserMentionError,
  validateAndNormalizeRichTextReferences,
} from '@/lib/rich-text-references'
import { countMusicReferenceNodes, MAX_RICH_TEXT_MUSIC_REFERENCES, validateRichPostContent } from '@/lib/rich-text'
import { collectPostTopicNames, PostTopicInputError, syncPostTopics } from '@/lib/post-topics'
import { isPostExpired } from '@/lib/post-lifecycle'
import { getActiveWebPostVideoPolicy } from '@/lib/web-post-video-runtime'
import { claimPostVideosForNewPost, parseRequestedWebPostVideoIds } from '@/lib/web-post-video-publish'
import { parseRemovedVideoMediaIds, planWebPostVideoEdit } from '@/lib/web-post-video-edit'
import { VideoPolicyError } from '@/lib/web-post-video-policy'
import { parsePostVisibility } from '@/lib/post-moderation'
import { saveHeldVideoPostText } from '@/lib/web-post-video-held-edit'

type Params = { params: Promise<{ postId: string }> }

const POST_DETAIL_REPLY_LIMIT = 50

const postDetailSelect = {
  id: true,
  title: true,
  content: true,
  richContent: true,
  ipRegion: true,
  viewCount: true,
  likeCount: true,
  replyCount: true,
  isPinned: true,
  profilePinnedAt: true,
  userPostGroupId: true,
  visibility: true,
  isFeatured: true,
  isDeleted: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  authorId: true,
  boardId: true,
  contentType: true,
  favoriteCount: true,
  isLocked: true,
  isRecommended: true,
  publishedAt: true,
  publicationStatus: true,
  scheduledPublishAt: true,
  readUserCount: true,
  shareCount: true,
  status: true,
  moderationStatus: true,
  moderationReason: true,
  matchedBannedWords: true,
  reviewedAt: true,
  reviewedById: true,
  rejectionReason: true,
  summary: true,
  expiryType: true,
  expiresAt: true,
  stickerId: true,
  WebVideoSubmission: { select: { state: true } },
  User: {
    select: {
      id: true,
      nickname: true,
      usernameModerationStatus: true,
      nicknameModerationStatus: true,
      nicknameViolationDisplay: true,
      level: true,
      avatarUrl: true,
      Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true } },
    },
  },
  Board: { select: { name: true, slug: true } },
  PostTopic: { select: { Topic: { select: { id: true, name: true } } } },
  Reply: {
    where: {
      isDeleted: false,
      User: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    },
    orderBy: { createdAt: 'asc' as const },
    take: POST_DETAIL_REPLY_LIMIT,
    select: {
      id: true,
      content: true,
      ipRegion: true,
      stickerId: true,
      isDeleted: true,
      moderationStatus: true,
      moderationReason: true,
      matchedBannedWords: true,
      isPinned: true,
      deletedAt: true,
      createdAt: true,
      updatedAt: true,
      postId: true,
      authorId: true,
      parentId: true,
      likeCount: true,
      User: {
        select: {
          id: true,
          nickname: true,
          usernameModerationStatus: true,
          nicknameModerationStatus: true,
          nicknameViolationDisplay: true,
          level: true,
          avatarUrl: true,
          Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true } },
        },
      },
    },
  },
  PostMedia: {
    where: { type: { in: ['IMAGE', 'LIVE_PHOTO'] as ('IMAGE' | 'LIVE_PHOTO')[] } },
    orderBy: { sortOrder: 'asc' as const },
    select: { id: true, url: true, thumbnail: true, width: true, height: true, sortOrder: true, type: true },
  },
} satisfies Prisma.PostSelect

function redactPostDeleteErrorText(value: string) {
  return value
    .replace(/\b(?:mysql|mariadb|postgres(?:ql)?|prisma(?:\+postgres)?):\/\/[^\s'\"]+/gi, (match) => `${match.slice(0, match.indexOf('://') + 3)}[redacted]`)
    .replace(/\b(password|passwd|secret|token|cookie|authorization|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
}

function safePostDeleteErrorMeta(value: unknown) {
  if (!value || typeof value !== 'object') return undefined
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).slice(0, 20).map(([key, item]) => {
    if (/authorization|cookie|database|password|secret|token|url/i.test(key)) return [key, '[redacted]']
    if (typeof item === 'string') return [key, redactPostDeleteErrorText(item).slice(0, 500)]
    return [key, item]
  }))
}

function describePostDeleteError(error: unknown) {
  const knownError = error instanceof Prisma.PrismaClientKnownRequestError
  return {
    errorName: error instanceof Error ? error.name : 'UnknownError',
    errorCode: knownError ? error.code : undefined,
    meta: knownError ? safePostDeleteErrorMeta(error.meta) : undefined,
    message: redactPostDeleteErrorText(error instanceof Error ? error.message : String(error)),
  }
}

function postDeleteErrorResponse(error: unknown, postId: string, userId: string) {
  const errorMessage = error instanceof Error ? error.message : ''
  const errorCode = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : undefined
  console.error('[posts.delete]', { postId, userId, ...describePostDeleteError(error) })

  if (errorMessage === 'POST_DELETE_FORBIDDEN') {
    return NextResponse.json({ message: '你只能删除自己发布的帖子' }, { status: 403 })
  }
  if (errorMessage === 'POST_NOT_FOUND' || errorMessage === 'POST_ALREADY_DELETED' || errorCode === 'P2025') {
    return NextResponse.json({ message: '帖子不存在或已经被删除' }, { status: 404 })
  }
  return NextResponse.json({ message: '删除帖子失败，请稍后重试' }, { status: 500 })
}

function describePostEditError(error: unknown) {
  const knownError = error instanceof Prisma.PrismaClientKnownRequestError
  const errorRecord = error && typeof error === 'object' ? error as Record<string, unknown> : undefined
  const stack = error instanceof Error ? error.stack : undefined
  return {
    errorName: error instanceof Error ? error.name : 'UnknownError',
    errorCode: typeof errorRecord?.code === 'string' ? errorRecord.code : undefined,
    prismaCode: knownError ? error.code : undefined,
    meta: knownError ? safePostDeleteErrorMeta(error.meta) : undefined,
    message: redactPostDeleteErrorText(error instanceof Error ? error.message : String(error)),
    stack: stack ? redactPostDeleteErrorText(stack).slice(0, 4000) : undefined,
  }
}

type PostMutationOperation = 'edit' | 'feature' | 'pin' | 'delete' | 'manage'

function getPostMutationOperation(phase: string): PostMutationOperation {
  if (phase.startsWith('feature')) return 'feature'
  if (phase.startsWith('pin')) return 'pin'
  if (phase.startsWith('delete')) return 'delete'
  if (phase.startsWith('edit')) return 'edit'
  return 'manage'
}

function logPostEditError(error: unknown, postId: string, userId: string, phase: string) {
  console.error('[posts.update]', {
    operation: getPostMutationOperation(phase),
    postId,
    userId,
    phase,
    ...describePostEditError(error),
  })
}

function postEditErrorResponse(error: unknown, postId: string, userId: string, phase: string) {
  logPostEditError(error, postId, userId, phase)
  const operation = getPostMutationOperation(phase)
  const isFeatureOperation = operation === 'feature'
  const errorMessage = error instanceof Error ? error.message : ''
  const errorRecord = error && typeof error === 'object' ? error as Record<string, unknown> : undefined
  const errorCode = typeof errorRecord?.code === 'string' ? errorRecord.code : undefined
  const prismaCode = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : errorCode

  if (errorMessage === 'POST_NOT_FOUND' || errorMessage === 'POST_ALREADY_DELETED' || prismaCode === 'P2025') {
    return NextResponse.json({ ok: false, code: 'POST_NOT_FOUND', message: '帖子不存在或已经被删除' }, { status: 404 })
  }
  if (errorMessage === 'POST_RECOVERY_CONFLICT') {
    return NextResponse.json({ code: errorMessage, message: '本轮审核状态或草稿已变化，请重新打开通知。' }, { status: 409 })
  }
  if (errorMessage === 'POST_SCHEDULE_CANCELLED') {
    return NextResponse.json({ ok: false, code: errorMessage, message: '该定时发布已取消，不能继续编辑并重新提交；如需发布请新建帖子' }, { status: 409 })
  }
  if (prismaCode === 'P2003') {
    return NextResponse.json({ ok: false, code: isFeatureOperation ? 'POST_FEATURE_REFERENCE_INVALID' : 'POST_EDIT_REFERENCE_INVALID', message: isFeatureOperation ? '设置精华所需的帖子或作者关联已失效，请刷新后重试' : '帖子关联的板块或用户已失效，请刷新后重试' }, { status: 409 })
  }
  if (prismaCode === 'P2002') {
    return NextResponse.json({ ok: false, code: isFeatureOperation ? 'POST_FEATURE_CONFLICT' : 'POST_EDIT_CONFLICT', message: isFeatureOperation ? '设置精华发生重复提交，请刷新后重试' : '保存发生冲突，请刷新后重试' }, { status: 409 })
  }
  if (prismaCode === 'P2021' || prismaCode === 'P2022') {
    return NextResponse.json({ ok: false, code: isFeatureOperation ? 'POST_FEATURE_SCHEMA_UNAVAILABLE' : 'POST_EDIT_SCHEMA_UNAVAILABLE', message: '帖子服务暂时不可用，请联系管理员' }, { status: 503 })
  }
  if (prismaCode === 'P1001' || prismaCode === 'P1002' || prismaCode === 'P1008' || prismaCode === 'P1017' || prismaCode === 'P2024' || prismaCode === 'P2028') {
    return NextResponse.json({ ok: false, code: isFeatureOperation ? 'POST_FEATURE_DATABASE_UNAVAILABLE' : 'POST_EDIT_DATABASE_UNAVAILABLE', message: '帖子服务暂时不可用，请联系管理员' }, { status: 503 })
  }
  if (prismaCode === 'P2034') {
    return NextResponse.json({ ok: false, code: isFeatureOperation ? 'POST_FEATURE_CONFLICT' : 'POST_EDIT_CONFLICT', message: isFeatureOperation ? '设置精华发生并发冲突，请刷新后重试' : '保存发生并发冲突，请刷新后重试' }, { status: 409 })
  }
  return NextResponse.json({ ok: false, code: isFeatureOperation ? 'POST_FEATURE_FAILED' : 'POST_EDIT_FAILED', message: isFeatureOperation ? '设置精华失败，请稍后重试' : '保存失败，请稍后重试' }, { status: 500 })
}

// 帖子删除核心语义已抽到 lib/post-deletion.ts 的 deletePost()，
// 详情页单删 / 个人主页单删 / 用户批量删 / 管理员批量删 全部复用它。

async function postDeleteResponse(postId: string, user: SessionUser, canManagePosts: boolean) {
  try {
    const result = await deletePost({ postId, actor: user, canManagePosts })

    if (canManagePosts) {
      try {
        // Audit is valuable, but a drifted/partially migrated audit table must
        // not roll back the already committed content deletion.
        await prisma.$transaction((tx) => createAdminActionAudit(tx, { ...result.audit, reason: result.audit.reason ?? null }))
      } catch (error) {
        console.error('[posts.delete.audit]', { postId, userId: user.id, ...describePostDeleteError(error) })
      }
    }

    try {
      await cleanupAssetsForDeletedPost(postId)
    } catch (error) {
      console.error('[posts.delete.live-photo-cleanup]', { postId, userId: user.id, ...describePostDeleteError(error) })
    }

    try {
      revalidatePath('/forum')
      revalidatePath('/community')
      revalidatePath('/trending')
      revalidatePath('/rankings')
      revalidatePath('/search')
      revalidatePath('/profile')
      revalidatePath('/user/[uid]', 'page')
      revalidatePath(`/posts/${postId}`)
      revalidateTag('trending-posts')
      revalidateTag(HOME_FEATURED_POSTS_CACHE_TAG)
    } catch (error) {
      console.error('[posts.delete.cache]', { postId, userId: user.id, ...describePostDeleteError(error) })
    }

    return NextResponse.json({ ok: true, post: result.post, message: '帖子已删除' })
  } catch (error) {
    return postDeleteErrorResponse(error, postId, user.id)
  }
}

function stripUnsafeHtml(value: string) {
  return value
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<\/?p>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim()
}

function createSummary(content: string, length = 180) {
  return content.length > length ? `${content.slice(0, length)}...` : content
}

/** 校验单个图片 URL 是否为可接受的存储地址（仅允许腾讯云 COS，禁止 Supabase 等旧地址）。 */
function isAcceptableImageUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const url = value.trim()
  if (!url) return false
  if (isSupabaseStorageUrl(url)) return false
  return url.startsWith('http://') || url.startsWith('https://')
}

export async function GET(request: Request, { params }: Params) {
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const viewer = auth.user
  const { postId } = await params
  const viewerCanManagePosts = Boolean(viewer && await hasAdminPermission(viewer, 'post_manage'))
  const viewerCanManageReplies = Boolean(viewer && await hasAdminPermission(viewer, 'reply_manage'))
  const post = await prisma.post.findFirst({
    where: {
      id: postId,
      isDeleted: false,
      ...(viewerCanManagePosts ? {} : {
        OR: [
          {
            visibility: 'PUBLIC' as const,
            status: 'PUBLISHED',
            publicationStatus: 'PUBLISHED',
            publishedAt: { not: null },
            moderationStatus: { in: ['APPROVED', 'VIOLATION'] as const },
          },
          ...(viewer ? [{ authorId: viewer.id }] : []),
        ],
      }),
      User: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    },
    select: postDetailSelect,
  })

  if (!post) {
    return NextResponse.json({ message: '帖子不存在' }, { status: 404 })
  }
  if (!viewerCanManagePosts && post.User.id !== viewer?.id && isPostExpired(post.expiresAt)) {
    return NextResponse.json({ message: '这条限时内容已经消失啦', code: 'POST_EXPIRED' }, { status: 404 })
  }

  const { User, Board, Reply, PostMedia, PostTopic, WebVideoSubmission, userPostGroupId, ...postData } = post
  const viewerIsAuthor = Boolean(viewer && viewer.id === post.authorId)
  const videoHeld = WebVideoSubmission?.state === 'PROCESSING' || WebVideoSubmission?.state === 'FAILED'
  // Ordinary editor does not handle held submissions; leave that separate
  // revision-based owner workflow untouched.
  const canEdit = !videoHeld && Boolean(viewerCanManagePosts || (viewerIsAuthor && post.publicationStatus !== 'CANCELLED'))
  const viewerLikedReplyIds = viewer && Reply.length
    ? new Set((await prisma.replyLike.findMany({
      where: { userId: viewer.id, replyId: { in: Reply.map((reply) => reply.id) } },
      select: { replyId: true },
    })).map((like) => like.replyId))
    : new Set<string>()
  const viewerLikedPost = viewer
    ? Boolean(await prisma.like.findUnique({ where: { postId_userId: { postId, userId: viewer.id } }, select: { id: true } }))
    : false
  const author = User.Profile ? {
    ...User,
    nickname: getPublicUserDisplayName(User),
    avatarUrl: publicImageUrl(User.avatarUrl),
    Profile: {
      ...User.Profile,
      avatarUrl: publicImageUrl(User.Profile.avatarUrl),
      displayName: getPublicUserDisplayName(User),
    },
  } : { ...User, nickname: getPublicUserDisplayName(User), avatarUrl: publicImageUrl(User.avatarUrl) }
  let publicRichContent = postData.moderationStatus === 'VIOLATION'
    ? null
    : (() => {
        const result = validateRichPostContent(postData.richContent)
        return result.valid ? result.value : null
      })()
  if (publicRichContent) {
    try {
      publicRichContent = await hydrateRichTextReferences(publicRichContent, findPublicPostReferences, findPublicUserMentions)
    } catch (error) {
      console.warn('[posts:api-rich-content-hydration]', { postId, error: error instanceof Error ? error.message : String(error) })
    }
  }
  return NextResponse.json({
    post: {
      ...postData,
      title: publicModerationText(postData.title, postData.moderationStatus),
      content: publicModerationText(publicContentImageMarkers(postData.content), postData.moderationStatus),
      richContent: publicRichContent,
      author,
      board: withForumBoardDisplayName(Board),
      topics: PostTopic.map(({ Topic }) => Topic),
      likedByMe: viewerLikedPost,
      canEdit,
      canManagePosts: viewerCanManagePosts,
      canManageReplies: viewerCanManageReplies,
      canDelete: viewerIsAuthor || viewerCanManagePosts,
      canProfilePin: viewerIsAuthor,
      userPostGroupId: viewerIsAuthor ? userPostGroupId : null,
      browsePermit: viewer && request.headers.has('authorization') ? createPostBrowsePermit(viewer.id, postId) : undefined,
      media: PostMedia.map((media) => ({
        ...media,
        url: publicImageUrl(media.url) || media.url,
        thumbnail: publicImageUrl(media.thumbnail),
        mediaType: media.type,
        videoUrl: livePhotoIdFromUrl(media.url) ? `/api/media/live-photo/${livePhotoIdFromUrl(media.url)}/video` : null,
      })),
      replies: Reply.map(({ User: replyAuthor, ...reply }) => ({
        ...reply,
        canDelete: Boolean(viewer && (viewer.id === replyAuthor.id || viewerCanManageReplies)),
        liked: viewerLikedReplyIds.has(reply.id),
        content: publicModerationText(publicContentImageMarkers(reply.content), reply.moderationStatus),
        author: replyAuthor.Profile ? {
          ...replyAuthor,
          nickname: getPublicUserDisplayName(replyAuthor),
          avatarUrl: publicImageUrl(replyAuthor.avatarUrl),
          Profile: {
            ...replyAuthor.Profile,
            avatarUrl: publicImageUrl(replyAuthor.Profile.avatarUrl),
            displayName: getPublicUserDisplayName(replyAuthor),
          },
        } : { ...replyAuthor, nickname: getPublicUserDisplayName(replyAuthor), avatarUrl: publicImageUrl(replyAuthor.avatarUrl) },
      })),
    },
  }, { headers: viewer ? { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' } : { Vary: 'Cookie, Authorization' } })
}

export async function DELETE(request: Request, { params }: Params) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  const { postId } = await params
  try {
    const canManagePosts = await hasAdminPermission(guard.user, 'post_manage')
    return postDeleteResponse(postId, guard.user, canManagePosts)
  } catch (error) {
    return postDeleteErrorResponse(error, postId, guard.user.id)
  }
}

export async function PATCH(request: Request, { params }: Params) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response

  let postId = 'unknown'
  let phase = 'params'

  try {
    ({ postId } = await params)
    phase = 'parse-body'
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ message: '请求参数无效' }, { status: 400 })
    }

    const requestKind: 'feature' | 'pin' | 'manage' = typeof body.isFeatured === 'boolean'
      ? 'feature'
      : typeof body.isPinned === 'boolean'
        ? 'pin'
        : 'manage'
    phase = `${requestKind}-load-post`
    const existing = await prisma.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        boardId: true,
        isDeleted: true,
        status: true,
        visibility: true,
        isFeatured: true,
        title: true,
        content: true,
        richContent: true,
        stickerId: true,
        moderationStatus: true,
        publicationStatus: true,
        WebVideoSubmission: { select: { state: true } },
        User: { select: { role: true } },
      },
    })
    if (!existing) return NextResponse.json({ message: '帖子不存在' }, { status: 404 })
    if (existing.isDeleted) return NextResponse.json({ message: '帖子已删除，无法继续操作' }, { status: 404 })

    phase = `${requestKind}-load-permissions`
    const canManagePosts = await hasAdminPermission(guard.user, 'post_manage')
    const isOwner = existing.authorId === guard.user.id
    if((isOwner||canManagePosts)&&!validateScopedDynamicReferences(body,{kind:'post',ownerId:existing.authorId},canManagePosts?[guard.user.id]:[],[existing.richContent,existing.content]))return NextResponse.json({code:'DYNAMIC_MEDIA_SCOPE_INVALID',message:'动态图片用途或账号不匹配，请重新上传'},{status:400})
    const isHeldVideo = Boolean(existing.WebVideoSubmission && ['PROCESSING', 'FAILED'].includes(existing.WebVideoSubmission.state))
    if (body.videoHeldEdit === true && !isOwner) return NextResponse.json({message: '帖子不存在'}, {status: 404})
    if (body.videoHeldEdit === true && !isHeldVideo) {
      return NextResponse.json({code: 'VIDEO_EDIT_STALE', message: '帖子已变化，请先复制未保存的内容，再刷新重试。'}, {status: 409})
    }
    if (isHeldVideo) {
      if (!isOwner && !canManagePosts) return NextResponse.json({ message: '帖子不存在' }, { status: 404 })
      if (isOwner && body.videoHeldEdit === true) {
        return await handleEditPost(request, {postId, existing, user: guard.user, canManagePosts, isOwner, body,
          setPhase: (nextPhase) => { phase = nextPhase }})
      }
      if (body.isDeleted !== true || Object.keys(body).some(key => key !== 'isDeleted')) {
        return NextResponse.json({ code: 'VIDEO_SUBMISSION_HELD', message: '请在视频处理页面管理这篇帖子。' }, { status: 409 })
      }
    }

    // 编辑意图：请求体带有标题 / 正文 / 媒体（保留或新增）字段。
    const wantsEdit =
      typeof body.title === 'string' ||
      typeof body.content === 'string' ||
      Object.prototype.hasOwnProperty.call(body, 'richContent') ||
      typeof body.boardId === 'string' ||
      Array.isArray(body.keepMediaIds) ||
      Array.isArray(body.addImageUrls) ||
      Object.hasOwn(body, 'addVideoAssetIds') || Object.hasOwn(body, 'removeVideoMediaIds') || Object.hasOwn(body, 'attachmentOrder') ||
      Object.prototype.hasOwnProperty.call(body, 'topicNames') ||
      Object.prototype.hasOwnProperty.call(body, 'visibility')
    if (wantsEdit) {
      phase = 'edit'
      return await handleEditPost(request, {
        postId,
        existing,
        user: guard.user,
        canManagePosts,
        isOwner,
        body,
        setPhase: (nextPhase) => { phase = nextPhase },
      })
    }

    // 其余情况沿用原有管理/删除逻辑（置顶、精选、删除/恢复）。
    const data: { isPinned?: boolean; isFeatured?: boolean; isDeleted?: boolean; deletedAt?: Date | null } = {}
    if (typeof body?.isPinned === 'boolean') data.isPinned = body.isPinned
    if (typeof body?.isFeatured === 'boolean') data.isFeatured = body.isFeatured
    if (typeof body?.isDeleted === 'boolean') {
      data.isDeleted = body.isDeleted
      data.deletedAt = body.isDeleted ? new Date() : null
    }

    // #6 加精权限限制：管理员 / 版主（含超级管理员）发布的帖子，
    // 仅超级管理员可以加精；普通管理员 / 版主尝试加精时返回 403。
    // 取消精华不受影响。复用 isSuperAdmin / isPrivilegedPostAuthor，不写死 role === 'ADMIN'。
    if (data.isFeatured === true && existing.isFeatured === false && isPrivilegedPostAuthor(existing.User?.role) && !isSuperAdmin(guard.user)) {
      return NextResponse.json(
        { message: '仅超级管理员可以对管理员或版主发布的帖子加精', code: 'POST_FEATURE_PRIVILEGED_FORBIDDEN' },
        { status: 403 },
      )
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ message: '没有可更新的字段' }, { status: 400 })
    }

    // Keep the legacy PATCH contract for older clients, but route every delete
    // request through the explicit Post delete flow. Deletion is terminal and
    // must not share a transaction with pin/feature side effects.
    if (data.isDeleted === true) {
      phase = 'delete'
      return await postDeleteResponse(postId, guard.user, canManagePosts)
    }

    const changesModeration = data.isPinned !== undefined || data.isFeatured !== undefined
    if (changesModeration && !canManagePosts) {
      return NextResponse.json({ message: '只有管理员可以置顶或精选帖子' }, { status: 403 })
    }
    if (data.isDeleted !== undefined) {
      if (data.isDeleted && !isOwner && !canManagePosts) {
        return NextResponse.json({ message: '只能删除自己发布的帖子' }, { status: 403 })
      }
      if (!data.isDeleted && !canManagePosts) {
        return NextResponse.json({ message: '只有管理员可以恢复帖子' }, { status: 403 })
      }
    }

    const mutationKind: 'feature' | 'pin' | 'manage' = data.isFeatured !== undefined
      ? 'feature'
      : data.isPinned !== undefined
        ? 'pin'
        : 'manage'
    phase = `${mutationKind}-lock`
    const post = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT \`id\` FROM \`Post\` WHERE \`id\` = ${postId} FOR UPDATE`
      phase = `${mutationKind}-load`
    const lockedExisting = await tx.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        boardId: true,
        isDeleted: true,
        isPinned: true,
        isFeatured: true,
        title: true,
        User: { select: { uid: true, nickname: true, Profile: { select: { displayName: true } } } },
      },
    })
    if (!lockedExisting) throw new Error('POST_NOT_FOUND')

    const reviewBefore = data.isDeleted !== undefined ? await readPostReviewMembership(tx, postId) : false
    phase = `${mutationKind}-update`
    const updated = await tx.post.update({
      where: { id: postId },
      data,
      select: { id: true, isPinned: true, isFeatured: true, isDeleted: true },
    })

    if (data.isDeleted !== undefined) await recordPostReviewTransition(tx, postId, reviewBefore)
    if (data.isDeleted !== undefined && lockedExisting.isDeleted !== data.isDeleted) {
      const postCount = await tx.post.count({
        where: { boardId: lockedExisting.boardId, status: 'PUBLISHED', publicationStatus: 'PUBLISHED', publishedAt: { not: null }, isDeleted: false, moderationStatus: 'APPROVED' },
      })
      await tx.board.update({
        where: { id: lockedExisting.boardId },
        data: { postCount },
      })
    }

    if (data.isFeatured === true && !lockedExisting.isFeatured) {
      phase = 'feature-reward'
      await awardFeaturedPostRewards(tx, {
        postId,
        authorId: lockedExisting.authorId,
      })
    }

    const changedPinned = data.isPinned !== undefined && lockedExisting.isPinned !== data.isPinned
    const changedFeatured = data.isFeatured !== undefined && lockedExisting.isFeatured !== data.isFeatured
    const changedDeleted = data.isDeleted !== undefined && lockedExisting.isDeleted !== data.isDeleted
    const auditTarget = {
      operatorId: guard.user.id,
      targetType: 'POST' as const,
      targetId: postId,
      targetTitle: lockedExisting.title,
      targetUserId: lockedExisting.authorId,
      targetUserName: lockedExisting.User.nickname || 'E院用户',
      targetUserUid: lockedExisting.User.uid,
      metadata: {
        isPinned: data.isPinned ?? null,
        isFeatured: data.isFeatured ?? null,
        isDeleted: data.isDeleted ?? null,
      },
    }
    if (canManagePosts && changedDeleted) {
      phase = 'manage-audit'
      try {
        await createAdminActionAudit(tx, {
          ...auditTarget,
          action: data.isDeleted ? 'DELETE_POST' : 'RESTORE_POST',
          operationType: data.isDeleted ? adminAuditOperations.POST_DELETED : adminAuditOperations.POST_RESTORED,
        })
      } catch (error) {
        // Audit history is diagnostic/append-only data. It must not roll back
        // a successful post state change or its account-consistent reward.
        logPostEditError(error, postId, guard.user.id, 'manage-audit')
      }
    }
    if (canManagePosts && changedPinned) {
      phase = 'pin-audit'
      try {
        await createAdminActionAudit(tx, {
          ...auditTarget,
          action: data.isPinned ? 'PIN_POST' : 'UNPIN_POST',
          operationType: data.isPinned ? adminAuditOperations.POST_PINNED : adminAuditOperations.POST_UNPINNED,
        })
      } catch (error) {
        logPostEditError(error, postId, guard.user.id, 'pin-audit')
      }
    }
    if (canManagePosts && changedFeatured) {
      phase = 'feature-audit'
      try {
        await createAdminActionAudit(tx, {
          ...auditTarget,
          action: data.isFeatured ? 'FEATURE_POST' : 'UNFEATURE_POST',
          operationType: data.isFeatured ? adminAuditOperations.POST_FEATURED : adminAuditOperations.POST_UNFEATURED,
        })
      } catch (error) {
        logPostEditError(error, postId, guard.user.id, 'feature-audit')
      }
    }

    return updated
    })

    if (data.isFeatured === true && !existing.isFeatured) triggerBadgeEvaluation(existing.authorId, 'POST_FEATURED', postId)

    phase = `${mutationKind}-cache`
    revalidatePath('/forum')
    revalidatePath('/community')
    revalidatePath('/trending')
    revalidatePath('/rankings')
    revalidatePath('/search')
    revalidatePath(`/posts/${postId}`)
    revalidateTag('trending-posts')
    revalidateTag(HOME_FEATURED_POSTS_CACHE_TAG)

    return NextResponse.json({ post })
  } catch (error) {
    if (error instanceof Error && error.message === 'POST_ATTACHMENT_CONFLICT') {
      return NextResponse.json({code:'POST_ATTACHMENT_CONFLICT', message:'附件已在另一处更新，请重新打开编辑。'}, {status:409})
    }
    if (error instanceof Error && error.message === 'INVALID_POST_ATTACHMENT_ORDER') {
      return NextResponse.json({code:'INVALID_POST_ATTACHMENT_ORDER', message:'附件顺序无效。'}, {status:400})
    }
    if (error instanceof VideoPolicyError || ['unavailable_web_post_video', 'video_edit_unavailable'].includes(error instanceof Error ? error.message : '')) {
      return NextResponse.json({ message: '视频附件已过期、不可用或超过当前发帖限制，请检查后再保存' }, { status: 409 })
    }
    return postEditErrorResponse(error, postId, guard.user.id, phase)
  }
}

type EditContext = {
  postId: string
  existing: {
    id: string
    authorId: string
    boardId: string
    status: string
    visibility: 'PUBLIC' | 'PRIVATE'
    title: string
    content: string
    richContent: unknown | null
    stickerId: string | null
    moderationStatus: string
    publicationStatus: string
  }
  user: Pick<SessionUser, 'id' | 'role'>
  canManagePosts: boolean
  isOwner: boolean
  body: Record<string, unknown>
  setPhase: (phase: string) => void
}

async function handleEditPost(
  request: Request,
  ctx: EditContext,
) {
  const { postId, existing, user, isOwner, body, setPhase } = ctx
  const retentionEnabled = process.env.POST_REJECTION_RETENTION_ENABLED === 'true'
  const recovery = body.rejectionRecovery === undefined ? null : parseRejectedPostRecoveryScope(body.rejectionRecovery)
  if (body.rejectionRecovery !== undefined && (!retentionEnabled || !recovery || !isOwner)) {
    return NextResponse.json({ message: '本轮审核编辑已不可用。' }, { status: 409 })
  }
  const canManagePosts = ctx.canManagePosts && !recovery

  setPhase('edit-authorize')
  if (!isOwner && !canManagePosts) {
    return NextResponse.json({ message: '只能编辑自己发布的帖子' }, { status: 403 })
  }
  if (!canManagePosts && existing.publicationStatus === 'CANCELLED') {
    return NextResponse.json({ ok: false, code: 'POST_SCHEDULE_CANCELLED', message: '该定时发布已取消，不能继续编辑并重新提交；如需发布请新建帖子' }, { status: 409 })
  }

  const rawTitle = sanitizeText(typeof body.title === 'string' ? body.title : existing.title, 120)
  const hasVisibilityField = Object.prototype.hasOwnProperty.call(body, 'visibility')
  const nextVisibility = hasVisibilityField
    ? parsePostVisibility(body.visibility, existing.visibility)
    : existing.visibility
  if (nextVisibility === null) {
    return NextResponse.json({ message: '帖子可见范围无效', errors: { visibility: '请选择公开可见或仅自己可见' } }, { status: 400 })
  }
  const hasRichContentField = Object.prototype.hasOwnProperty.call(body, 'richContent')
  const hasContentField = typeof body.content === 'string'
  const contentInput = resolvePostContentInput({
    content: typeof body.content === 'string' ? body.content : existing.content,
    richContent: body.richContent,
    hasRichContent: hasRichContentField,
  })
  if (contentInput.validation && !contentInput.validation.valid) {
      return NextResponse.json({
        message: '正文格式无效，请刷新后重试',
        errors: { content: '正文格式无效' },
        details: contentInput.validation.errors,
      }, { status: 400 })
  }
  if (contentInput.usedCompatibilityMode && contentInput.validation?.valid) {
    logPostRichContentCompatibilityMode('edit', postId)
  }
  const shouldUpdateContent = hasRichContentField || hasContentField
  let rawContent = shouldUpdateContent
    ? contentInput.validation?.valid
      ? contentInput.content
      : stripUnsafeHtml(sanitizeText(contentInput.content, 20000))
    : existing.content
  let nextRichContent: import('@/lib/rich-text').RichTextContent | null
  if (hasRichContentField) {
    nextRichContent = contentInput.richContent
  } else if (hasContentField) {
    nextRichContent = null
  } else {
    const existingRichContentValidation = validateRichPostContent(existing.richContent)
    nextRichContent = existingRichContentValidation.valid ? existingRichContentValidation.value : null
  }
  if (nextRichContent && countMusicReferenceNodes(nextRichContent) > MAX_RICH_TEXT_MUSIC_REFERENCES) {
    return NextResponse.json({
      message: `每篇帖子最多引用 ${MAX_RICH_TEXT_MUSIC_REFERENCES} 首歌曲`,
      errors: { content: `每篇帖子最多引用 ${MAX_RICH_TEXT_MUSIC_REFERENCES} 首歌曲` },
    }, { status: 400 })
  }
  if (shouldUpdateContent && contentInput.validation?.valid && nextRichContent) {
    try {
      const normalized = await validateAndNormalizePostMusicReferences(
        nextRichContent,
        (songIds) => prisma.musicSong.findMany({
          where: { id: { in: songIds }, MusicAlbum: { status: 'PUBLISHED' } },
          select: { id: true, title: true, artist: true, MusicAlbum: { select: { name: true } } },
        }),
      )
      rawContent = normalized.plainText
      nextRichContent = normalized.richContent

      const normalizedReferences = await validateAndNormalizeRichTextReferences(
        nextRichContent,
        findPublicPostReferences,
        findPublicUserMentions,
      )
      rawContent = normalizedReferences.plainText
      nextRichContent = normalizedReferences.richContent
    } catch (error) {
      if (error instanceof InvalidPostMusicReferenceError) {
        return NextResponse.json({
          message: error.message,
          errors: { content: error.reason === 'TOO_MANY' ? error.message : '存在无效或未公开的 EasMusic 歌曲引用' },
        }, { status: 400 })
      }
      if (error instanceof InvalidPostReferenceError || error instanceof InvalidUserMentionError || error instanceof InvalidActivityReferenceError || error instanceof InvalidMaterialReferenceError) {
        return NextResponse.json({ message: error.message, errors: { content: '存在无效或不可用的帖子/用户/活动/物料引用' } }, { status: 400 })
      }
      logPostEditError(error, postId, user.id, 'edit-music-reference-validation')
      return NextResponse.json({ message: '富文本引用暂时无法验证，请稍后重试' }, { status: 503 })
    }
  }
  if (body.videoHeldEdit === true) {
    const revision = typeof body.revision === 'string' ? new Date(body.revision) : null
    if (!isOwner || !revision || !Number.isFinite(revision.getTime())
      || typeof body.title !== 'string' || typeof body.content !== 'string' || !hasRichContentField
      || Object.keys(body).some(key => !['videoHeldEdit', 'revision', 'title', 'content', 'richContent'].includes(key))) {
      return NextResponse.json({message: '编辑参数无效'}, {status: 400})
    }
    if (rawTitle.length < 3 || (!existing.stickerId && rawContent.trim().length < 5)) {
      return NextResponse.json({message: '标题至少 3 个字符，正文至少 5 个字符。'}, {status: 400})
    }
    const forbidden = await checkPostForbiddenWords({title: rawTitle, content: rawContent}, user)
    if (forbidden.blocked) return NextResponse.json({
      message: formatPostForbiddenWordMessage(forbidden.matches, forbidden.hasMore),
    }, {status: 400})
    const saved = await saveHeldVideoPostText({postId, ownerId: user.id, revision, title: rawTitle,
      content: rawContent, summary: createSummary(rawContent), richContent: nextRichContent})
    if (saved === 'topics') return NextResponse.json({message: '请检查正文话题，每篇帖子最多添加 5 个。'}, {status: 400})
    if (saved !== 'saved') return NextResponse.json({code: 'VIDEO_EDIT_STALE', message: '帖子已变化，请先复制未保存的内容，再刷新重试。'}, {status: 409})
    return NextResponse.json({message: '已保存帖子内容。'}, {headers: {'Cache-Control': 'private, no-store'}})
  }

  const hasSticker = Boolean(existing.stickerId)
  const boardSelectionId = typeof body.boardId === 'string' ? sanitizeText(body.boardId, 80) : existing.boardId

  setPhase('edit-board')
  const configuredBoard = getConfiguredForumBoardBySelectionId(boardSelectionId)
  if (configuredBoard?.slug === 'announcements' && !canManagePosts) {
    return NextResponse.json({ message: '只有内容管理员可以编辑公告区帖子', errors: { boardId: '无权编辑公告区' } }, { status: 403 })
  }
  const board = configuredBoard
    ? await prisma.board.upsert({
        where: { slug: configuredBoard.slug },
        update: {},
        create: {
          name: configuredBoard.name,
          slug: configuredBoard.slug,
          description: configuredBoard.description,
          sortOrder: configuredBoard.sortOrder,
        },
        select: { id: true, slug: true, isActive: true },
      })
    : await prisma.board.findFirst({
        where: { id: boardSelectionId, isActive: true },
        select: { id: true, slug: true, isActive: true },
      })
  if (!board || !board.isActive) return NextResponse.json({ message: '板块不存在或已停用', errors: { boardId: '板块无效' } }, { status: 404 })
  if (board.slug === 'announcements' && !canManagePosts) {
    return NextResponse.json({ message: '只有内容管理员可以编辑公告区帖子', errors: { boardId: '无权编辑公告区' } }, { status: 403 })
  }
  const nextBoardId = board.id

  setPhase('edit-moderation')
  const forbiddenWords = await checkPostForbiddenWords({ title: rawTitle, content: rawContent }, user)
  if (forbiddenWords.blocked) {
    return NextResponse.json({
      error: CONTENT_CONTAINS_BANNED_WORD,
      message: formatPostForbiddenWordMessage(forbiddenWords.matches, forbiddenWords.hasMore),
      matches: forbiddenWords.matches,
      hasMore: forbiddenWords.hasMore,
      errors: formatPostForbiddenWordFieldErrors(forbiddenWords.matches),
    }, { status: 400 })
  }

  const errors: Record<string, string> = {}
  if (rawTitle.length < 3) errors.title = '标题至少需要 3 个字符'
  if (!hasSticker && rawContent.trim().length < 5) errors.content = '正文至少需要 5 个字符'

  // 解析并校验媒体变更。
  let addVideoAssetIds: string[]
  let removeVideoMediaIds: string[]
  try {
    addVideoAssetIds = parseRequestedWebPostVideoIds(body.addVideoAssetIds)
    removeVideoMediaIds = parseRemovedVideoMediaIds(body.removeVideoMediaIds)
  } catch {
    return NextResponse.json({ message: '视频附件格式无效' }, { status: 400 })
  }
  if ((addVideoAssetIds.length || removeVideoMediaIds.length) && !isOwner) {
    return NextResponse.json({ message: '只有帖子作者可以修改视频附件' }, { status: 403 })
  }
  let attachmentOrder: ReturnType<typeof parsePostAttachmentEdit>
  if (Object.hasOwn(body, 'attachmentOrder')) {
    if (!isOwner) return NextResponse.json({message:'只有帖子作者可以调整混排附件。'}, {status:403})
    if (process.env.POST_COMPOSER_MEDIA_ORDER !== '1') return NextResponse.json({message:'MEDIA_ORDER_NOT_ENABLED'}, {status:409})
    attachmentOrder = parsePostAttachmentEdit(body.attachmentOrder)
  }
  const keepMediaIds = Array.isArray(body.keepMediaIds)
    ? body.keepMediaIds.filter((id): id is string => typeof id === 'string' && id.length > 0)
    : null
  const addImageUrls = Array.isArray(body.addImageUrls)
    ? body.addImageUrls.filter((entry) => isLivePhotoMarker(entry) || isAcceptableImageUrl(entry))
    : []

  // 统计当前帖子已保留的媒体数量，实况照片与普通图片共用 9 个位置。
  setPhase('edit-media-read')
  const currentMedia = await prisma.postMedia.findMany({
    where: { postId, type: { in: ['IMAGE', 'LIVE_PHOTO'] } },
    orderBy: [{sortOrder:'asc'},{id:'asc'}],
    select: { id: true, sortOrder: true, url: true },
  })

  let videoEdit
  try { videoEdit = planWebPostVideoEdit(currentMedia, removeVideoMediaIds, addVideoAssetIds) } catch {
    return NextResponse.json({ message: '视频附件不能同时保留和移除' }, { status: 400 })
  }
  const imageRows = currentMedia.filter(media => !videoEdit.videoRows.includes(media.id))
  const keptIds = keepMediaIds
    ? [...new Set(keepMediaIds.filter(id => imageRows.some(media => media.id === id)))]
    : imageRows.map(media => media.id)
  const currentMediaIds = imageRows.map(media => media.id)
  if (attachmentOrder && (
    (Array.isArray(body.keepMediaIds) && (!keepMediaIds || keepMediaIds.length !== body.keepMediaIds.length ||
      new Set(keepMediaIds).size !== keepMediaIds.length || keepMediaIds.some(id=>!currentMediaIds.includes(id)))) ||
    (Array.isArray(body.addImageUrls) && body.addImageUrls.length !== addImageUrls.length) ||
    removeVideoMediaIds.some(id=>!videoEdit.videoRows.includes(id)) || addVideoAssetIds.length !== videoEdit.additions.length
  )) throw new Error('INVALID_POST_ATTACHMENT_ORDER')
  const videoPolicy = videoEdit.additions.length ? await getActiveWebPostVideoPolicy({userId: user.id, privatePost: nextVisibility === 'PRIVATE'}) : null
  if (videoEdit.additions.length && (!videoPolicy?.enabled || videoEdit.retained + videoEdit.additions.length > videoPolicy.maxCount)) {
    return NextResponse.json({ message: '暂不能添加这些视频，请检查视频数量或稍后再试' }, { status: 409 })
  }
  if (attachmentOrder && attachmentOrder.revision !== postAttachmentRevision(postId, currentMedia, existing)) throw new Error('POST_ATTACHMENT_CONFLICT')
  const candidateOrder = attachmentOrder && planPostAttachmentEdit(attachmentOrder, [...keptIds, ...videoEdit.retainedRows], addImageUrls.length, videoEdit.additions.length)
  const mixedOrderChanged = Boolean(candidateOrder && (candidateOrder.length !== currentMedia.length || candidateOrder.some((slot, index) =>
    slot.kind !== 'E' || slot.id !== currentMedia[index]?.id)))
  const mediaChanged = mixedOrderChanged || addImageUrls.length > 0 || videoEdit.removedRows.length > 0 || videoEdit.additions.length > 0
    || keptIds.length !== currentMediaIds.length
    || keptIds.some((id, index) => id !== currentMediaIds[index])
  const richContentChanged = JSON.stringify(nextRichContent) !== JSON.stringify(existing.richContent)
  const hasTopicNamesField = Object.prototype.hasOwnProperty.call(body, 'topicNames')
  let nextTopicNames: string[] | null = null
  if (hasTopicNamesField || shouldUpdateContent) {
    try {
      nextTopicNames = collectPostTopicNames({
        content: rawContent,
        richContent: nextRichContent,
        topicNames: hasTopicNamesField ? body.topicNames : undefined,
      })
    } catch (error) {
      const message = error instanceof PostTopicInputError && error.reason === 'TOO_MANY'
        ? `每篇帖子最多添加 ${5} 个话题`
        : '话题名称格式无效'
      return NextResponse.json({ message, errors: { topicNames: message } }, { status: 400 })
    }
  }
  const currentTopicNames = nextTopicNames === null
    ? null
    : (await prisma.postTopic.findMany({ where: { postId }, orderBy: { topicId: 'asc' }, select: { Topic: { select: { normalizedName: true } } } })).map((row) => row.Topic.normalizedName)
  const nextTopicKeys = nextTopicNames === null ? null : nextTopicNames.map((name) => name.toLocaleLowerCase('en-US')).sort()
  const topicNamesChanged = currentTopicNames !== null && JSON.stringify([...currentTopicNames].sort()) !== JSON.stringify(nextTopicKeys)
  const visibilityChanged = nextVisibility !== existing.visibility
  const contentChanged = rawTitle !== existing.title || rawContent !== existing.content || richContentChanged || nextBoardId !== existing.boardId || mediaChanged || topicNamesChanged || visibilityChanged
  const removedIds = imageRows.map(row => row.id).filter(id => !keptIds.includes(id))
  const keptCount = keptIds.length
  if (hasTooManyContentImages(body.addImageUrls) || keptCount + addImageUrls.length > MAX_CONTENT_IMAGES) {
    errors.media = `图片数量不能超过 ${MAX_CONTENT_IMAGES} 张`
  }
  if (Object.keys(errors).length > 0) {
    return NextResponse.json({ message: '请检查帖子内容', errors }, { status: 400 })
  }
  if (!contentChanged) {
    if (recovery) return NextResponse.json({ message: '没有检测到内容变化，未提交复审。' }, { status: 422 })
    return NextResponse.json({
      post: {
        id: existing.id,
        title: existing.title,
        visibility: existing.visibility,
        content: publicContentImageMarkers(existing.content),
        richContent: existing.moderationStatus === 'VIOLATION'
          ? null
          : (() => {
              const result = validateRichPostContent(existing.richContent)
              return result.valid ? result.value : null
            })(),
        moderationStatus: existing.moderationStatus,
      },
      moderationStatus: existing.moderationStatus,
      message: '没有检测到内容变化',
    })
  }

  setPhase('edit-transaction')
  const transactionResult = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT \`id\` FROM \`Post\` WHERE \`id\` = ${postId} FOR UPDATE`
    const lockedExisting = await tx.post.findUnique({
      where: { id: postId },
      select: {
        id: true,
        authorId: true,
        isDeleted: true,
        boardId: true,
        visibility: true,
        title: true,
        content: true,
        richContent: true,
        moderationStatus: true,
        publicationStatus: true,
        rejectionReason: true,
        ...(retentionEnabled ? { reviewedAt: true as const, updatedAt: true as const } : {}),
        User: { select: { uid: true, nickname: true, Profile: { select: { displayName: true } } } },
      },
    })
    if (!lockedExisting || lockedExisting.isDeleted) throw new Error('POST_NOT_FOUND')
    // Recheck under the Post lock because a schedule cancellation may have
    // won after the initial read/permission phase.
    if (!canManagePosts && lockedExisting.publicationStatus === 'CANCELLED') {
      throw new Error('POST_SCHEDULE_CANCELLED')
    }

    if (recovery) {
      if (lockedExisting.authorId !== user.id || lockedExisting.moderationStatus !== 'REJECTED' ||
          lockedExisting.reviewedAt?.toISOString() !== recovery.rejectedAt ||
          lockedExisting.updatedAt?.toISOString() !== recovery.postUpdatedAt) throw new Error('POST_RECOVERY_CONFLICT')
      const cycle = await tx.postRejectionRetention.findUnique({
        where: { postId },
        select: { rejectedAt: true, noticeCommittedAt: true, recoverableUntil: true, editLeaseUntil: true, nextEligibleAt: true,
          RecoveryDraft: { select: { version: true, rejectedAt: true, noticeCommittedAt: true, postUpdatedAt: true } } },
      })
      const draft = cycle?.RecoveryDraft
      const draftVersion = draft?.rejectedAt.toISOString() === recovery.rejectedAt &&
        draft?.noticeCommittedAt.toISOString() === recovery.noticeCommittedAt &&
        draft?.postUpdatedAt.toISOString() === recovery.postUpdatedAt ? draft.version : null
      if (!cycle || cycle.rejectedAt.toISOString() !== recovery.rejectedAt ||
          cycle.noticeCommittedAt?.toISOString() !== recovery.noticeCommittedAt ||
          draftVersion !== recovery.version || (cycle.nextEligibleAt === null) !== (draftVersion !== null) ||
          (draftVersion === null && Date.now() >= Math.max(cycle.recoverableUntil.getTime(), cycle.editLeaseUntil?.getTime() ?? 0))) {
        throw new Error('POST_RECOVERY_CONFLICT')
      }
    }
    const changingVideos = addVideoAssetIds.length > 0 || removeVideoMediaIds.length > 0
    if ((changingVideos || attachmentOrder) && lockedExisting.authorId !== user.id) throw new Error('video_edit_unavailable')
    const lockedMedia = mediaChanged || attachmentOrder ? await tx.postMedia.findMany({
      where: { postId, type: { in: ['IMAGE', 'LIVE_PHOTO'] } },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }], select: { id: true, url: true, sortOrder: true },
    }) : currentMedia
    if (attachmentOrder && attachmentOrder.revision !== postAttachmentRevision(postId, lockedMedia, lockedExisting)) throw new Error('POST_ATTACHMENT_CONFLICT')
    const lockedVideoEdit = planWebPostVideoEdit(lockedMedia, removeVideoMediaIds, addVideoAssetIds)
    const committedOrder = attachmentOrder && planPostAttachmentEdit(attachmentOrder,
      [...keptIds, ...lockedVideoEdit.retainedRows], addImageUrls.length, lockedVideoEdit.additions.length)
    const retainedPositions = new Map<string, number>()
    const imagePositions: number[] = [], videoPositions: number[] = []
    committedOrder?.forEach((slot, index) => {
      if (slot.kind === 'E') retainedPositions.set(slot.id,index)
      else if (slot.kind === 'I') imagePositions[slot.index]=index
      else videoPositions[slot.index]=index
    })
    if (lockedVideoEdit.additions.length && (!videoPolicy || lockedVideoEdit.retained + lockedVideoEdit.additions.length > videoPolicy.maxCount)) {
      throw new Error('video_edit_unavailable')
    }
    const reviewBefore = await readPostReviewMembership(tx, postId)
    const updatedPost = await tx.post.update({
      where: { id: postId },
      data: {
        title: rawTitle,
        content: rawContent,
        richContent: nextRichContent ? nextRichContent as Prisma.InputJsonValue : Prisma.DbNull,
        summary: createSummary(rawContent),
        boardId: nextBoardId,
        visibility: nextVisibility,
        // 管理员编辑沿用现有直接发布豁免；普通用户编辑始终开启新的审核周期。
        ...(!canManagePosts ? {
          moderationStatus: 'PENDING' as const,
          moderationReason: null,
          matchedBannedWords: null,
          reviewedAt: null,
          reviewedById: null,
          rejectionReason: null,
        } : {}),
      },
      select: { id: true, title: true, visibility: true, content: true, richContent: true, moderationStatus: true, updatedAt: true },
    })

    if (!canManagePosts) {
      if (retentionEnabled && lockedExisting.authorId === user.id && lockedExisting.moderationStatus === 'REJECTED' && lockedExisting.reviewedAt) {
        await tx.postRejectionRetention.deleteMany({ where: { postId, rejectedAt: lockedExisting.reviewedAt } })
      }
      // Editing opens a new moderation cycle. Park any prior publication
      // event, including an in-flight worker, until approval of the new copy.
      // Stable reward and notification keys make publication replay idempotent.
      await tx.postPublicationEvent.updateMany({
        where: { postId, status: { not: 'WAITING' } },
        data: {
          status: 'WAITING',
          attempts: 0,
          availableAt: new Date(),
          lockedAt: null,
          lockToken: null,
          lastError: null,
          completedAt: null,
        },
      })
    }

    // 删除被移除的图片（keepMediaIds 显式排除的）。
    const deleteIds = [...removedIds, ...lockedVideoEdit.removedRows]
    if (deleteIds.length) {
      await tx.postMedia.deleteMany({ where: { postId, id: { in: deleteIds } } })
    }

    // 重新规整保留图片的排序，再追加新图片。
    const lockedMediaById = new Map(lockedMedia.map(media => [media.id, media]))
    const concurrentlyAddedImageIds = lockedMedia.filter(row => !currentMediaIds.includes(row.id)
      && !lockedVideoEdit.videoRows.includes(row.id)).map(row => row.id)
    const keptMedia = legacyRetainedAttachmentOrder(lockedMedia,
      [...keptIds.filter(id => lockedMediaById.has(id)), ...concurrentlyAddedImageIds], lockedVideoEdit.retainedRows).flatMap(id => {
      const row = lockedMediaById.get(id)
      return row ? [row] : []
    })
    for (let index = 0; mediaChanged && index < keptMedia.length; index += 1) {
      await tx.postMedia.update({
        where: { id: keptMedia[index].id },
        data: { sortOrder: retainedPositions.get(keptMedia[index].id) ?? index },
      })
    }
    if (addImageUrls.length) {
      const liveAssets = await resolveLivePhotoMedia(addImageUrls, user.id, tx)
      await tx.postMedia.createMany({
        data: addImageUrls.map((url, offset) => {
          const liveId = livePhotoIdFromMarker(url)
          const asset = liveId ? liveAssets.get(liveId) : null
          if (!liveId || !asset) {
            return { postId, type: 'IMAGE' as const, url, sortOrder: imagePositions[offset] ?? keptMedia.length + offset }
          }
          const coverUrl = `/api/media/live-photo/${liveId}/cover`
          return {
            postId,
            type: 'LIVE_PHOTO' as const,
            url: coverUrl,
            thumbnail: coverUrl,
            width: asset.width,
            height: asset.height,
            size: asset.size,
            sortOrder: imagePositions[offset] ?? keptMedia.length + offset,
            livePhotoId: liveId,
          }
        }),
      })
    }

    if (videoPolicy && lockedVideoEdit.additions.length) {
      await claimPostVideosForNewPost(tx, user.id, postId, lockedVideoEdit.additions, videoPolicy,
        keptMedia.length + addImageUrls.length, undefined, committedOrder ? videoPositions : undefined)
    }

    if (nextTopicNames !== null) {
      await syncPostTopics(tx, postId, nextTopicNames, user.id)
    }

    if (!canManagePosts && lockedExisting.moderationStatus === 'APPROVED') {
      const affectedBoardIds = [...new Set([lockedExisting.boardId, nextBoardId])]
      for (const affectedBoardId of affectedBoardIds) {
        const postCount = await tx.post.count({
          where: { boardId: affectedBoardId, status: 'PUBLISHED', publicationStatus: 'PUBLISHED', publishedAt: { not: null }, isDeleted: false, moderationStatus: 'APPROVED' },
        })
        await tx.board.update({ where: { id: affectedBoardId }, data: { postCount } })
      }
    }
    if (canManagePosts && lockedExisting.boardId !== nextBoardId && lockedExisting.moderationStatus === 'APPROVED') {
      for (const affectedBoardId of [lockedExisting.boardId, nextBoardId]) {
        const postCount = await tx.post.count({
          where: { boardId: affectedBoardId, status: 'PUBLISHED', publicationStatus: 'PUBLISHED', publishedAt: { not: null }, isDeleted: false, moderationStatus: 'APPROVED' },
        })
        await tx.board.update({ where: { id: affectedBoardId }, data: { postCount } })
      }
    }

    await recordPostReviewTransition(tx, postId, reviewBefore)
    return {
      post: updatedPost,
      previousModerationStatus: lockedExisting.moderationStatus,
      previousRejectionReason: lockedExisting.rejectionReason,
      audit: {
        operatorId: user.id,
        action: 'EDIT_POST' as const,
        operationType: adminAuditOperations.POST_EDITED,
        targetType: 'POST',
        targetId: postId,
        targetTitle: rawTitle,
        targetUserId: lockedExisting.authorId,
      targetUserName: lockedExisting.User.nickname || 'E院用户',
        targetUserUid: lockedExisting.User.uid,
        metadata: { changedFields: ['title', 'content', 'boardId', ...(mediaChanged ? ['media'] : []), ...(topicNamesChanged ? ['topics'] : [])] },
      },
    }
  })

  requestPostReviewAggregateWake()
  const reviewNotificationKey = canManagePosts ? null : `post-review:${postId}:${randomUUID()}`
  if (!canManagePosts) {
    setPhase('edit-moderation-history')
    try {
      await createPostModerationHistory(prisma, {
        postId,
        actorId: user.id,
        action: 'EDITED',
        status: 'PENDING',
        titleSnapshot: rawTitle,
        rejectionReason: transactionResult.previousModerationStatus === 'REJECTED' ? transactionResult.previousRejectionReason : null,
      })
    } catch (error) {
      logPostEditError(error, postId, user.id, 'edit-moderation-history')
    }

    setPhase('edit-activity-cleanup')
    try {
      // The old approval activity must not keep linking ordinary users to a
      // post that is now waiting for its edited content to be reviewed.
      await prisma.friendActivity.deleteMany({
        where: { type: 'POST', targetUrl: `/posts/${postId}` },
      })
    } catch (error) {
      logPostEditError(error, postId, user.id, 'edit-activity-cleanup')
    }

    setPhase('edit-review-notification')
    try {
      const admins = await isPostReviewAggregationActive() ? [] : await prisma.user.findMany({
        where: {
          role: { in: ['ADMIN', 'SUPER_ADMIN'] },
          status: 'ACTIVE',
          isDeleted: false,
          OR: [
            { role: 'SUPER_ADMIN' },
            { AdminPermission: { some: { permissionKey: 'post_manage', enabled: true } } },
          ],
        },
        select: { id: true },
      })
      if (admins.length && reviewNotificationKey) {
        await createManyNotifications({
          data: admins.map((admin) => ({
            recipientId: admin.id,
            type: 'REVIEW' as const,
            title: '帖子编辑后待审核',
            content: rawTitle,
            link: buildReviewCenterUrl('POST', postId),
            key: reviewNotificationKey,
          })),
          skipDuplicates: true,
        })
      }
    } catch (error) {
      logPostEditError(error, postId, user.id, 'edit-review-notification')
    }
  } else {
    setPhase('edit-admin-audit')
    try {
      await createAdminActionAudit(prisma, transactionResult.audit)
    } catch (error) {
      // Audit history is useful but must not roll back a successful content
      // update when production is still on the older AdminAction schema.
      logPostEditError(error, postId, user.id, 'edit-admin-audit')
    }
  }

  setPhase('edit-cache')
  try {
    revalidatePath('/community')
    revalidatePath('/forum')
    revalidatePath('/trending')
    revalidatePath('/rankings')
    revalidatePath('/search')
    revalidatePath('/admin/posts/review')
    revalidatePath('/user/[uid]', 'page')
    revalidatePath(`/posts/${postId}`)
    revalidateTag('trending-posts')
    revalidateTag(HOME_FEATURED_POSTS_CACHE_TAG)
  } catch (error) {
    logPostEditError(error, postId, user.id, 'edit-cache')
  }
  if (!canManagePosts) {
    void emitRealtimeToAdmins('notification').catch((error) => {
      logPostEditError(error, postId, user.id, 'edit-realtime')
    })
  }

  return NextResponse.json({
    post: {
      id: transactionResult.post.id,
      title: transactionResult.post.title,
      content: publicContentImageMarkers(transactionResult.post.content),
      richContent: transactionResult.post.moderationStatus === 'VIOLATION'
        ? null
        : (() => {
            const result = validateRichPostContent(transactionResult.post.richContent)
            return result.valid ? result.value : null
          })(),
      moderationStatus: transactionResult.post.moderationStatus,
      updatedAt: transactionResult.post.updatedAt,
    },
    moderationStatus: transactionResult.post.moderationStatus,
    message: canManagePosts ? '帖子已保存' : '修改已保存，正在等待审核，审核通过后会重新展示。',
  })
}
