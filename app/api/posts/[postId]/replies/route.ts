import { attachPreparedVoice,isVoiceIdentifier,prepareVoiceAttachment,voiceMetadataForVisibleReplies,VoiceResourceError,type VoiceMetadata } from '@/lib/voice-comment-resource'
import { VoicePermissionError } from '@/lib/voice-comment-permission'
import {ChameleonError} from '@/lib/voice-chameleon-server'
import { uploadScopedContentGif } from '@/lib/scoped-dynamic-content-server'
import { validateScopedDynamicReferences } from '@/lib/scoped-dynamic-content'
import { rejectInvalidRequestOrigin } from '@/lib/security'
import { historicalStickerSelect, historicalStickerUrl } from '@/lib/sticker-pack-history'
import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { awardCommunityCommentRewards } from '@/lib/community-rewards'
import { publicContentImageMarkers } from '@/lib/content-images'
import { publicImageUrl } from '@/lib/images'
import { parsePostReplyDirection, parsePostReplySort, getPostReplyOrderBy, getPostReplyOffset, getPostReplyTotalPages, POST_REPLY_PAGE_SIZE } from '@/lib/post-replies'
import { buildPublicPostWhere as publicPostWhere } from '@/lib/post-moderation'
import { prisma } from '@/lib/prisma'
import { emitRealtimeMany } from '@/lib/realtime'
import { enforceApiRateLimit, isAdminRole, requireRequestUser, resolveRequestAuth, sanitizeText } from '@/lib/security'
import { publicModerationText } from '@/lib/content-moderation'
import { BANNED_WORD_MESSAGE, CONTENT_CONTAINS_BANNED_WORD, checkBannedWords } from '@/lib/content-moderation'
import { appendContentImages, parseContentImageUrls } from '@/lib/content-images'
import { isStickerVisible, recordStickerUsage } from '@/lib/sticker-center'
import { assertStickerUsableInWrite, isStickerSendUnavailable } from '@/lib/sticker-pack-access'
import { resolveIpLocation, updateUserIpRegion } from '@/lib/ip-region'
import { safeNotificationWrite } from '@/lib/notification-transaction'
import { createManyNotifications } from '@/lib/notification-write'
import { allocatePostCommentFloor } from '@/lib/post-comment-floor'
import { getReplyLengthMetrics, replyMinimumContentError, replyTooLongPayload } from '@/lib/reply-length'
import { completeTask, resolveAndGrantWeeklyMilestonesInTransaction } from '@/lib/growth-tasks/service'
import { getShanghaiDateKey } from '@/lib/checkin'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { topicReviewCountsFromGroups, topicVisibleReplyAuthor, type TopicReviewStatus } from '@/lib/topic-review-filter'
import { topicActivityPlatformTabs, topicActivityReviewReplyWhere, topicActivityReviewSubmissionScopeWhere } from '@/lib/topic-activity-comment-platform'
import { createTopicSubmissionForCommentInTransaction, isTopicActivityFormRequired, resolveTopicActivityCommentEligibilityInTransaction, topicActivityCommentGateErrorCode } from '@/lib/topic-activity'
import { hasTopicActivityAdminReplyUnlock, resolveTopicActivityCommentEligibility, resolveTopicActivityCommentPolicy } from '@/lib/topic-activity-comment-policy'
import { topicV2SafeRewardSnapshot } from '@/lib/topic-activity-v2-view'
import { readTopicActivityV2Program } from '@/lib/topic-activity-v2-config'

type Params = { params: Promise<{ postId: string }> }
type MentionInput = { userId: string; startIndex: number; endIndex: number; displayText: string }

function parseMentions(value: unknown, content: string, currentUserId: string) {
  if (!Array.isArray(value)) return { mentions: [] as MentionInput[] }
  const unique = new Map<string, MentionInput>()
  for (const item of value.slice(0, 25)) {
    if (!item || typeof item !== 'object') return { error: '提及信息格式不正确' }
    const source = item as Partial<MentionInput>
    const mention = {
      userId: sanitizeText(source.userId, 80),
      startIndex: Number(source.startIndex),
      endIndex: Number(source.endIndex),
      displayText: sanitizeText(source.displayText, 100),
    }
    if (!mention.userId || !Number.isInteger(mention.startIndex) || !Number.isInteger(mention.endIndex) || mention.startIndex < 0 || mention.endIndex <= mention.startIndex || mention.endIndex > content.length || !mention.displayText.startsWith('@') || content.slice(mention.startIndex, mention.endIndex) !== mention.displayText) return { error: '提及信息格式不正确' }
    if (mention.userId !== currentUserId && !unique.has(mention.userId)) unique.set(mention.userId, mention)
  }
  const mentions = [...unique.values()]
  return mentions.length > 5 ? { error: '单条内容最多提及 5 位好友' } : { mentions }
}

const replyAuthorSelect = {
  id: true,
  uid: true,
  level: true,
  nickname: true,
  usernameModerationStatus: true,
  nicknameModerationStatus: true,
  nicknameViolationDisplay: true,
  avatarUrl: true,
  Profile: { select: { avatarUrl: true, displayName: true, displayNameModerationStatus: true } },
} as const

const replySelect = {
  id: true,
  content: true,
  moderationStatus: true,
  stickerId: true,
  isPinned: true,
  createdAt: true,
  updatedAt: true,
  postId: true,
  authorId: true,
  parentId: true,
  floorNumber: true,
  likeCount: true,
  User: { select: replyAuthorSelect },
  sticker: { select: historicalStickerSelect },
} as const

