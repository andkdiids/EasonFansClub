import { recordPostReviewTransition, isPostReviewAggregationActive, requestPostReviewAggregateWake } from '@/lib/post-review-aggregate'
import { validateScopedDynamicReferences } from '@/lib/scoped-dynamic-content'
import { checkPublishDraft, commitDraftPublication, DraftLifecycleConflict, draftLifecycleEnabled, draftLifecycleOwnerEnrolled, draftLifecycleId } from '@/lib/post-draft-lifecycle-v2'
import { historicalStickerSelect, historicalStickerUrl } from '@/lib/sticker-pack-history'
import { composerDraftIdForPost, finalizeComposerDraft, lockComposerOwner } from '@/lib/post-composer-lifecycle'
import { postIdForCreateRequest } from '@/lib/post-create-request'
import { getActiveWebPostVideoPolicy } from '@/lib/web-post-video-runtime'
import { parseRequestedWebPostVideoIds } from '@/lib/web-post-video-publish'
import { reserveSubmittedPostVideos } from '@/lib/web-post-video-submission'
import { describeVideoSubmissionReceipt } from '@/lib/web-post-video-submission-state'
import { VideoPolicyError } from '@/lib/web-post-video-policy'
import { NextResponse } from 'next/server'
import { Prisma } from '@prisma/client'
import { getConfiguredForumBoardBySelectionId, withForumBoardDisplayName } from '@/lib/boards'
import { createPostModerationHistory } from '@/lib/admin-audit'
import { isAuthServiceUnavailableError, type SessionUser } from '@/lib/auth'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { getEquippedBadgesForUsers } from '@/lib/badge-service'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { prisma } from '@/lib/prisma'
import { emitRealtimeToAdmins } from '@/lib/realtime'
import { enforceApiRateLimit, resolveRequestAuth, sanitizeText, unauthenticatedResponse } from '@/lib/security'
import { composerMediaPositions, parseComposerMediaOrder } from '@/lib/composer-media-order'
import { hasTooManyContentImages, MAX_CONTENT_IMAGES, parseContentImageUrls } from '@/lib/content-images'
import { publicImageUrl } from '@/lib/images'
import { livePhotoIdFromMarker } from '@/lib/live-photo-markers'
import { resolveLivePhotoMedia } from '@/lib/live-photo-service'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { contentImageSrc, splitContentImages } from '@/lib/content-images'
import { isStickerVisible, recordStickerUsage } from '@/lib/sticker-center'
import { assertStickerUsableInWrite, isStickerSendUnavailable } from '@/lib/sticker-pack-access'
import { resolveIpLocation } from '@/lib/ip-region'
import { CONTENT_CONTAINS_BANNED_WORD, checkPostForbiddenWords, formatPostForbiddenWordFieldErrors, formatPostForbiddenWordMessage, publicModerationText, shouldBypassForbiddenWords } from '@/lib/content-moderation'
import { createManyNotifications } from '@/lib/notification-write'
import { buildReviewCenterUrl } from '@/lib/review-center'
import {
  logPostRichContentCompatibilityMode,
  resolvePostContentInput,
} from '@/lib/post-rich-content-compat'
import { InvalidPostMusicReferenceError, validateAndNormalizePostMusicReferences } from '@/lib/post-music-references'
import {
  findPublicPostReferences,
  findPublicUserMentions,
  InvalidActivityReferenceError,
  InvalidMaterialReferenceError,
  InvalidPostReferenceError,
  InvalidUserMentionError,
  validateAndNormalizeRichTextReferences,
} from '@/lib/rich-text-references'
import { summarizePlainText } from '@/lib/share-metadata'
import { parsePostExpiryType, resolvePostExpiry } from '@/lib/post-lifecycle'
import { collectPostTopicNames, PostTopicInputError, syncPostTopics } from '@/lib/post-topics'
import { buildPublicPostWhere as publicPostWhere, parsePostVisibility } from '@/lib/post-moderation'
import { expireTopicActivityPins } from '@/lib/topic-activity'
import { getScheduledPostValidationError, getScheduledPostValidationMessage, parseScheduledPublishAt, type PostPublishMode, type ScheduledPostValidationError } from '@/lib/post-scheduling'
import { processPostPublicationEventForPost } from '@/lib/post-publication'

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

class PostCreateBusinessError extends Error {
  constructor(readonly reason: 'AUTH_SESSION_EXPIRED' | ScheduledPostValidationError) {
    super(reason)
    this.name = 'PostCreateBusinessError'
  }
}

type ErrorLike = {
  name?: unknown
  code?: unknown
  message?: unknown
  stack?: unknown
  meta?: unknown
}

function redactPostCreateLogText(value: string) {
  return value
    .replace(/\b(?:mysql|mariadb|postgres(?:ql)?|prisma(?:\+postgres)?):\/\/[^\s'\"]+/gi, (match) => `${match.slice(0, match.indexOf('://') + 3)}[redacted]`)
    .replace(/\b(password|passwd|secret|token|cookie|authorization|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, '$1=[redacted]')
    .slice(0, 4000)
}

function describePostCreateError(error: unknown) {
  const value = error as ErrorLike
  const meta = value?.meta && typeof value.meta === 'object' ? value.meta as Record<string, unknown> : null
  const message = typeof value?.message === 'string' ? value.message : String(error)
  const stack = typeof value?.stack === 'string' ? value.stack : undefined
  return {
    name: typeof value?.name === 'string' ? value.name : undefined,
    code: typeof value?.code === 'string' || typeof value?.code === 'number' ? value.code : undefined,
    message: redactPostCreateLogText(message),
    stack: stack ? redactPostCreateLogText(stack) : undefined,
    meta: meta ? {
      code: typeof meta.code === 'string' || typeof meta.code === 'number' ? meta.code : undefined,
      modelName: typeof meta.modelName === 'string' ? meta.modelName : undefined,
      table: typeof meta.table === 'string' ? meta.table : undefined,
      field_name: typeof meta.field_name === 'string' ? meta.field_name : undefined,
    } : undefined,
  }
}

function prismaErrorCode(error: unknown) {
  const code = (error as ErrorLike)?.code
  return typeof code === 'string' ? code : null
}

function logPostCreateError(phase: string, error: unknown, userId?: string, boardId?: string) {
  console.error('[posts.create]', {
    phase,
    userId,
    boardId,
    error: describePostCreateError(error),
  })
}

async function runPostCreateSideEffect(
  phase: string,
  operation: () => Promise<unknown>,
  userId: string,
  boardId: string,
) {
  try {
    await operation()
  } catch (error) {
    logPostCreateError(phase, error, userId, boardId)
  }
}

export async function GET(request: Request) {
  const submissionKey = request.headers.get('X-Post-Submission-Lookup')
  if (new URL(request.url).searchParams.get('submission') === '1') {
    const auth = await resolveRequestAuth(request)
    if (auth.response) return auth.response
    if (!auth.user) return unauthenticatedResponse()
    const headers = { 'Cache-Control': 'private, no-store' }
    const id = submissionKey ? postIdForCreateRequest(auth.user.id, submissionKey) : null
    if (!id) return NextResponse.json({ code: 'INVALID_SUBMISSION_KEY' }, { status: 400, headers })
    const post = await prisma.post.findFirst({
      where: { id, authorId: auth.user.id },
      select: { id: true, moderationStatus: true, publicationStatus: true, scheduledPublishAt: true, WebVideoSubmission: { select: { state: true } }, isDeleted: true },
    })
    if (!post) return NextResponse.json({ code: 'SUBMISSION_NOT_FOUND' }, { status: 404, headers })
    if (post.isDeleted) return NextResponse.json({ code: 'POST_SUBMISSION_REMOVED' }, { status: 409, headers })
    return NextResponse.json({
      post: { id: post.id }, moderationStatus: post.moderationStatus,
      ...describeVideoSubmissionReceipt(post.WebVideoSubmission?.state),
      publicationStatus: post.publicationStatus, scheduledPublishAt: post.scheduledPublishAt?.toISOString() || null,
    }, { headers })
  }
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  await expireTopicActivityPins(new Date())
  const viewer = auth.user
  const limited = await enforceApiRateLimit(request, viewer?.id, {
    endpoint: '/api/posts',
    ip: { limit: 180, windowSeconds: 60 },
    user: { limit: 120, windowSeconds: 60 },
  })
  if (limited) return limited
  const { searchParams } = new URL(request.url)
  const boardSlug = searchParams.get('board')
  if (searchParams.has('concertShowId')) {
    return NextResponse.json({ message: '演唱会讨论已移至专题专属讨论区，请从专题进入' }, { status: 410 })
  }
  const rawPage = Number(searchParams.get('page'))
  const rawTake = Number(searchParams.get('take'))
  const page = Math.min(10_000, Math.max(Number.isFinite(rawPage) ? rawPage : 1, 1))
  const take = Math.min(50, Math.max(Number.isFinite(rawTake) ? rawTake : 20, 1))
  const skip = (page - 1) * take

  try {
    const rows = await prisma.post.findMany({
      where: {
        ...publicPostWhere(),
        User: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
        ...(boardSlug ? { Board: { slug: boardSlug } } : {}),
      },
      orderBy: [{ isPinned: 'desc' }, { activityPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: take + 1,
      select: {
        id: true,
        title: true,
        summary: true,
        content: true,
        moderationStatus: true,
        ipRegion: true,
        likeCount: true,
        favoriteCount: true,
        replyCount: true,
        viewCount: true,
        isPinned: true,
        activityPinned: true,
        isFeatured: true,
        createdAt: true,
        expiresAt: true,
        PostTopic: { select: { Topic: { select: { id: true, name: true } } } },
          User: {
            select: {
              id: true,
              uid: true,
            nickname: true,
            usernameModerationStatus: true,
            nicknameModerationStatus: true,
            nicknameViolationDisplay: true,
            avatarUrl: true,
            level: true,
            Profile: { select: { avatarUrl: true, displayName: true, displayNameModerationStatus: true } },
          },
        },
        Board: { select: { name: true, slug: true } },
        TopicActivity: { select: { id: true, type: true, title: true, endsAt: true, rewardPoints: true, rewardBadgeIds: true, coverUrl: true } },
        PostMedia: { where: { type: { in: ['IMAGE', 'LIVE_PHOTO'] } }, orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true, thumbnail: true } },
        sticker: { select: historicalStickerSelect },
      },
    })
    const hasMore = rows.length > take
    const pageRows = hasMore ? rows.slice(0, take) : rows
    const equippedBadges = await getEquippedBadgesForUsers(pageRows.map((row) => row.User.id), new Date(), viewer?.id)
    const posts = pageRows.map(({ summary, content, moderationStatus, User, Board, sticker, PostTopic, TopicActivity, PostMedia, ...post }) => {
      const activityCover = TopicActivity?.type === 'TOPIC_ACTIVITY' && TopicActivity.coverUrl ? publicImageUrl(TopicActivity.coverUrl) || TopicActivity.coverUrl : null
      const firstContentImage = splitContentImages(content).images[0]
      const postImageCover = (firstContentImage ? contentImageSrc(firstContentImage) : null) || PostMedia[0]?.thumbnail || PostMedia[0]?.url || null
      const coverSource = activityCover || postImageCover || publicImageUrl(historicalStickerUrl(sticker))
      const coverUrl = coverSource ? publicImageVariantUrl(coverSource, 'card') || publicImageUrl(coverSource) || coverSource : null
      return ({
      ...post,
      coverUrl,
      activity: TopicActivity ? { id: TopicActivity.id, type: TopicActivity.type, title: TopicActivity.title, endsAt: TopicActivity.endsAt, rewardPoints: TopicActivity.rewardPoints, rewardBadgeCount: Array.isArray(TopicActivity.rewardBadgeIds) ? TopicActivity.rewardBadgeIds.length : 0, coverUrl: publicImageUrl(TopicActivity.coverUrl) || TopicActivity.coverUrl } : null,
      topics: PostTopic.map(({ Topic }) => Topic),
      title: publicModerationText(post.title, moderationStatus),
      author: {
        ...User,
        nickname: getPublicUserDisplayName(User),
        avatarUrl: publicImageUrl(User.avatarUrl),
        equippedBadges: equippedBadges.get(User.id) || [],
        equippedBadge: equippedBadges.get(User.id)?.[0] || null,
        profile: User.Profile ? {
          ...User.Profile,
          avatarUrl: publicImageUrl(User.Profile.avatarUrl),
          displayName: getPublicUserDisplayName(User),
        } : User.Profile,
      },
      board: withForumBoardDisplayName(Board),
      content: publicModerationText(summarizePlainText(summary || content), moderationStatus),
      stickerUrl: publicImageUrl(historicalStickerUrl(sticker)),
    })
    })

    return NextResponse.json(
      { posts, page, hasMore },
      { headers: viewer
        ? { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' }
        : { 'Cache-Control': 'public, max-age=15, s-maxage=45, stale-while-revalidate=120', Vary: 'Cookie' } },
    )
  } catch (error) {
    console.error('[posts:list:error]', { boardSlug, page, error })
     return NextResponse.json({ message: '\u52a0\u8f7d\u5e16\u5b50\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5', posts: [], page, hasMore: false }, { status: 503 })
  }
}

export async function POST(request: Request) {
  let phase = 'auth'
  let user: SessionUser | null = null

  try {
    const auth = await resolveRequestAuth(request)
    if (auth.response) return auth.response
    user = auth.user
  } catch (error) {
    logPostCreateError(phase, error)
    return NextResponse.json(
      { message: isAuthServiceUnavailableError(error) ? '\u767b\u5f55\u670d\u52a1\u6682\u65f6\u4e0d\u53ef\u7528\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5' : '\u53d1\u5e03\u5e16\u5b50\u6682\u65f6\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5' },
      { status: 503 },
    )
  }

  if (!user) {
    return unauthenticatedResponse('登录状态已失效，请重新登录')
  }

  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/posts',
    ip: { limit: 50, windowSeconds: 10 * 60 },
    user: { limit: 8, windowSeconds: 10 * 60 },
  }, '发帖过于频繁，请稍后再试')
  if (limited) return limited

  const requestKey = request.headers.get('X-Post-Create-Key')
  const retryPostId = requestKey === null ? null : postIdForCreateRequest(user.id, requestKey)
  if (requestKey !== null && !retryPostId) {
    return NextResponse.json({ message: '提交标识无效，请重新打开发布页。' }, { status: 400 })
  }
  const lifecycleRequested = request.headers.get('X-Post-Draft-Lifecycle') === '2'
  const lifecycleId = request.headers.get('X-Post-Draft-Id')
  const lifecycleVersion = Number(request.headers.get('X-Post-Draft-Version'))
  const lifecycleDraft = lifecycleRequested && lifecycleId && draftLifecycleId.test(lifecycleId)
    && Number.isSafeInteger(lifecycleVersion) && lifecycleVersion >= 1 ? {id:lifecycleId,version:lifecycleVersion} : null
  if (lifecycleRequested && (!lifecycleDraft || !retryPostId)) {
    return NextResponse.json({code:'INVALID_DRAFT_PUBLISH'}, {status:400})
  }
  const authorId = user.id
  async function priorSubmissionResponse() {
    if (!retryPostId) return null
    const post = await prisma.post.findFirst({
      where: { id: retryPostId, authorId },
      select: { id: true, status: true, visibility: true, moderationStatus: true, publicationStatus: true, scheduledPublishAt: true, WebVideoSubmission: { select: { state: true } }, publishedAt: true, isDeleted: true },
    })
    if (!post) return null
    if (lifecycleDraft && !await prisma.postDraftLifecycle.findFirst({where:{id:lifecycleDraft.id,userId:authorId,postId:retryPostId},select:{id:true}})) {
      return NextResponse.json({code:'DRAFT_CONFLICT'}, {status:409})
    }
    if (post.isDeleted) {
      return NextResponse.json({ code: 'POST_SUBMISSION_REMOVED', message: '这次发布已处理，原帖已删除，请勿重复提交。' }, { status: 409, headers: { 'Cache-Control': 'private, no-store' } })
    }
    const detailUrl = '/posts/' + post.id
    const { WebVideoSubmission, ...postFields } = post
    return NextResponse.json({
      post: { ...postFields, detailUrl }, detailUrl, moderationStatus: post.moderationStatus,
      ...describeVideoSubmissionReceipt(WebVideoSubmission?.state),
      publicationStatus: post.publicationStatus, scheduledPublishAt: post.scheduledPublishAt?.toISOString() || null,
      message: '已确认上次提交结果。',
    }, { headers: { 'Cache-Control': 'private, no-store' } })
  }
  if (retryPostId) {
    try {
      const prior = await priorSubmissionResponse()
      if (prior) return prior
    } catch (error) {
      logPostCreateError('retry-lookup', error, user.id)
      return NextResponse.json({ message: '暂时无法确认提交结果，请稍后重试。' }, { status: 503 })
    }
  }

  phase = 'parse-request'
  if (lifecycleRequested && (!draftLifecycleEnabled() || !await draftLifecycleOwnerEnrolled(prisma,user.id))) {
    return NextResponse.json({ code: 'DRAFT_LIFECYCLE_DISABLED' }, {status: 404})
  }
  let body: Record<string, unknown>
  try {
    const parsed = await request.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('INVALID_REQUEST_BODY')
    body = parsed as Record<string, unknown>
  } catch (error) {
    logPostCreateError(phase, error, user.id)
    return NextResponse.json({ message: '\u8bf7\u6c42\u5185\u5bb9\u65e0\u6548\uff0c\u8bf7\u5237\u65b0\u540e\u91cd\u8bd5' }, { status: 400 })
  }

  if(!validateScopedDynamicReferences(body,{kind:'post',ownerId:user.id}))return NextResponse.json({code:'DYNAMIC_MEDIA_SCOPE_INVALID',message:'动态图片用途或账号不匹配，请从当前发布器重新上传'},{status:400})
  const rawTitle = sanitizeText(body.title, 120)
  const hasRichContent = Object.prototype.hasOwnProperty.call(body, 'richContent')
  const contentInput = resolvePostContentInput({
    content: body.content,
    richContent: body.richContent,
    hasRichContent,
  })
  if (contentInput.validation && !contentInput.validation.valid) {
      return NextResponse.json({
        message: '正文格式无效，请刷新后重试',
        errors: { content: '正文格式无效' },
        details: contentInput.validation.errors,
      }, { status: 400 })
  }
  if (contentInput.usedCompatibilityMode && contentInput.validation?.valid) {
    logPostRichContentCompatibilityMode('create')
  }
  let rawContent = contentInput.validation?.valid
    ? contentInput.content
    : stripUnsafeHtml(sanitizeText(contentInput.content, 20000))
  let richContent = contentInput.richContent
  if (contentInput.validation?.valid && contentInput.richContent) {
    try {
      const normalized = await validateAndNormalizePostMusicReferences(
        contentInput.richContent,
        (songIds) => prisma.musicSong.findMany({
          where: { id: { in: songIds }, MusicAlbum: { status: 'PUBLISHED' } },
          select: { id: true, title: true, artist: true, MusicAlbum: { select: { name: true } } },
        }),
      )
      rawContent = normalized.plainText
      richContent = normalized.richContent

      const normalizedReferences = await validateAndNormalizeRichTextReferences(
        richContent,
        findPublicPostReferences,
        findPublicUserMentions,
      )
      rawContent = normalizedReferences.plainText
      richContent = normalizedReferences.richContent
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
      logPostCreateError('music-reference-validation', error, user.id)
      return NextResponse.json({ message: '富文本引用暂时无法验证，请稍后重试' }, { status: 503 })
    }
  }
  const rawStickerId = typeof body.stickerId === 'string' && body.stickerId ? body.stickerId.trim().slice(0, 191) : null
  const isAdmin = shouldBypassForbiddenWords(user)
  const input = {
    boardId: sanitizeText(body.boardId, 80),
    title: rawTitle,
    content: rawContent,
    richContent,
  }
  if (body.concertShowId !== undefined && body.concertShowId !== null && body.concertShowId !== '') {
    return NextResponse.json({ message: '演唱会讨论已移至专题专属讨论区，请从专题进入' }, { status: 410 })
  }

  let topicNames: string[]
  try {
    topicNames = collectPostTopicNames({ content: rawContent, richContent: richContent as import('@/lib/rich-text').RichTextContent | null, topicNames: body.topicNames })
  } catch (error) {
    const message = error instanceof PostTopicInputError && error.reason === 'TOO_MANY'
      ? `每篇帖子最多添加 ${5} 个话题`
      : '话题名称格式无效'
    return NextResponse.json({ message, errors: { topicNames: message } }, { status: 400 })
  }
  const expiryType = parsePostExpiryType(body.expiryType)
  if (body.expiryType !== undefined && body.expiryType !== null && body.expiryType !== '' && !expiryType) {
    return NextResponse.json({ message: '限时发布选项无效', errors: { expiryType: '请选择有效的限时发布时长' } }, { status: 400 })
  }
  const visibility = parsePostVisibility(body.visibility)
  if (visibility === null) {
    return NextResponse.json({ message: '帖子可见范围无效', errors: { visibility: '请选择公开可见或仅自己可见' } }, { status: 400 })
  }
  const publishMode: PostPublishMode = body.publishMode === undefined ? 'IMMEDIATE' : body.publishMode as PostPublishMode
  if (publishMode !== 'IMMEDIATE' && publishMode !== 'SCHEDULED') {
    return NextResponse.json({ message: '发布时间选项无效' }, { status: 400 })
  }
  const requestedSchedule = body.scheduledPublishAt === undefined || body.scheduledPublishAt === null || body.scheduledPublishAt === ''
    ? null
    : parseScheduledPublishAt(body.scheduledPublishAt)
  if (publishMode === 'SCHEDULED' && !requestedSchedule) {
    return NextResponse.json({ message: '请选择有效的计划发布时间', errors: { scheduledPublishAt: '请选择有效的计划发布时间' } }, { status: 400 })
  }
  if (publishMode === 'IMMEDIATE' && body.scheduledPublishAt !== undefined && body.scheduledPublishAt !== null && body.scheduledPublishAt !== '') {
    return NextResponse.json({ message: '立即发布不能包含计划发布时间' }, { status: 400 })
  }
  const canScheduleNextDay = publishMode === 'SCHEDULED' && await hasAdminPermission(user, 'post_manage')
  if (requestedSchedule) {
    const scheduleError = getScheduledPostValidationError(requestedSchedule, canScheduleNextDay)
    if (scheduleError) {
      const message = getScheduledPostValidationMessage(scheduleError)
      return NextResponse.json({ code: scheduleError, message, errors: { scheduledPublishAt: message } }, { status: scheduleError === 'SCHEDULE_NEXT_DAY_FORBIDDEN' ? 403 : 400 })
    }
  }

  try {
    phase = 'content-moderation'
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

    phase = 'sticker-validation'
    if (rawStickerId && !(await isStickerVisible(rawStickerId, user.id))) {
      return NextResponse.json({ message: '\u8d34\u56fe\u4e0d\u5b58\u5728\u6216\u5df2\u4e0b\u67b6', errors: { stickerId: '\u5f53\u524d\u8d34\u56fe\u4e0d\u53ef\u7528' } }, { status: 400 })
    }

    phase = 'input-validation'
    if (hasTooManyContentImages(body?.imageUrls)) {
      return NextResponse.json({
        message: `\u56fe\u7247\u6570\u91cf\u4e0d\u80fd\u8d85\u8fc7 ${MAX_CONTENT_IMAGES} \u5f20\u56fe\u7247`,
        errors: { imageUrls: `\u6700\u591a\u4e0a\u4f20 ${MAX_CONTENT_IMAGES} \u5f20\u56fe\u7247` },
      }, { status: 400 })
    }
    const imageUrls = parseContentImageUrls(body.imageUrls)
    let videoAssetIds: string[]
    try {
      videoAssetIds = parseRequestedWebPostVideoIds(body.videoAssetIds)
    } catch {
      return NextResponse.json({ message: '视频附件无效，请重新选择' }, { status: 400 })
    }
    let mediaOrder: ReturnType<typeof parseComposerMediaOrder>
    if (body.mediaOrder !== undefined) {
      if (process.env.POST_COMPOSER_MEDIA_ORDER !== '1') return NextResponse.json({ message: 'MEDIA_ORDER_NOT_ENABLED' }, { status: 409 })
      try { mediaOrder = parseComposerMediaOrder(body.mediaOrder, imageUrls.length, videoAssetIds.length) }
      catch { return NextResponse.json({ message: 'INVALID_MEDIA_ORDER' }, { status: 400 }) }
    }
    const imagePositions = mediaOrder && composerMediaPositions(mediaOrder).images
    const videoPolicy = videoAssetIds.length ? await getActiveWebPostVideoPolicy({userId: user.id, privatePost: visibility === 'PRIVATE'}) : null
    if (videoAssetIds.length && !videoPolicy?.enabled) {
      return NextResponse.json({ message: '暂未开放视频发帖' }, { status: 409 })
    }
    const errors: Record<string, string> = {}
    if (!input.boardId) errors.boardId = '\u8bf7\u9009\u62e9\u6709\u6548\u677f\u5757'
    if (input.title.length < 3) errors.title = '\u6807\u9898\u4e0d\u80fd\u5c11\u4e8e 3 \u4e2a\u5b57'
    // 缂備胶铏庨崹鐢稿Υ閸愵喖绠氶柛娑卞幘閻燁垶鏌ㄥ☉妯煎缂侇喖閰ｅ畷锝夊箣閿旂懓浜惧ù锝咁潟閳ь剙鍟撮獮鍡涘川椤撶偟妯侀梺闈涙閻掞箑螞閵堝拋娼伴柨婵嗘閻庮噣鏌ㄥ☉姗嗘Ц闁告ɑ鍨归幏瀣矙閸喚宀涢柣銏╁灠閸犳稓妲愰柆宥呯闁哄牏鏁哥粙鍥煙椤栨碍鍣归柛鐘茶嫰椤垽鏁愰崱妯尖偓顕€鏌ゅ畡鏉挎毐闁?5 婵炴垶鎼╂禍婊堟偤瑜忕划顓㈡晜鐞涒€充壕?
    if (!rawStickerId && input.content.trim().length < 5) errors.content = '\u6b63\u6587\u4e0d\u80fd\u5c11\u4e8e 5 \u4e2a\u5b57'
    if (Object.keys(errors).length > 0) {
      return NextResponse.json({ message: '\u8bf7\u68c0\u67e5\u5e16\u5b50\u5185\u5bb9', errors }, { status: 400 })
    }

    phase = 'board-validation'
    const configuredBoard = getConfiguredForumBoardBySelectionId(input.boardId)
    if (configuredBoard?.slug === 'announcements' && !await hasAdminPermission(user, 'post_manage')) {
      return NextResponse.json(
        { message: '\u53ea\u6709\u7ba1\u7406\u5458\u53ef\u4ee5\u5728\u516c\u544a\u533a\u53d1\u5e03\u5185\u5bb9', errors: { boardId: '\u666e\u901a\u7528\u6237\u4e0d\u80fd\u9009\u62e9\u516c\u544a\u533a' } },
        { status: 403 },
      )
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
          where: { id: input.boardId, isActive: true },
          select: { id: true, slug: true, isActive: true },
        })
    if (!board || !board.isActive) {
      return NextResponse.json({ message: '\u677f\u5757\u4e0d\u5b58\u5728\u6216\u5df2\u7981\u7528', errors: { boardId: '\u8bf7\u9009\u62e9\u6709\u6548\u677f\u5757' } }, { status: 404 })
    }
    if (board.slug === 'announcements' && !await hasAdminPermission(user, 'post_manage')) {
      return NextResponse.json(
        { message: '\u53ea\u6709\u7ba1\u7406\u5458\u53ef\u4ee5\u5728\u516c\u544a\u533a\u53d1\u5e03\u5185\u5bb9', errors: { boardId: '\u666e\u901a\u7528\u6237\u4e0d\u80fd\u9009\u62e9\u516c\u544a\u533a' } },
        { status: 403 },
      )
    }

    const canPublishImmediately = isAdmin
    const moderationStatus = canPublishImmediately ? 'APPROVED' as const : 'PENDING' as const
    const isScheduled = publishMode === 'SCHEDULED'
    const holdForVideo = !!videoPolicy && videoAssetIds.length > 0

    // IP metadata is optional. A provider, proxy header, or parser failure must
    // never prevent the primary post transaction from running.
    phase = 'ip-location'
    let ipLocation: Awaited<ReturnType<typeof resolveIpLocation>> = null
    try {
      ipLocation = await resolveIpLocation(request)
    } catch (error) {
      logPostCreateError('ip-location', error, user.id, board.id)
    }
    const ipRegion = ipLocation?.label || null

    const draftId = request.headers.get('X-Post-Draft-Id')
    const draftVersion = Number(request.headers.get('X-Post-Draft-Version'))
    const draftTimeHeader = request.headers.get('X-Post-Draft-Updated-At')
    const draftUpdatedAt = new Date(draftTimeHeader || '')
    const exactDraft = draftId && /^[a-z0-9]{1,64}$/i.test(draftId) && Number.isSafeInteger(draftVersion) && draftVersion >= 1
      && Number.isFinite(draftUpdatedAt.getTime()) && draftUpdatedAt.toISOString() === draftTimeHeader
      ? { id: draftId, version: draftVersion, updatedAt: draftUpdatedAt } : null
    const freshDraftId = retryPostId && request.headers.get('X-Post-Composer-Fresh') === '1' ? composerDraftIdForPost(retryPostId) : null

    phase = 'post-transaction'
    const result = await prisma.$transaction(async (tx) => {
      if (lifecycleDraft && retryPostId) {
        if (await checkPublishDraft(tx, user.id, lifecycleDraft, retryPostId) === 'replay') {
          throw new DraftLifecycleConflict('DRAFT_PROCESSING')
        }
      } else {
        // Older clients cannot identify their submission against a V2 draft.
        // Fail closed only for explicitly enrolled owners; other accounts keep legacy publishing.
        await lockComposerOwner(tx, user.id)
        if (await draftLifecycleOwnerEnrolled(tx,user.id)) throw new DraftLifecycleConflict('DRAFT_LIFECYCLE_UPGRADE_REQUIRED')
        const legacyId = exactDraft?.id ?? freshDraftId
        if (legacyId && await tx.postDraftLifecycle.findFirst({where:{id:legacyId,userId:user.id},select:{id:true}})) {
          throw new DraftLifecycleConflict('DRAFT_GONE')
        }
      }
      const createdAt = new Date()
      // Repeat the server-clock boundary check immediately before persistence
      // so lengthy moderation/reference checks cannot consume the lead time.
      if (requestedSchedule) {
        const scheduleError = getScheduledPostValidationError(requestedSchedule, canScheduleNextDay, createdAt)
        if (scheduleError) throw new PostCreateBusinessError(scheduleError)
      }
      phase = 'post-transaction.user-state'
      const activeUser = await tx.user.findFirst({
        where: { id: user.id, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
        select: { id: true },
      })
      if (!activeUser) throw new PostCreateBusinessError('AUTH_SESSION_EXPIRED')

      phase = 'post-transaction.post-create'
      await assertStickerUsableInWrite(tx, user.id, rawStickerId)
      const post = await tx.post.create({
        data: {
          ...(retryPostId ? { id: retryPostId } : {}),
          boardId: board.id,
          authorId: user.id,
          title: input.title,
          content: input.content,
          richContent: input.richContent ? input.richContent as Prisma.InputJsonValue : Prisma.DbNull,
          ipRegion,
          summary: createSummary(input.content),
          // Preserve the author's expiryType verbatim. A scheduled post keeps
          // expiresAt NULL until the publication job resolves the deadline at
          // the real publication time; an immediate post resolves it now.
          ...(!holdForVideo && canPublishImmediately && !isScheduled
            ? resolvePostExpiry(expiryType, createdAt)
            : { expiryType: parsePostExpiryType(expiryType), expiresAt: null }),
          status: holdForVideo || isScheduled ? 'DRAFT' : 'PUBLISHED',
          visibility,
          // APPROVED here is a legacy-compatible hidden hold; no review record or publication event exists yet.
          moderationStatus: holdForVideo ? 'APPROVED' : moderationStatus,
          publicationStatus: holdForVideo ? 'WAITING_REVIEW' : isScheduled ? 'SCHEDULED' : canPublishImmediately ? 'PUBLISHED' : 'WAITING_REVIEW',
          scheduledPublishAt: requestedSchedule,
          publishedAt: !holdForVideo && canPublishImmediately && !isScheduled ? createdAt : null,
          stickerId: rawStickerId || undefined,
        },
        select: { id: true, status: true, visibility: true, moderationStatus: true, publicationStatus: true, scheduledPublishAt: true, publishedAt: true, isDeleted: true },
      })
      if (!holdForVideo) await tx.postPublicationEvent.create({
        data: {
          postId: post.id,
          triggerType: canPublishImmediately ? 'POST_CREATED' : 'POST_APPROVED',
          status: canPublishImmediately && !isScheduled ? 'PENDING' : 'WAITING',
          availableAt: createdAt,
        },
      })
      if (!holdForVideo) await syncPostTopics(tx, post.id, topicNames, user.id)
      if (imageUrls.length) {
        phase = 'post-transaction.media-create'
        const liveAssets = await resolveLivePhotoMedia(imageUrls, user.id, tx)
        await tx.postMedia.createMany({ data: imageUrls.map((url, index) => {
          const sortOrder = imagePositions?.[index] ?? index
          const liveId = livePhotoIdFromMarker(url)
          const asset = liveId ? liveAssets.get(liveId) : null
          if (!liveId || !asset) return { postId: post.id, type: 'IMAGE' as const, url, sortOrder }
          const coverUrl = `/api/media/live-photo/${liveId}/cover`
          return {
            postId: post.id,
            type: 'LIVE_PHOTO' as const,
            url: coverUrl,
            thumbnail: coverUrl,
            width: asset.width,
            height: asset.height,
            size: asset.size,
            sortOrder,
            livePhotoId: liveId,
          }
        }) })
      }

      if (videoPolicy && videoAssetIds.length) {
        phase = 'post-transaction.video-create'
        await reserveSubmittedPostVideos(tx, {
          ownerId: user.id, postId: post.id, requested: videoAssetIds, policy: videoPolicy,
          topicNames, requiresReview: !canPublishImmediately, now: createdAt, mediaOrder,
        })
      }
      const completedDraft = exactDraft || (freshDraftId ? { id: freshDraftId, version: 1 } : null)
      if (lifecycleDraft && retryPostId) await commitDraftPublication(tx,user.id,lifecycleDraft,retryPostId,holdForVideo)
      else await finalizeComposerDraft(tx, user.id, completedDraft)
      await recordPostReviewTransition(tx, post.id, false)
      return { post }
    })

    requestPostReviewAggregateWake()
    if (holdForVideo) {
      const detailUrl = '/posts/' + result.post.id
      return NextResponse.json({
        post: { id: result.post.id, detailUrl }, detailUrl, publicationStatus: result.post.publicationStatus,
        ...describeVideoSubmissionReceipt('PROCESSING'),
        message: '帖子已提交，视频将在后台自动处理，处理完成后进入审核。',
      }, { status: 201, headers: { 'Cache-Control': 'private, no-store' } })
    }

    // The post and its media are the primary transaction. Audit history,
    // notifications, counters, activity, rewards/achievements and IP profile
    // metadata are deliberately isolated so an optional table or side effect
    // cannot roll back a successfully-created post.
    const detailUrl = `/posts/${result.post.id}`
    await Promise.all([
      runPostCreateSideEffect('moderation-history', () => createPostModerationHistory(prisma, {
        postId: result.post.id,
        actorId: user.id,
        action: 'SUBMITTED',
        status: moderationStatus,
        titleSnapshot: input.title,
      }), user.id, board.id),
      moderationStatus !== 'APPROVED'
        ? runPostCreateSideEffect('moderation-notification', async () => {
          if (await isPostReviewAggregationActive()) return
          const admins = await prisma.user.findMany({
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
          if (!admins.length) return
          await createManyNotifications({
            data: admins.map((admin) => ({
              recipientId: admin.id,
              type: 'REVIEW' as const,
              title: '新帖子待审核',
              content: input.title,
              link: buildReviewCenterUrl('POST', result.post.id),
              key: `post-review:${result.post.id}`,
            })),
            skipDuplicates: true,
          })
        }, user.id, board.id)
        : Promise.resolve(),
      rawStickerId
        ? runPostCreateSideEffect('sticker-usage', () => recordStickerUsage(user.id, rawStickerId), user.id, board.id)
        : Promise.resolve(),
      moderationStatus === 'PENDING'
        ? runPostCreateSideEffect('admin-realtime', () => emitRealtimeToAdmins('notification'), user.id, board.id)
        : Promise.resolve(),
    ])

    if (moderationStatus === 'APPROVED' && !isScheduled) {
      await runPostCreateSideEffect('publication-event', () => processPostPublicationEventForPost(result.post.id), user.id, board.id)
    }

    return NextResponse.json({
      post: { ...result.post, detailUrl },
      detailUrl,
      moderationStatus,
      publicationStatus: result.post.publicationStatus,
      scheduledPublishAt: result.post.scheduledPublishAt?.toISOString() || null,
      message: isScheduled
        ? moderationStatus === 'PENDING' ? '帖子已提交，待审核' : '帖子已通过审核，等待定时发布'
        : moderationStatus === 'PENDING' ? '帖子已提交，待审核后将公开' : '帖子发布成功',
    }, { status: 201 })
  } catch (error) {
    if (error instanceof DraftLifecycleConflict) {
      if (error.code === 'DRAFT_PROCESSING') {
        const receipt = await priorSubmissionResponse().catch(() => null)
        if (receipt) return receipt
      }
      return NextResponse.json({code:error.code}, {status:409, headers:{'Cache-Control':'private, no-store'}})
    }
    if (isStickerSendUnavailable(error)) return NextResponse.json({ code: 'STICKER_UNAVAILABLE', message: '该表情已不可发送，请刷新表情列表。' }, { status: 409 })
    logPostCreateError(phase, error, user.id, input.boardId)
    if (error instanceof VideoPolicyError) {
      return NextResponse.json({ message: '视频尚未处理完成、已使用或不符合当前发布要求，请检查视频附件' }, { status: 409 })
    }
    if (error instanceof PostCreateBusinessError && error.reason === 'AUTH_SESSION_EXPIRED') {
      return unauthenticatedResponse('登录状态已失效，请重新登录')
    }
    if (error instanceof PostCreateBusinessError && error.reason !== 'AUTH_SESSION_EXPIRED') {
      const message = getScheduledPostValidationMessage(error.reason)
      return NextResponse.json({ code: error.reason, message, errors: { scheduledPublishAt: message } }, { status: error.reason === 'SCHEDULE_NEXT_DAY_FORBIDDEN' ? 403 : 400 })
    }
    const code = prismaErrorCode(error)
    if (code === 'P2002') {
      if (retryPostId) {
        try {
          const prior = await priorSubmissionResponse()
          if (prior) return prior
        } catch (lookupError) {
          logPostCreateError('retry-after-conflict', lookupError, user.id)
          return NextResponse.json({ message: '暂时无法确认提交结果，请稍后重试。' }, { status: 503 })
        }
      }
      return NextResponse.json({ message: '\u5e16\u5b50\u63d0\u4ea4\u53d1\u751f\u51b2\u7a81\uff0c\u8bf7\u52ff\u91cd\u590d\u63d0\u4ea4' }, { status: 409 })
    }
    if (code === 'P2003') {
      return NextResponse.json({ message: '\u677f\u5757\u6216\u7528\u6237\u72b6\u6001\u5df2\u53d8\u5316\uff0c\u8bf7\u5237\u65b0\u540e\u91cd\u8bd5' }, { status: 409 })
    }
    if (code === 'P2021') {
      return NextResponse.json({ message: '\u670d\u52a1\u7aef\u6570\u636e\u7ed3\u6784\u6682\u65f6\u4e0d\u53ef\u7528\uff0c\u8bf7\u8054\u7cfb\u7ba1\u7406\u5458' }, { status: 503 })
    }
    return NextResponse.json({ message: '\u53d1\u5e03\u5e16\u5b50\u6682\u65f6\u5931\u8d25\uff0c\u8bf7\u7a0d\u540e\u91cd\u8bd5' }, { status: 503 })
  }
}