type ReplyRecord = Prisma.ReplyGetPayload<{ select: typeof replySelect }>

function serializeReply(reply: ReplyRecord, likedIds: Set<string>, voice?:VoiceMetadata) {
  const author = reply.User
  return {
    id: reply.id,
    content: publicModerationText(publicContentImageMarkers(reply.content), reply.moderationStatus),
    createdAt: reply.createdAt,
    updatedAt: reply.updatedAt,
    parentId: reply.parentId,
    floorNumber: reply.floorNumber,
    isPinned: reply.isPinned,
    likeCount: reply.likeCount,
    liked: likedIds.has(reply.id),
    ...(voice?{voice}:{}),
    stickerUrl: publicImageUrl(historicalStickerUrl(reply.sticker)),
    author: author.Profile
      ? {
          ...author,
          nickname: getPublicUserDisplayName(author),
          avatarUrl: publicImageUrl(author.avatarUrl),
          Profile: { ...author.Profile, avatarUrl: publicImageUrl(author.Profile.avatarUrl), displayName: getPublicUserDisplayName(author) },
        }
      : { ...author, nickname: getPublicUserDisplayName(author), avatarUrl: publicImageUrl(author.avatarUrl) },
  }
}

type SerializedReply = ReturnType<typeof serializeReply>
type SerializedReplyTree = SerializedReply & { replies?: SerializedReplyTree[] }

/** A focused reply and every ancestor must still be visible and belong to this
 * post. Do not expose orphaned/cyclic/deep chains or bypass normal root scope.
 * The existing public-post and authenticated-viewer checks are applied first. */
async function focusReplyChain(postId: string, focusId: string): Promise<ReplyRecord[]> {
  const chain: ReplyRecord[] = []
  const seen = new Set<string>()
  let id: string | null = focusId
  while (id && chain.length < 12) {
    if (seen.has(id)) return []
    seen.add(id)
    const row: ReplyRecord | null = await prisma.reply.findFirst({
      where: { id, postId, isDeleted: false, ...topicVisibleReplyAuthor },
      select: replySelect,
    })
    if (!row) return []
    chain.unshift(row)
    id = row.parentId
  }
  return id ? [] : chain
}

/** Match getPostReplyOrderBy exactly, including its stable id tie-break. */
function repliesBeforeFocusedRoot(root: ReplyRecord, sort: ReturnType<typeof parsePostReplySort>, direction: ReturnType<typeof parsePostReplyDirection>): Prisma.ReplyWhereInput {
  const timeOrder: Prisma.ReplyWhereInput[] = sort !== 'hot' && direction === 'desc'
    ? [{ createdAt: { gt: root.createdAt } }, { createdAt: root.createdAt, id: { gt: root.id } }]
    : [{ createdAt: { lt: root.createdAt } }, { createdAt: root.createdAt, id: { lt: root.id } }]
  return sort === 'hot'
    ? { OR: [{ likeCount: { gt: root.likeCount } }, { likeCount: root.likeCount, OR: timeOrder }] }
    : { OR: timeOrder }
}

export async function GET(request: Request, { params }: Params) {
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const viewer = auth.user
  const { postId } = await params
  const searchParams = new URL(request.url).searchParams
  const sort = parsePostReplySort(searchParams.get('sort'))
  const direction = parsePostReplyDirection(searchParams.get('direction'), searchParams.get('sort'))
  const pageSize = Math.min(POST_REPLY_PAGE_SIZE, Math.max(1, Number(searchParams.get('pageSize')) || POST_REPLY_PAGE_SIZE))
  const page = Math.max(1, Number(searchParams.get('page')) || 1)
  const focusId = searchParams.get('focus')
  // Focus is a notification-only, viewer-authorized projection. Ordinary
  // public paginated comment reads keep their existing contract.
  const privateHeaders = { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' }
  if (focusId !== null && !viewer) return NextResponse.json({ message: '请先登录' }, { status: 401, headers: privateHeaders })
  if (focusId !== null && !/^[A-Za-z0-9_-]{1,191}$/.test(focusId)) return NextResponse.json({ message: '评论定位参数无效' }, { status: 400, headers: privateHeaders })

  const post = await prisma.post.findFirst({
    where: { ...publicPostWhere(), id: postId, ...(focusId ? topicVisibleReplyAuthor : {}) },
    select: { id: true },
  })
  if (!post) return NextResponse.json({ message: '帖子不存在' }, { status: 404, ...(focusId ? {headers:privateHeaders}: {}) })

  const topicActivity = await prisma.activity.findFirst({
    where: { activityPostId: postId, type: 'TOPIC_ACTIVITY' },
    select: { id: true, title: true, type: true, status: true, startsAt: true, endsAt: true, participationRule: true, participationMode: true, formSchema: true, topicProgram: true, allowImageAttachments: true, rewardGrantMode: true, rewardGrantAt: true, rewardPoints: true, rewardBadgeIds: true },
  })
  const canReviewTopicActivity = Boolean(topicActivity && viewer && await hasAdminPermission(viewer, 'activity_manage'))
  const requestedTopicStatus = searchParams.get('topicStatus')
  const topicStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'WITHDRAWN']
  if (requestedTopicStatus && (!topicActivity || !topicStatuses.includes(requestedTopicStatus))) return NextResponse.json({ message: '话题审核筛选状态不正确' }, { status: 400 })
  const topicDiscussionOnly = searchParams.get('topicTab') === 'discussion'
  const requestedTopicPlatform = topicDiscussionOnly ? null : searchParams.get('topicPlatform')?.slice(0, 64) || null
  const topicPlatformTabs = topicActivity ? topicActivityPlatformTabs(topicActivity.topicProgram) : []
  const configuredTopicPlatform = topicPlatformTabs.find((tab) => tab.platformKey === requestedTopicPlatform)
  if (requestedTopicPlatform && !configuredTopicPlatform) return NextResponse.json({ message: '话题平台筛选不正确' }, { status: 400 })
  const topicPlatformKey = configuredTopicPlatform?.platformKey || null

  const rootVisibilityWhere: Prisma.ReplyWhereInput = {
    postId,
    parentId: null,
    isDeleted: false,
    ...topicVisibleReplyAuthor,
    ...topicActivityReviewReplyWhere(topicActivity?.id, canReviewTopicActivity ? requestedTopicStatus as TopicReviewStatus | null : null, topicPlatformKey, topicDiscussionOnly),
  }
  const rootWhere: Prisma.ReplyWhereInput = { ...rootVisibilityWhere, isPinned: false }
  const focusChain = focusId ? await focusReplyChain(postId, focusId) : []
  const candidateFocusRoot = focusChain[0]
  const focusRoot = candidateFocusRoot && await prisma.reply.findFirst({
    where: { AND: [rootVisibilityWhere, { id: candidateFocusRoot.id }] },
    select: replySelect,
  })
  const total = await prisma.reply.count({ where: rootWhere })
  const reviewGroups = canReviewTopicActivity && topicActivity
    ? await prisma.topicActivitySubmission.groupBy({ by: ['status'], where: { activityId: topicActivity.id, ...topicActivityReviewSubmissionScopeWhere(topicPlatformKey, topicDiscussionOnly), Comment: { is: { postId, parentId: null, isDeleted: false, ...topicVisibleReplyAuthor } } }, _count: { _all: true } })
    : null
  const reviewScopeWhere = topicActivityReviewReplyWhere(topicActivity?.id, null, topicPlatformKey, topicDiscussionOnly)
  const reviewCounts = reviewGroups ? topicReviewCountsFromGroups(reviewGroups, await prisma.reply.count({ where: { postId, parentId: null, isDeleted: false, ...reviewScopeWhere, ...topicVisibleReplyAuthor } })) : null
  const totalPages = getPostReplyTotalPages(total, pageSize)
  const focusPage = focusRoot && !focusRoot.isPinned ? Math.floor(await prisma.reply.count({ where: { AND: [rootWhere, repliesBeforeFocusedRoot(focusRoot, sort, direction)] } }) / pageSize) + 1 : 1
  const safePage = Math.min(focusRoot ? focusPage : page, totalPages)
  const [pinned, roots] = await Promise.all([
    prisma.reply.findFirst({
      where: { ...rootWhere, isPinned: true, ...(focusRoot?.isPinned ? { id: focusRoot.id } : {}) },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: replySelect,
    }),
    prisma.reply.findMany({
      where: rootWhere,
      orderBy: getPostReplyOrderBy(sort, direction),
      skip: getPostReplyOffset(safePage, pageSize),
      take: pageSize,
      select: replySelect,
    }),
  ])

  const rootIds = [...roots.map((reply) => reply.id), ...(focusRoot?.isPinned && pinned ? [pinned.id] : [])]
  const visibleFocus = Boolean(focusRoot && (pinned?.id === focusRoot.id || roots.some(row => row.id === focusRoot.id)))
  const pageChildren = rootIds.length
    ? await prisma.reply.findMany({
        where: {
          postId,
          parentId: { in: rootIds },
          isDeleted: false,
          User: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: Math.min(200, rootIds.length * 10),
        select: replySelect,
      })
    : []
  // Only the authorized chain can bypass the normal page child count cap.
  // The root still has to be selected by the ordinary page/filter query.
  const children = [...new Map([...pageChildren, ...(visibleFocus ? focusChain.slice(1) : [])].map(row => [row.id, row])).values()]
  const allReplies = [...(pinned ? [pinned] : []), ...roots, ...children]
  const likedIds = viewer && allReplies.length
    ? new Set((await prisma.replyLike.findMany({ where: { userId: viewer.id, replyId: { in: allReplies.map((reply) => reply.id) } }, select: { replyId: true } })).map((like) => like.replyId))
    : new Set<string>()
  const voiceByReply=await voiceMetadataForVisibleReplies(prisma,postId,allReplies.map(row=>row.id),viewer?.id)
  const childrenByParent = new Map<string, ReplyRecord[]>()
  for (const child of children) {
    const list = childrenByParent.get(child.parentId || '') || []
    list.push(child)
    childrenByParent.set(child.parentId || '', list)
  }
  const serializeFocusedBranch = (reply: ReplyRecord, ancestors: ReadonlySet<string>): SerializedReplyTree => {
    const serialized = serializeReply(reply, likedIds, voiceByReply.get(reply.id))
    const nextAncestors = new Set([...ancestors, reply.id])
    const descendants = (childrenByParent.get(reply.id) || []).filter(child => !nextAncestors.has(child.id))
    return descendants.length && nextAncestors.size < 12
      ? { ...serialized, replies: descendants.map(child => serializeFocusedBranch(child, nextAncestors)) }
      : serialized
  }
  const topicSubmissions = topicActivity && allReplies.length
    ? await prisma.topicActivitySubmission.findMany({
        where: { activityId: topicActivity.id, commentId: { in: allReplies.map((reply) => reply.id) } },
        select: { id: true, userId: true, commentId: true, status: true, rejectReason: true, rewardEntryId: true, rewardSnapshot: true,
          TaskImageAssets: { select: { id: true, width: true, height: true, size: true } } },
      })
    : []
  const topicSubmissionByComment = new Map(topicSubmissions.filter((submission) => submission.commentId).map((submission) => [submission.commentId!, submission]))
  const tasks = topicSubmissions.filter((submission) => submission.rewardEntryId)
  const taskGrants = topicActivity && tasks.length ? await prisma.topicActivityRewardGrant.findMany({
    where: { activityId: topicActivity.id, status: 'GRANTED', userId: { in: [...new Set(tasks.map((item) => item.userId))] }, rewardEntryId: { in: tasks.map((item) => item.rewardEntryId!) } },
    select: { userId: true, rewardEntryId: true },
  }) : []
  const grantedTaskKeys = new Set(taskGrants.map((grant) => `${grant.userId}:${grant.rewardEntryId}`))
  const topicParticipants = topicActivity && topicSubmissions.length
    ? await prisma.topicActivitySubmission.groupBy({ by: ['userId'], where: { activityId: topicActivity.id, userId: { in: [...new Set(topicSubmissions.map((submission) => submission.userId))] }, status: 'APPROVED', commentDeletedAt: null, Comment: { is: { parentId: null, isDeleted: false } } }, _count: { _all: true } })
    : []
  const approvedCountByUser = new Map(topicParticipants.map((participant) => [participant.userId, participant._count._all]))
  const formCounts = topicActivity && canReviewTopicActivity && topicSubmissions.length
    ? await prisma.topicActivityFormSubmission.groupBy({ by: ['userId'], where: { activityId: topicActivity.id, userId: { in: [...new Set(topicSubmissions.map((submission) => submission.userId))] } }, _count: { _all: true } })
    : []
  const formCountByUser = new Map(formCounts.map((row) => [row.userId, row._count._all]))
  const commentPolicy = topicActivity ? resolveTopicActivityCommentPolicy(topicActivity.formSchema) : null
  const currentUserEligibility = topicActivity && viewer
    ? await (async () => {
        const requiresForm = isTopicActivityFormRequired(topicActivity)
        const formSubmissions = requiresForm
          ? await prisma.topicActivityFormSubmission.findMany({ where: { activityId: topicActivity.id, userId: viewer.id }, select: { formSchemaSnapshot: true, Replies: { select: { id: true, content: true, ImageAssets: { select: { id: true } } } } } })
          : []
        const hasFormSubmission = formSubmissions.length > 0
        const hasAdminReply = formSubmissions.some((submission) => hasTopicActivityAdminReplyUnlock(submission.formSchemaSnapshot) || submission.Replies.some((reply) => Boolean(reply.content?.trim()) || reply.ImageAssets.length > 0))
        const hasUsedSingleComment = commentPolicy?.commentLimit === 'SINGLE'
          ? Boolean(await prisma.topicActivitySubmission.findFirst({ where: { activityId: topicActivity.id, userId: viewer.id }, select: { id: true } }))
          : false
        const lifecycle = topicActivity.status === 'CANCELLED'
          ? 'CANCELLED' as const
          : topicActivity.status !== 'PUBLISHED' || (topicActivity.startsAt && topicActivity.startsAt > new Date())
            ? 'NOT_STARTED' as const
          : topicActivity.endsAt && topicActivity.endsAt < new Date()
            ? 'ENDED' as const
            : 'ACTIVE' as const
        return resolveTopicActivityCommentEligibility({ requiresForm, policy: commentPolicy, hasFormSubmission, hasAdminReply, hasUsedSingleComment, lifecycle })
      })()
    : null
  const serializeRoot = (reply: ReplyRecord) => {
    const serialized = serializeReply(reply, likedIds,voiceByReply.get(reply.id))
    const submission = topicSubmissionByComment.get(reply.id)
    const canViewPrivate = viewer?.id === reply.authorId || canReviewTopicActivity
    const visibleToViewer = submission && (canViewPrivate || Boolean(submission.rewardEntryId))
    return {
      ...serialized,
      ...(visibleToViewer ? { topicActivitySubmission: {
        id: submission.id, status: submission.status, rejectReason: canViewPrivate ? submission.rejectReason : null,
        alreadyCounted: (approvedCountByUser.get(submission.userId) || 0) > 0,
        ...(submission.rewardEntryId ? {
          rewardEntryId: submission.rewardEntryId, rewardSnapshotSafe: topicV2SafeRewardSnapshot(submission.rewardSnapshot), canViewPrivate,
          granted: grantedTaskKeys.has(`${submission.userId}:${submission.rewardEntryId}`),
          taskAssets: canViewPrivate ? submission.TaskImageAssets.map((asset) => ({ assetId: asset.id, width: asset.width, height: asset.height, size: asset.size,
            previewAccessUrl: `/api/activities/${topicActivity!.id}/assets/${asset.id}/preview`,
            originalDownloadUrl: `/api/activities/${topicActivity!.id}/v2/submissions/${submission.id}/assets/${asset.id}/original` })) : [],
        } : {}),
        ...(canReviewTopicActivity ? { formSubmissionCount: formCountByUser.get(submission.userId) || 0 } : {}),
      } } : {}),
      replies: (childrenByParent.get(reply.id) || []).filter(child => child.id !== reply.id).map(child => serializeFocusedBranch(child, new Set([reply.id]))),
    }
  }

  return NextResponse.json({
    replies: roots.map(serializeRoot),
    pinned: pinned ? serializeRoot(pinned) : null,
    ...(focusId ? { focus: visibleFocus && focusRoot ? { status: 'found', id: focusId, rootId: focusRoot.id } : { status: 'unavailable' } } : {}),
    page: safePage,
    pageSize,
    total,
    totalPages,
    hasMore: safePage < totalPages,
    sort,
    direction,
    topicActivity: topicActivity ? { id: topicActivity.id, title: topicActivity.title, startsAt: topicActivity.startsAt, endsAt: topicActivity.endsAt, participationRule: topicActivity.participationRule, rewardGrantMode: topicActivity.rewardGrantMode, rewardGrantAt: topicActivity.rewardGrantAt, rewardPoints: topicActivity.rewardPoints, rewardBadgeCount: Array.isArray(topicActivity.rewardBadgeIds) ? topicActivity.rewardBadgeIds.length : 0, commentPolicy, currentUserEligibility, allowImageAttachments: topicActivity.allowImageAttachments, ...(reviewCounts ? { reviewCounts } : {}), canReview: canReviewTopicActivity } : null,
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie, Authorization' } })
}

export async function POST(request: Request, { params }: Params) {
  const guard = await requireRequestUser(request)
  if (!guard.user) return guard.response
  const user = guard.user
  const isActivityAdmin = isAdminRole(user.role) || await hasAdminPermission(user, 'activity_manage')
  const limited = await enforceApiRateLimit(request, user.id, {
    endpoint: '/api/posts/replies',
    ip: { limit: 120, windowSeconds: 10 * 60 },
    user: { limit: 20, windowSeconds: 10 * 60 },
  }, '评论过于频繁，请稍后再试')
  if (limited) return limited

  const { postId } = await params
  if(/^multipart\/form-data\s*(?:;|$)/i.test(request.headers.get('content-type')||'')){
    const origin=rejectInvalidRequestOrigin(request);if(origin)return origin
    // Topic activity images have separate eligibility/private submission rules.
    if(await prisma.activity.findFirst({where:{activityPostId:postId,type:'TOPIC_ACTIVITY'},select:{id:true}}))return NextResponse.json({code:'DYNAMIC_UPLOAD_SCOPE_UNAVAILABLE'},{status:403})
    const target=await prisma.post.findFirst({where:{...publicPostWhere(),id:postId,isLocked:false,Board:{isActive:true}},select:{id:true}})
    if(!target)return NextResponse.json({code:'NOT_FOUND'},{status:404})
    return uploadScopedContentGif(request,user,{kind:'reply',ownerId:user.id,postId:target.id})
  }
  const body = await request.json().catch(() => null)
  if(!validateScopedDynamicReferences(body,{kind:'reply',ownerId:user.id,postId}))return NextResponse.json({code:'DYNAMIC_MEDIA_SCOPE_INVALID',message:'动态图片不属于当前帖子或账号，请重新上传'},{status:400})
  const rawVoiceId=body?.voiceResourceId
  const voiceResourceId=isVoiceIdentifier(rawVoiceId)?rawVoiceId:null
  if(rawVoiceId!=null&&!voiceResourceId)return NextResponse.json({code:'VOICE_RESOURCE_INVALID'},{status:400})
  if(voiceResourceId){const origin=rejectInvalidRequestOrigin(request);if(origin)return origin;if(process.env.VOICE_COMMENT_RUNTIME_ENABLED!=='1')return NextResponse.json({code:'VOICE_COMMENT_DISABLED'},{status:404})}
  const stickerId = body?.stickerId ? String(body.stickerId).trim() : ''
  if (stickerId && !(await isStickerVisible(stickerId, user.id))) return NextResponse.json({ message: '该表情不可用或已被隐藏' }, { status: 400 })

  const textLength = getReplyLengthMetrics(body?.content)
  if (textLength.exceededBy > 0) return NextResponse.json({ ok: false, ...replyTooLongPayload(textLength) }, { status: 400 })
  const textContent = textLength.content
  const imageUrls = parseContentImageUrls(body?.imageUrls)
  if(voiceResourceId&&(imageUrls.length||stickerId||textContent.includes('[[content-image:')))return NextResponse.json({code:'VOICE_COMMENT_VARIANT_DISABLED'},{status:400})
  const content = appendContentImages(textContent, imageUrls)
  if ((await checkBannedWords(content)).blocked) return NextResponse.json({ error: CONTENT_CONTAINS_BANNED_WORD, message: BANNED_WORD_MESSAGE }, { status: 400 })
  const parentId = sanitizeText(body?.parentId, 80)
  const parsedMentions = parseMentions(body?.mentions, textContent, user.id)
  if ('error' in parsedMentions) return NextResponse.json({ message: parsedMentions.error }, { status: 400 })
  const requestedMentions = parsedMentions.mentions
  const minimumError = replyMinimumContentError(textContent, imageUrls.length, Boolean(stickerId))
  if (minimumError&&!voiceResourceId) return NextResponse.json({ message: minimumError, errors: { content: '回复太短了' } }, { status: 400 })

  // Read the canonical Activity before the public-post filter so a cancelled
  // activity returns its controlled lifecycle code instead of an ambiguous
  // ordinary 404. The transaction below re-reads it under an Activity lock.
  const topicActivityCandidate = await prisma.activity.findFirst({
    where: { activityPostId: postId, type: 'TOPIC_ACTIVITY' },
    select: { id: true, status: true },
  })
  if (topicActivityCandidate?.status === 'CANCELLED') return NextResponse.json({ code: 'ACTIVITY_CANCELLED', message: '活动已取消，不能发表活动评论' }, { status: 409 })

  const post = await prisma.post.findFirst({
    where: { ...publicPostWhere(), id: postId, isLocked: false, Board: { isActive: true } },
    select: { id: true, authorId: true },
  })
  if (!post) return NextResponse.json({ message: '帖子不存在或当前不允许回复' }, { status: 404 })

  const mentionIds = requestedMentions.map((item) => item.userId)
  const [friendships, blockedUsers] = mentionIds.length ? await Promise.all([
    prisma.friendship.findMany({
      where: {
        OR: [
          { userAId: user.id, userBId: { in: mentionIds }, User_Friendship_userBIdToUser: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } } },
          { userBId: user.id, userAId: { in: mentionIds }, User_Friendship_userAIdToUser: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } } },
        ],
      },
      select: {
        userAId: true,
        userBId: true,
        User_Friendship_userAIdToUser: { select: { id: true, uid: true, nickname: true, Profile: { select: { displayName: true } } } },
        User_Friendship_userBIdToUser: { select: { id: true, uid: true, nickname: true, Profile: { select: { displayName: true } } } },
      },
    }),
    prisma.block.findMany({ where: { OR: [{ blockerId: user.id, blockedId: { in: mentionIds } }, { blockedId: user.id, blockerId: { in: mentionIds } }] }, select: { blockerId: true, blockedId: true } }),
  ]) : [[], []]
  const mentionedFriends = friendships.map((row) => row.userAId === user.id ? row.User_Friendship_userBIdToUser : row.User_Friendship_userAIdToUser)
  const allowedMentionIds = new Set(mentionedFriends.map((item) => item.id))
  if (blockedUsers.length || mentionIds.some((id) => !allowedMentionIds.has(id))) return NextResponse.json({ message: '只能提及当前有效好友' }, { status: 403 })

  let parentReply: { id: string; authorId: string; parentId: string | null; author: { nickname: string; profile: { displayName: string | null } | null } } | null = null
  if (parentId) {
    const parentRow = await prisma.reply.findFirst({
      where: { id: parentId, postId, isDeleted: false },
      select: { id: true, authorId: true, parentId: true, User: { select: { nickname: true, usernameModerationStatus: true, nicknameModerationStatus: true, Profile: { select: { displayName: true, displayNameModerationStatus: true } } } } },
    })
    parentReply = parentRow ? { id: parentRow.id, authorId: parentRow.authorId, parentId: parentRow.parentId, author: { nickname: getPublicUserDisplayName(parentRow.User), profile: parentRow.User.Profile } } : null
    if (!parentReply) return NextResponse.json({ message: '不能回复不存在或已删除的评论' }, { status: 409 })
  }

  const replyRecipientId = parentReply?.authorId || post.authorId
  const now = new Date()
  const reply = await prisma.$transaction(async (tx) => {
    // Activity edits/cancellation lock Activity before touching its post. Use
    // the same order here, then lock Post and User before evaluating a gate.
    let lockedTopicActivity: {
      id: string
      type: 'TOPIC_ACTIVITY' | string
      status: string
      activityPostId: string | null
      startsAt: Date | null
      endsAt: Date | null
      participationMode: 'COMMENT' | 'FORM' | 'BOTH'
      formSchema: Prisma.JsonValue | null
      allowImageAttachments: boolean
      topicProgram: Prisma.JsonValue | null
    } | null = null
    if (topicActivityCandidate) {
      await tx.$queryRaw`SELECT \`id\` FROM \`Activity\` WHERE \`id\` = ${topicActivityCandidate.id} FOR UPDATE`
      lockedTopicActivity = await tx.activity.findUnique({
        where: { id: topicActivityCandidate.id },
        select: { id: true, type: true, status: true, activityPostId: true, startsAt: true, endsAt: true, participationMode: true, formSchema: true, allowImageAttachments: true, topicProgram: true },
      })
    }
    await tx.$queryRaw`SELECT \`id\` FROM \`Post\` WHERE \`id\` = ${postId} FOR UPDATE`
    if (lockedTopicActivity?.status === 'CANCELLED') return { gateError: 'ACTIVITY_CANCELLED' as const }
    const program = readTopicActivityV2Program(lockedTopicActivity?.topicProgram)
    if (program?.enabled && !program.discussionEnabled) return { gateError: 'ACTIVITY_DISCUSSION_DISABLED' as const }
    const currentPost = await tx.post.findFirst({ where: { ...publicPostWhere(), id: postId, isLocked: false, Board: { isActive: true } }, select: { id: true, authorId: true } })
    if (!currentPost) return { unavailable: true as const }
    // Re-read under the Activity lock; applies to roots and replies on its
    // canonical post, independently of any IMAGE fields in the form schema.
    if (lockedTopicActivity && lockedTopicActivity.allowImageAttachments === false && (imageUrls.length > 0 || textContent.includes('[[content-image:'))) {
      return { attachmentsDisabled: true as const }
    }
    for (const userId of [...new Set([user.id, post.authorId])].sort()) await tx.$queryRaw`SELECT \`id\` FROM \`User\` WHERE \`id\` = ${userId} FOR UPDATE`
    await tx.user.findFirstOrThrow({ where: { id: user.id, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } }, select: { id: true } })
    if (!parentId && lockedTopicActivity?.type === 'TOPIC_ACTIVITY' && lockedTopicActivity.activityPostId === currentPost.id) {
      const eligibility = await resolveTopicActivityCommentEligibilityInTransaction(tx, { activity: lockedTopicActivity, userId: user.id, now })
      if (!eligibility.canComment) return { gateError: topicActivityCommentGateErrorCode(eligibility.blockReason)! as string }
    }
    // Form/submission roots have their own eligibility and evidence schema.
    if(voiceResourceId&&!parentId&&lockedTopicActivity)throw new VoiceResourceError('VOICE_TOPIC_SUBMISSION_UNSUPPORTED',403)
    const prepared=voiceResourceId?await prepareVoiceAttachment(tx,{ownerId:user.id,postId,resourceId:voiceResourceId,parentId:parentId||null,text:textContent,mentions:requestedMentions},now):null
    if(prepared&&'replayedReplyId' in prepared){const replay=await tx.reply.findUniqueOrThrow({where:{id:prepared.replayedReplyId},select:replySelect});return {voiceReplay:serializeReply(replay,new Set()),voice:prepared.voice}}
    if(!voiceResourceId){
      const duplicateReply = await tx.reply.findFirst({ where: { postId, authorId: user.id, parentId: parentId || null, content, stickerId: stickerId || null, isDeleted: false, ...(process.env.VOICE_COMMENT_RUNTIME_ENABLED==='1'?{VoiceCommentResource:null}:{}), createdAt: { gte: new Date(Date.now() - 8_000) } }, select: { id: true } })
      if (duplicateReply) return { duplicateReplyId: duplicateReply.id }
    }
    await assertStickerUsableInWrite(tx, user.id, stickerId)
    const floorNumber = parentId ? null : await allocatePostCommentFloor(tx, postId)
    const createdReply = await tx.reply.create({
      data: { postId, authorId: user.id, content, stickerId: stickerId || null, parentId: parentId || null, floorNumber },
      include: { User: { select: { id: true, uid: true, nickname: true, usernameModerationStatus: true, nicknameModerationStatus: true, nicknameViolationDisplay: true, level: true, avatarUrl: true, Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true } } }, }, sticker: { select: historicalStickerSelect } },
    })
    if(prepared&&'resourceId' in prepared)await attachPreparedVoice(tx,prepared,createdReply.id,now)
    const topicSubmission = !parentId
      ? await createTopicSubmissionForCommentInTransaction(tx, { postId, commentId: createdReply.id, userId: user.id, isAdmin: isActivityAdmin, now })
      : null
    if (requestedMentions.length) await tx.replyMention.createMany({ data: requestedMentions.map((mention) => ({ replyId: createdReply.id, mentionerId: user.id, mentionedUserId: mention.userId, startIndex: mention.startIndex, endIndex: mention.endIndex, displayText: mention.displayText })) })
    await tx.post.update({ where: { id: postId }, data: { replyCount: { increment: 1 } }, select: { id: true } })
    await tx.friendActivity.create({ data: { actorId: user.id, type: 'COMMENT', content: stickerId ? '[表情]' : textContent, targetUrl: `/posts/${postId}?focus=${createdReply.id}` } })
    const communityReward = await awardCommunityCommentRewards(tx, { commentId: createdReply.id, postId, commenterId: user.id, postAuthorId: post.authorId, now })
    await completeTask(tx, { userId: user.id, taskCode: 'DAILY_COMMENT', periodKey: getShanghaiDateKey(now), sourceEventId: createdReply.id, now })
    const weeklyMilestones = await resolveAndGrantWeeklyMilestonesInTransaction(tx, user.id, now)
    if (user.id !== post.authorId) {
      await completeTask(tx, { userId: user.id, taskCode: 'FIRST_COMMENT', periodKey: 'ALL', sourceEventId: createdReply.id })
      await completeTask(tx, { userId: post.authorId, taskCode: 'FIRST_RECEIVED_COMMENT', periodKey: 'ALL', sourceEventId: createdReply.id })
    }
    return { createdReply, topicSubmission, floorNumber, voice:prepared?.voice??null, rewardPoints: communityReward.commenterRewardPoints, weeklyMilestoneRewards: weeklyMilestones.rewards, points: weeklyMilestones.balance, notificationRecipientIds: [...requestedMentions.map((mention) => mention.userId), ...(replyRecipientId !== user.id && !allowedMentionIds.has(replyRecipientId) ? [replyRecipientId] : [])] }
  }, { ...(voiceResourceId ? { isolationLevel: 'ReadCommitted' as const } : {}), timeout: 15_000, maxWait: 5_000 }).catch((error: unknown) => {
    if(error instanceof VoiceResourceError||error instanceof VoicePermissionError||error instanceof ChameleonError)return {voiceError:error.code,voiceStatus:error.status}
    if (isStickerSendUnavailable(error)) return { stickerUnavailable: true as const }
    throw error
  })

  if('voiceError' in reply)return NextResponse.json({code:reply.voiceError},{status:reply.voiceStatus})
  if('voiceReplay' in reply)return NextResponse.json({success:true,replayed:true,reply:{...reply.voiceReplay,voice:reply.voice},rewardPoints:0,weeklyMilestoneRewards:[]},{status:200})
  if ('stickerUnavailable' in reply) return NextResponse.json({ code: 'STICKER_UNAVAILABLE', message: '该表情已不可发送，请刷新表情列表。' }, { status: 409 })
  if ('gateError' in reply) {
    const messages: Record<string, string> = {
      FORM_REQUIRED_BEFORE_COMMENT: '请先填写活动表单后再发表评论',
      ADMIN_REPLY_REQUIRED: '表单已提交，等待管理员回复后即可发表评论',
      TOPIC_ACTIVITY_COMMENT_LIMIT_REACHED: '本活动每位用户仅可发表一次参与评论',
      ACTIVITY_DISCUSSION_DISABLED: '本活动未开放普通讨论，请通过活动任务入口参与',
      ACTIVITY_ENDED: '活动已结束，不能发表活动评论',
      ACTIVITY_CANCELLED: '活动已取消，不能发表活动评论',
      ACTIVITY_NOT_STARTED: '活动尚未开放，暂不能发表评论',
    }
    const gateCode = reply.gateError || 'ACTIVITY_NOT_STARTED'
    return NextResponse.json({ code: gateCode, message: messages[gateCode] || '当前暂不能发表评论' }, { status: 409 })
  }
  if ('unavailable' in reply) return NextResponse.json({ message: '帖子不存在或当前不允许回复' }, { status: 404 })
  if ('attachmentsDisabled' in reply) return NextResponse.json({ code: 'TOPIC_COMMENT_ATTACHMENTS_DISABLED', message: '该活动不允许评论图片附件' }, { status: 403 })
  if ('duplicateReplyId' in reply) return NextResponse.json({ message: '相同回复正在处理中，请勿重复提交', replyId: reply.duplicateReplyId }, { status: 409 })

  const { createdReply, topicSubmission, floorNumber, rewardPoints, weeklyMilestoneRewards, points } = reply
  if (rewardPoints > 0) {
    const { triggerOfficialAvatarFrames } = await import('@/lib/official-frame-event')
    await triggerOfficialAvatarFrames(user.id, 'COMMENT')
  }
  // The comment transaction has committed. Region resolution and attribution
  // are best-effort secondary work and cannot change the comment result.
  const ipLocation = await resolveIpLocation(request).catch(() => null)
  const ipRegion = ipLocation ? await updateUserIpRegion(user.id, ipLocation) : null
  if (ipRegion) {
    await prisma.reply.updateMany({ where: { id: createdReply.id }, data: { ipRegion } }).catch(() => undefined)
  }

  const notificationData = [
    ...requestedMentions.map((mention) => ({ recipientId: mention.userId, actorId: user.id, type: 'REPLY' as const, title: `${user.nickname}在回复中提到了你`, content: `${user.nickname}在回复中提到了你`, link: `/posts/${postId}?focus=${createdReply.id}`, key: `reply-mention:${createdReply.id}:${mention.userId}` })),
    ...(replyRecipientId !== user.id && !allowedMentionIds.has(replyRecipientId) ? [{ recipientId: replyRecipientId, actorId: user.id, type: 'REPLY' as const, title: parentReply ? '有人回复了你的评论' : '你的帖子有新回复', content: parentReply ? `${user.nickname} 回复了你的评论` : `${user.nickname} 回复了你的帖子`, link: `/posts/${postId}?focus=${createdReply.id}` }] : []),
  ]
  if (notificationData.length) await safeNotificationWrite(() => createManyNotifications({ data: notificationData, skipDuplicates: true }), { operation: 'post-reply-notifications', userId: user.id, notificationType: 'REPLY' })
  emitRealtimeMany(reply.notificationRecipientIds, 'notification')
  const { User: replyAuthor, sticker: replySticker, ...serializedReply } = createdReply
  const mentionUserById = new Map(mentionedFriends.map((friend) => [friend.id, friend]))
  if (stickerId) await recordStickerUsage(user.id, stickerId)

  return NextResponse.json({
    success: true,
    reply: {
      ...serializedReply,
      content: publicContentImageMarkers(serializedReply.content),
      floorNumber,
      stickerId: createdReply.stickerId || null,
      stickerUrl: publicImageUrl(historicalStickerUrl(replySticker)),
      createdAt: serializedReply.createdAt.toISOString(),
      updatedAt: serializedReply.updatedAt.toISOString(),
      author: { ...replyAuthor, nickname: getPublicUserDisplayName(replyAuthor), avatarUrl: publicImageUrl(replyAuthor.avatarUrl), profile: replyAuthor.Profile ? { ...replyAuthor.Profile, avatarUrl: publicImageUrl(replyAuthor.Profile.avatarUrl) } : null, Profile: undefined },
      mentions: requestedMentions.flatMap((mention) => {
        const friend = mentionUserById.get(mention.userId)
        if (!friend) return []
        return [{ id: `${createdReply.id}:${friend.id}`, startIndex: mention.startIndex, endIndex: mention.endIndex, user: { id: friend.id, uid: friend.uid, name: getPublicUserDisplayName(friend) } }]
      }),
      ...(topicSubmission ? { topicActivitySubmission: topicSubmission } : {}),
      ...(reply.voice?{voice:reply.voice}:{}),
    },
    rewardPoints,
    weeklyMilestoneRewards,
    points,
  }, { status: 201 })
}
