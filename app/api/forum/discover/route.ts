import { postVideoSourcesFromCover } from '@/lib/web-post-video-references'
import { resolvePostMediaCover } from '@/lib/post-media-cover'
import { withWebVideoCoverDurations } from '@/lib/web-post-video-forum'
import { historicalStickerSelect, historicalStickerUrl } from '@/lib/sticker-pack-history'
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import type { Prisma } from '@prisma/client'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { isConfiguredForumBoardId, mergeForumBoardSummaries, normalizeForumBoards, withForumBoardDisplayName } from '@/lib/boards'
import { contentImageSrc, splitContentImages } from '@/lib/content-images'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { getMutualFriendIds } from '@/lib/relation'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { publicImageUrl } from '@/lib/images'
import { livePhotoIdFromUrl } from '@/lib/live-photo-markers'
import {
  parseForumDiscoveryLimit,
  parseForumDiscoveryMode,
  stableRecommendationWeight,
  normalizeDiscoveryIds,
  selectRecommendationRows,
  FORUM_DISCOVERY_RECENT_RECOMMENDATION_LIMIT,
  FORUM_DISCOVERY_SEEN_LIMIT,
  FORUM_RECOMMENDATION_KEYSET,
  type ForumDiscoveryMode,
} from '@/lib/forum-discovery'
import { prisma } from '@/lib/prisma'
import { hasEmbeddedTextCoverMedia } from '@/lib/text-post-artistic-cover'
import { buildPublicPostWhere as publicPostWhere } from '@/lib/post-moderation'
import { resolveRequestAuth, sanitizeText } from '@/lib/security'
import { publicModerationText } from '@/lib/content-moderation'
import { postContentPlainText, summarizePlainText } from '@/lib/share-metadata'
import { getTrendingTopics } from '@/lib/topic-service'
import { expireTopicActivityPins } from '@/lib/topic-activity'
import { visibleMemoirActivities } from '@/lib/annual-memoir-entry'

export const dynamic = 'force-dynamic'

const DISCOVERY_CANDIDATE_POOL = 120
const DISCOVERY_MAX_RECOMMEND_WINDOWS = 4
const DISCOVERY_FRESH_WINDOW_HOURS = 24
const DISCOVERY_RECENT_WINDOW_HOURS = 72

type DiscoveryFeedSeed = {
  value: string
  startedAt: Date
}

type RecommendationCursor = {
  page: number
  pinOffset: number
  keyset?: boolean
  anchor?: { date: Date; id: string } | null
}

type HotCursor = {
  isPinned: boolean
  activityPinned: boolean
  likeCount: number
  replyCount: number
  date: Date
  id: string
}

function createFeedSeed() {
  return `${Date.now().toString(36)}.${randomUUID()}`
}

function parseFeedSeed(value: unknown): DiscoveryFeedSeed | null {
  if (typeof value !== 'string' || !value || value.length > 160) return null
  const [timestampPart, randomPart] = value.split('.', 2)
  if (!timestampPart || !randomPart || randomPart.length > 100) return null
  const timestamp = Number.parseInt(timestampPart, 36)
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return null
  const now = Date.now()
  if (timestamp > now + 5 * 60 * 1000) return null
  return { value, startedAt: new Date(Math.min(timestamp, now)) }
}

function buildRecommendationCursor(seed: string, page: number, pinOffset: number) {
  return `r|${seed}|${page}|${pinOffset}`
}

function parseRecommendationCursor(value: unknown, seed: DiscoveryFeedSeed): RecommendationCursor | null {
  if (value === undefined || value === null || value === '') return { page: 0, pinOffset: 0 }
  if (typeof value !== 'string') return null
  const parts = value.split('|')
  const [prefix, cursorSeed, pageValue, pinOffsetValue, anchorTime, anchorId] = parts
  if ((prefix !== 'r' && prefix !== 'r2') || cursorSeed !== seed.value || !pageValue) return null
  if (prefix === 'r2') {
    if (parts.length !== 6 || !/^\d+$/.test(pageValue) || !/^\d+$/.test(pinOffsetValue || '')) return null
    const page = Number(pageValue)
    const pinOffset = Number(pinOffsetValue)
    if (!Number.isSafeInteger(page) || page > 10000 || !Number.isSafeInteger(pinOffset) || pinOffset > 100_000) return null
    if (!anchorTime && !anchorId) return { page, pinOffset, keyset: true, anchor: null }
    if (!/^\d+$/.test(anchorTime || '') || !anchorId || anchorId.length > 80) return null
    const timestamp = Number(anchorTime)
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > seed.startedAt.getTime()) return null
    return { page, pinOffset, keyset: true, anchor: { date: new Date(timestamp), id: anchorId } }
  }
  const page = Number.parseInt(pageValue, 10)
  if (!Number.isSafeInteger(page) || page < 0 || page > 10000) return null
  const pinOffset = pinOffsetValue === undefined ? 0 : Number.parseInt(pinOffsetValue, 10)
  if (!Number.isSafeInteger(pinOffset) || pinOffset < 0 || pinOffset > 100_000) return null
  return { page, pinOffset }
}

const recommendationCandidateSelect = {
  id: true, authorId: true, createdAt: true, likeCount: true, replyCount: true,
  viewCount: true, isRecommended: true, isPinned: true, activityPinned: true,
} satisfies Prisma.PostSelect
type RecommendationCandidate = Prisma.PostGetPayload<{ select: typeof recommendationCandidateSelect }>

function recommendationScore(row: RecommendationCandidate, seed: DiscoveryFeedSeed) {
  const ageHours = Math.max(0, (seed.startedAt.getTime() - row.createdAt.getTime()) / (60 * 60 * 1000))
  const freshnessScore = ageHours <= 6
    ? 82
    : ageHours <= DISCOVERY_FRESH_WINDOW_HOURS
      ? 62
      : ageHours <= DISCOVERY_RECENT_WINDOW_HOURS
        ? 40
        : ageHours <= 168
          ? 20
          : 8
  const qualityScore = Math.log1p(row.likeCount) * 4
    + Math.log1p(row.replyCount) * 5
    + Math.log1p(row.viewCount) * 0.5
    + (row.isRecommended ? 10 : 0)
  const explorationScore = stableRecommendationWeight(seed.value, row.id) * 18
  return freshnessScore + qualityScore + explorationScore
}

function parseCursor(value: unknown) {
  if (typeof value !== 'string' || !value) return null
  const parts = value.split('|')
  if (parts.length === 5 && parts[0] === 'p') {
    const date = new Date(parts[3])
    if ((parts[1] !== '0' && parts[1] !== '1') || (parts[2] !== '0' && parts[2] !== '1') || !parts[4] || Number.isNaN(date.getTime())) return null
    return { date, id: parts[4].slice(0, 80), isPinned: parts[1] === '1', activityPinned: parts[2] === '1' }
  }
  const hasLegacyPinAwareFields = parts.length >= 4
  const hasPinAwareFields = parts.length >= 3 && (parts[0] === '0' || parts[0] === '1')
  const dateValue = hasLegacyPinAwareFields ? parts[2] : hasPinAwareFields ? parts[1] : parts[0]
  const id = hasLegacyPinAwareFields ? parts[3] : hasPinAwareFields ? parts[2] : parts[1]
  if (!dateValue || !id) return null
  const date = new Date(dateValue)
  return Number.isNaN(date.getTime()) ? null : {
    date,
    id: id.slice(0, 80),
    isPinned: hasLegacyPinAwareFields || hasPinAwareFields ? parts[0] === '1' : undefined,
    activityPinned: false,
  }
}

function buildCursor(row: Pick<DiscoveryRow, 'isPinned' | 'activityPinned' | 'createdAt' | 'id'>) {
  return `p|${row.isPinned ? '1' : '0'}|${row.activityPinned ? '1' : '0'}|${row.createdAt.toISOString()}|${row.id}`
}

function parseFriendCursor(value: unknown) {
  if (typeof value !== 'string') return null
  const [prefix, timestamp, id, ...extra] = value.split('|')
  if (prefix !== 'f' || !timestamp || !id || id.length > 80 || extra.length) return null
  const date = new Date(timestamp)
  return Number.isNaN(date.getTime()) ? null : { date, id }
}

function parseHotCursor(value: unknown): HotCursor | null {
  if (typeof value !== 'string' || !value) return null
  const parts = value.split('|')
  const isActivityPinFormat = parts.length === 7
  const isCurrentFormat = parts.length === 6
  const [prefix, pinnedValue, activityPinnedValue, likeValue, replyValue, dateValue, id] = isActivityPinFormat
    ? parts
    : isCurrentFormat
      ? [parts[0], parts[1], '0', parts[2], parts[3], parts[4], parts[5]]
      : [parts[0], '0', '0', parts[1], parts[2], parts[3], parts[4]]
  const likeCount = Number.parseInt(likeValue || '', 10)
  const replyCount = Number.parseInt(replyValue || '', 10)
  const date = new Date(dateValue || '')
  if (prefix !== 'h' || !Number.isSafeInteger(likeCount) || likeCount < 0 || !Number.isSafeInteger(replyCount) || replyCount < 0) return null
  if (Number.isNaN(date.getTime()) || !id || id.length > 80) return null
  if (pinnedValue !== '0' && pinnedValue !== '1') return null
  if (activityPinnedValue !== '0' && activityPinnedValue !== '1') return null
  return { isPinned: pinnedValue === '1', activityPinned: activityPinnedValue === '1', likeCount, replyCount, date, id }
}

function buildHotCursor(row: Pick<DiscoveryRow, 'isPinned' | 'activityPinned' | 'likeCount' | 'replyCount' | 'createdAt' | 'id'>) {
  return `h|${row.isPinned ? '1' : '0'}|${row.activityPinned ? '1' : '0'}|${row.likeCount}|${row.replyCount}|${row.createdAt.toISOString()}|${row.id}`
}

function isGifUrl(value: string | null | undefined) {
  return typeof value === 'string' && /\.gif(?:[?#]|$)/i.test(value)
}

function serializePost(row: DiscoveryRow) {
  const contentImages = splitContentImages(row.content).images
  const imageMedia = row.PostMedia.find((item) => item.type === 'IMAGE' || item.type === 'LIVE_PHOTO')
  const activityCover = row.TopicActivity?.type === 'TOPIC_ACTIVITY' && row.TopicActivity.coverUrl ? publicImageUrl(row.TopicActivity.coverUrl) || row.TopicActivity.coverUrl : null
  const inlineCover = contentImages[0] ? contentImageSrc(contentImages[0]) : null
  const videoWithPoster = row.PostMedia.find(item => item.type === 'VIDEO' && item.thumbnail)
  const inlineMedia = inlineCover ? row.PostMedia.find(item => (item.type === 'IMAGE' || item.type === 'LIVE_PHOTO')
    && (item.url === inlineCover || (publicImageUrl(inlineCover) && publicImageUrl(item.url) === publicImageUrl(inlineCover)))) : undefined
  const webVideoMedia = row.PostMedia.find(item => item.type === 'IMAGE' && postVideoSourcesFromCover(item.url))
  const coverMedia = activityCover ? undefined : webVideoMedia ?? (inlineCover ? inlineMedia : imageMedia || videoWithPoster)
  const resolvedCover = coverMedia ? resolvePostMediaCover(coverMedia) : null
  const coverSource = activityCover || (webVideoMedia ? resolvedCover?.coverUrl : inlineCover ? resolvedCover?.coverUrl || inlineCover : resolvedCover?.coverUrl)
    || historicalStickerUrl(row.sticker) || null
  const liveId = coverMedia?.type === 'LIVE_PHOTO' ? livePhotoIdFromUrl(coverMedia.url) : null
  const cover = coverSource ? {
    url: postVideoSourcesFromCover(coverSource) ? coverSource : publicImageVariantUrl(coverSource, 'card') || coverSource,
    width: coverMedia?.width || null,
    height: coverMedia?.height || null,
    candidates: resolvedCover?.coverCandidates?.length ? resolvedCover.coverCandidates : undefined,
    mediaType: resolvedCover?.mediaType ?? (postVideoSourcesFromCover(coverSource) ? 'VIDEO' as const : 'IMAGE'),
    videoUrl: liveId ? '/api/media/live-photo/' + liveId + '/video' : null,
  } : null
  const media = row.PostMedia.map((item) => ({
    id: item.id,
    type: item.type,
    url: publicImageUrl(item.url) || item.url,
    thumbnail: item.thumbnail ? publicImageVariantUrl(item.thumbnail, 'card') || item.thumbnail : null,
    width: item.width,
    height: item.height,
    sortOrder: item.sortOrder,
    videoUrl: livePhotoIdFromUrl(item.url) ? `/api/media/live-photo/${livePhotoIdFromUrl(item.url)}/video` : null,
  }))
  const sticker = row.sticker && historicalStickerUrl(row.sticker) ? {
    url: publicImageUrl(row.sticker.url) || row.sticker.url,
    type: row.sticker.type,
  } : null
  const mediaSummary = { imageCount: 0, gifCount: 0, videoCount: 0 }
  const seenMediaUrls = new Set<string>()
  const addMediaSummary = (type: 'image' | 'gif' | 'video', url: string | null | undefined) => {
    if (url && seenMediaUrls.has(url)) return
    if (url) seenMediaUrls.add(url)
    mediaSummary[`${type}Count`] += 1
  }
  contentImages.forEach((url) => addMediaSummary(isGifUrl(url) ? 'gif' : 'image', url))
  media.forEach((item) => addMediaSummary(item.type === 'VIDEO' || postVideoSourcesFromCover(item.url) ? 'video' : isGifUrl(item.url) ? 'gif' : 'image', item.url))
  if (sticker) addMediaSummary(sticker.type === 'GIF' || isGifUrl(sticker.url) ? 'gif' : 'image', sticker.url)
  return {
    id: row.id,
    title: publicModerationText(row.title, row.moderationStatus),
    contentPreview: publicModerationText(summarizePlainText(postContentPlainText(row.content), 220), row.moderationStatus),
    contentImages,
    ipRegion: row.ipRegion,
    viewCount: row.viewCount,
    likeCount: row.likeCount,
    favoriteCount: row.favoriteCount,
    replyCount: row.replyCount,
    isPinned: row.isPinned,
    activityPinned: row.activityPinned,
    isFeatured: row.isFeatured,
    activity: row.TopicActivity ? {
      id: row.TopicActivity.id,
      type: row.TopicActivity.type,
      title: row.TopicActivity.title,
      startsAt: row.TopicActivity.startsAt?.toISOString() || null,
      endsAt: row.TopicActivity.endsAt?.toISOString() || null,
      participationRule: row.TopicActivity.participationRule,
      rewardGrantMode: row.TopicActivity.rewardGrantMode,
      rewardGrantAt: row.TopicActivity.rewardGrantAt?.toISOString() || null,
      rewardPoints: row.TopicActivity.rewardPoints,
      rewardBadgeCount: Array.isArray(row.TopicActivity.rewardBadgeIds) ? row.TopicActivity.rewardBadgeIds.length : 0,
      coverUrl: publicImageUrl(row.TopicActivity.coverUrl) || row.TopicActivity.coverUrl,
    } : null,
    createdAt: row.createdAt.toISOString(),
    publishedAt: row.publishedAt?.toISOString() ?? null,
    isArtisticTextCover: !cover && !row.TopicActivity && !row.sticker && !media.length && !contentImages.length
      && !hasEmbeddedTextCoverMedia(row.content, row.richContent),
    updatedAt: row.updatedAt.toISOString(),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    topics: row.PostTopic.map(({ Topic }) => Topic),
    likedByMe: row.Like.length > 0,
    favoritedByMe: row.PostFavorite.length > 0,
    media,
    sticker,
    mediaSummary,
    board: withForumBoardDisplayName(row.Board),
    author: {
      id: row.User.id,
      uid: row.User.uid,
      nickname: getPublicUserDisplayName(row.User),
      displayName: getPublicUserDisplayName(row.User),
      avatarUrl: publicImageVariantUrl(row.User.Profile?.avatarUrl || row.User.avatarUrl, 'avatar-sm'),
      level: row.User.level,
    },
    cover,
  }
}

const discoverySelect = {
  id: true,
  title: true,
  moderationStatus: true,
  content: true,
  ipRegion: true,
  viewCount: true,
  likeCount: true,
  favoriteCount: true,
  replyCount: true,
  isPinned: true,
  activityPinned: true,
  isFeatured: true,
  isRecommended: true,
  createdAt: true,
  publishedAt: true,
  richContent: true,
  updatedAt: true,
  expiresAt: true,
  PostTopic: { select: { Topic: { select: { id: true, name: true } } } },
  Board: { select: { name: true, slug: true } },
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
      Profile: { select: { displayName: true, displayNameModerationStatus: true, avatarUrl: true } },
    },
  },
  Like: { select: { id: true } },
  PostFavorite: { select: { id: true } },
  PostMedia: {
    orderBy: { sortOrder: 'asc' as const },
    select: { id: true, type: true, url: true, thumbnail: true, width: true, height: true, sortOrder: true },
  },
  sticker: { select: { ...historicalStickerSelect, type: true } },
  TopicActivity: { select: { id: true, type: true, title: true, startsAt: true, endsAt: true, participationRule: true, rewardGrantMode: true, rewardGrantAt: true, rewardPoints: true, rewardBadgeIds: true, coverUrl: true, status: true, pinToPlaza: true } },
} satisfies Prisma.PostSelect

type DiscoveryRow = Prisma.PostGetPayload<{ select: typeof discoverySelect }>

function buildWhere({ boardId, boardSlug, query, excludedPostIds, excludedAuthorIds, excludeAnnouncementBoard }: {
  boardId?: string
  boardSlug?: string
  query?: string
  excludedPostIds?: string[]
  excludedAuthorIds?: string[]
  excludeAnnouncementBoard?: boolean
}): Prisma.PostWhereInput {
  return {
    AND: [
      publicPostWhere(),
      { OR: [{ TopicActivity: { is: null } }, { TopicActivity: { is: visibleMemoirActivities(new Date()) } }] },
      {
        User: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
        Board: boardSlug
          ? { isActive: true, slug: boardSlug }
          : excludeAnnouncementBoard ? { isActive: true, slug: { not: 'announcements' } } : { isActive: true },
        ...(boardId ? { boardId } : {}),
        ...(excludedPostIds?.length ? { id: { notIn: excludedPostIds } } : {}),
        ...(excludedAuthorIds?.length ? { authorId: { notIn: excludedAuthorIds } } : {}),
      },
      ...(query ? [{ OR: [{ title: { contains: query } }, { summary: { contains: query } }] }] : []),
    ],
  }
}

function hasInvalidDiscoveryIds(value: unknown, max = FORUM_DISCOVERY_SEEN_LIMIT) {
  if (value === undefined) return false
  if (!Array.isArray(value) || value.length > max) return true
  return value.some((item) => typeof item !== 'string' || !item.trim() || item.trim().length > 80)
}

export async function POST(request: Request) {
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  // Keep the persisted pin bit in sync at request time; expiry correctness must not depend on cron timing.
  await expireTopicActivityPins(new Date())
  const user = auth.user
  const rawBody = await request.json().catch(() => null)
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return NextResponse.json({ message: '请求参数无效' }, { status: 400 })
  }
  const body = rawBody as Record<string, unknown>
  const requestedMode = parseForumDiscoveryMode(body.mode)
  if (requestedMode === 'friends' && !user) return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
  const limit = parseForumDiscoveryLimit(body.limit)
  const rawBoard = body.board
  const rawQuery = body.query
  const rawCursor = body.cursor
  const rawFeedSeed = body.feedSeed
  const rawSeenPostIds = body.seenPostIds
  const rawSeenAuthorIds = body.seenAuthorIds
  const rawRecentRecommendedPostIds = body.recentRecommendedPostIds
  if (!requestedMode) return NextResponse.json({ message: 'mode 参数无效' }, { status: 400 })
  if (limit === null) return NextResponse.json({ message: 'limit 参数无效' }, { status: 400 })
  if (rawBoard !== undefined && rawBoard !== null && typeof rawBoard !== 'string') return NextResponse.json({ message: 'board 参数无效' }, { status: 400 })
  if (typeof rawBoard === 'string' && rawBoard.length > 80) return NextResponse.json({ message: 'board 参数过长' }, { status: 400 })
  if (rawQuery !== undefined && rawQuery !== null && typeof rawQuery !== 'string') return NextResponse.json({ message: 'query 参数无效' }, { status: 400 })
  if (typeof rawQuery === 'string' && rawQuery.length > 100) return NextResponse.json({ message: 'query 参数过长' }, { status: 400 })
  if (rawCursor !== undefined && rawCursor !== null && typeof rawCursor !== 'string') return NextResponse.json({ message: 'cursor 参数无效' }, { status: 400 })
  if (typeof rawCursor === 'string' && (!rawCursor || rawCursor.length > 300)) return NextResponse.json({ message: 'cursor 参数无效' }, { status: 400 })
  if (hasInvalidDiscoveryIds(rawSeenPostIds)) return NextResponse.json({ message: 'seenPostIds 参数无效' }, { status: 400 })
  if (hasInvalidDiscoveryIds(rawSeenAuthorIds)) return NextResponse.json({ message: 'seenAuthorIds 参数无效' }, { status: 400 })
  if (hasInvalidDiscoveryIds(rawRecentRecommendedPostIds, FORUM_DISCOVERY_RECENT_RECOMMENDATION_LIMIT)) return NextResponse.json({ message: 'recentRecommendedPostIds 参数无效' }, { status: 400 })
  if (typeof rawFeedSeed === 'string' && (!rawFeedSeed || rawFeedSeed.length > 160)) return NextResponse.json({ message: 'feedSeed invalid' }, { status: 400 })
  if (rawFeedSeed !== undefined && rawFeedSeed !== null && typeof rawFeedSeed !== 'string') return NextResponse.json({ message: 'feedSeed invalid' }, { status: 400 })
  const boardValue = sanitizeText(typeof rawBoard === 'string' ? rawBoard : '', 80)
  const query = sanitizeText(typeof rawQuery === 'string' ? rawQuery : '', 100)
  const seenPostIds = normalizeDiscoveryIds(body.seenPostIds)
  const seenAuthorIds = normalizeDiscoveryIds(body.seenAuthorIds)
  const recentRecommendedPostIds = normalizeDiscoveryIds(body.recentRecommendedPostIds, FORUM_DISCOVERY_RECENT_RECOMMENDATION_LIMIT)

  const boardRows = await prisma.board.findMany({
    where: { isActive: true },
    orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    take: 100,
    select: { id: true, name: true, slug: true, description: true, postCount: true },
  })
  const boards = mergeForumBoardSummaries(boardRows)
  const selectedBoard = boardValue && boardValue !== 'all'
    ? boards.find((board) => board.slug === boardValue || board.id === boardValue) || null
    : null
  const publicBoards = normalizeForumBoards(boards)
  const publicSelectedBoard = selectedBoard ? withForumBoardDisplayName(selectedBoard) : null
  if (boardValue && boardValue !== 'all' && !selectedBoard) return NextResponse.json({ message: '分区不存在' }, { status: 404 })
  const mode: ForumDiscoveryMode = requestedMode === 'friends' || (!boardValue && !query) ? requestedMode : 'latest'
  const feedSeed = mode === 'recommend'
    ? (rawFeedSeed ? parseFeedSeed(rawFeedSeed) : { value: createFeedSeed(), startedAt: new Date() })
    : null
  if (mode === 'recommend' && !feedSeed) return NextResponse.json({ message: 'feedSeed invalid' }, { status: 400 })
  const cursor = mode === 'latest' ? parseCursor(rawCursor) : null
  const friendCursor = mode === 'friends' ? parseFriendCursor(rawCursor) : null
  if (mode === 'friends' && rawCursor && !friendCursor) return NextResponse.json({ message: 'cursor invalid' }, { status: 400 })
  const hotCursor = mode === 'hot' ? parseHotCursor(rawCursor) : null
  const recommendationCursor = mode === 'recommend' && feedSeed
    ? parseRecommendationCursor(rawCursor, feedSeed)
    : null
  if (mode === 'latest' && rawCursor && !cursor) return NextResponse.json({ message: 'cursor invalid' }, { status: 400 })
  if (mode === 'hot' && rawCursor && !hotCursor) return NextResponse.json({ message: 'cursor invalid' }, { status: 400 })
  if (mode === 'recommend' && rawCursor && !recommendationCursor) return NextResponse.json({ message: 'cursor invalid' }, { status: 400 })
  const currentUserId = user?.id
  const interactionUserId = currentUserId || '__anonymous__'
  const excludeAnnouncementBoard = !boardValue && !query && (mode === 'latest' || mode === 'hot')
  const where = buildWhere({
    boardId: selectedBoard && !isConfiguredForumBoardId(selectedBoard.id) ? selectedBoard.id : undefined,
    boardSlug: selectedBoard && isConfiguredForumBoardId(selectedBoard.id) ? selectedBoard.slug : undefined,
    query,
    excludeAnnouncementBoard,
  })

  let rows: DiscoveryRow[] = []
  let hasMore = false
  let nextCursor: string | null = null

  if (mode === 'friends') {
    // Resolve friends from the authenticated user's live mutual relationships.
    // Keep all existing publication, moderation, expiry and board restrictions.
    const authorIds = currentUserId ? await getMutualFriendIds(currentUserId) : []
    if (authorIds.length) {
      const friendWhere: Prisma.PostWhereInput = { AND: [
        where,
        { authorId: { in: authorIds } },
        ...(friendCursor ? [{ OR: [
          { publishedAt: { lt: friendCursor.date } },
          { publishedAt: friendCursor.date, id: { lt: friendCursor.id } },
        ] }] : []),
      ] }
      const pageRows = await prisma.post.findMany({
        where: friendWhere,
        orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
        take: limit + 1,
        select: {
          ...discoverySelect,
          Like: { where: { userId: interactionUserId }, select: { id: true }, take: 1 },
          PostFavorite: currentUserId ? { where: { userId: currentUserId }, select: { id: true }, take: 1 } : false,
        },
      })
      hasMore = pageRows.length > limit
      rows = pageRows.slice(0, limit).map(row => ({ ...row, PostFavorite: row.PostFavorite || [] }))
      const last = rows.at(-1)
      nextCursor = last?.publishedAt ? `f|${last.publishedAt.toISOString()}|${last.id}` : null
    }
  } else if (mode === 'recommend') {
    const recommendWhere: Prisma.PostWhereInput = {
      AND: [where, { createdAt: { lte: feedSeed!.startedAt } }],
    }
    const remainingPostIds = new Set(seenPostIds)
    const remainingAuthorIds = new Set(seenAuthorIds)
    const recentPostIds = new Set(recentRecommendedPostIds)
    const useKeyset = Boolean(recommendationCursor?.keyset || body.recommendationPaging === FORUM_RECOMMENDATION_KEYSET)
    const selectedRows: RecommendationCandidate[] = []
    const candidateRows: RecommendationCandidate[] = []
    const candidateSize = Math.min(DISCOVERY_CANDIDATE_POOL, Math.max(limit * 12, 96))
    const startWindow = recommendationCursor?.page || 0
    const pinOffset = recommendationCursor?.pinOffset || 0
    const activePinWhere: Prisma.PostWhereInput = { AND: [recommendWhere, { OR: [{ isPinned: true }, { activityPinned: true }] }] }
    const pinWindow = await prisma.post.findMany({
      where: activePinWhere,
      orderBy: [{ isPinned: 'desc' }, { activityPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      skip: pinOffset,
      take: limit + 1,
      select: recommendationCandidateSelect,
    })
    const hasMoreActivityPins = pinWindow.length > limit
    // The lookahead row is not consumed. Seen pins still advance the offset.
    const rawPinRows = pinWindow.slice(0, limit)
    const nextPinOffset = pinOffset + rawPinRows.length
    const pinRows = rawPinRows.filter((row) => !remainingPostIds.has(row.id))
    const selectForPage = (candidates: RecommendationCandidate[], allowPreviouslySeenAuthors = false, allowRecentPosts = false) => {
      const ranked = [...new Map(candidates.filter(row => !row.isPinned && !row.activityPinned).map(row => [row.id, row])).values()]
        .map(row => ({ row, score: recommendationScore(row, feedSeed!) }))
        .sort((left, right) => right.score - left.score
          || right.row.createdAt.getTime() - left.row.createdAt.getTime()
          || right.row.id.localeCompare(left.row.id))
        .map(item => item.row)
      const selected = selectRecommendationRows(
        ranked.map((row) => ({ row, id: row.id, author: { id: row.authorId } })),
        remainingPostIds,
        allowPreviouslySeenAuthors ? new Set(selectedRows.map((row) => row.authorId)) : remainingAuthorIds,
        limit - selectedRows.length,
        allowRecentPosts ? new Set() : recentPostIds,
      )
      selected.rows.forEach((item) => {
        selectedRows.push(item.row)
        remainingPostIds.add(item.row.id)
        remainingAuthorIds.add(item.row.authorId)
      })
    }

    for (const row of pinRows) {
      if (remainingPostIds.has(row.id)) continue
      selectedRows.push(row)
      remainingPostIds.add(row.id)
      remainingAuthorIds.add(row.authorId)
    }

    let keysetMore = false
    // A window stays open until its eligible rows have all been returned. The
    // rolling client history only needs to cover a single (<=120-row) window.
    let anchor = recommendationCursor?.anchor ?? null
    if (useKeyset && !hasMoreActivityPins) {
      do {
        const ordinaryWhere: Prisma.PostWhereInput = {
          AND: [recommendWhere, { isPinned: false, activityPinned: false },
            ...(anchor ? [{ OR: [
              { createdAt: { lt: anchor.date } },
              { createdAt: anchor.date, id: { lt: anchor.id } },
            ] }] : []),
          ],
        }
        const batch = await prisma.post.findMany({
          where: ordinaryWhere,
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: candidateSize + 1,
          select: recommendationCandidateSelect,
        })
        const candidates = batch.slice(0, candidateSize)
        if (!candidates.length) break
        selectForPage(candidates)
        if (selectedRows.length < limit) selectForPage(candidates, true)
        if (selectedRows.length < limit) selectForPage(candidates, true, true)
        if (selectedRows.length < limit) {
          // Real windows can be dominated by one author. Keep author diversity
          // as a preference, never as a reason to strand otherwise eligible posts.
          const remaining = candidates.filter(row => !remainingPostIds.has(row.id))
            .map(row => ({ row, score: recommendationScore(row, feedSeed!) }))
            .sort((left, right) => right.score - left.score
              || right.row.createdAt.getTime() - left.row.createdAt.getTime()
              || right.row.id.localeCompare(left.row.id))
          for (const { row } of remaining.slice(0, limit - selectedRows.length)) {
            selectedRows.push(row)
            remainingPostIds.add(row.id)
            remainingAuthorIds.add(row.authorId)
          }
        }
        if (candidates.some(row => !remainingPostIds.has(row.id))) {
          keysetMore = true
          break
        }
        keysetMore = batch.length > candidateSize
        const last = candidates[candidates.length - 1]
        anchor = { date: last.createdAt, id: last.id }
        // A resumed legacy snapshot can already contain an entire window; walk
        // through it without emitting an empty continuation to the client.
      } while (keysetMore && !selectedRows.length)
    }

    if (!useKeyset) {
      for (let window = 0; !hasMoreActivityPins && window < DISCOVERY_MAX_RECOMMEND_WINDOWS && selectedRows.length < limit; window += 1) {
        const candidates = await prisma.post.findMany({
          where: recommendWhere,
          orderBy: [{ isPinned: 'desc' }, { activityPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          skip: (startWindow + window) * candidateSize,
          take: candidateSize,
          select: recommendationCandidateSelect,
        })
        candidateRows.push(...candidates)
        selectForPage(candidates)
        if (candidates.length < candidateSize) break
      }

      if (!hasMoreActivityPins && selectedRows.length < limit) selectForPage(candidateRows, true)
      if (!hasMoreActivityPins && selectedRows.length < limit) selectForPage(candidateRows, true, true)

      if (!hasMoreActivityPins && selectedRows.length === 0) {
        const fallbackCandidates = await prisma.post.findMany({
          where: { AND: [recommendWhere, { id: { notIn: [...remainingPostIds] } }] },
          orderBy: [{ isPinned: 'desc' }, { activityPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
          take: limit,
          select: recommendationCandidateSelect,
        })
        selectForPage(fallbackCandidates, true, true)
      }
    }

    const selectedIds = selectedRows.map(row => row.id)
    const [hydrated, nextRemaining] = await Promise.all([
      selectedIds.length ? prisma.post.findMany({
        where: { AND: [recommendWhere, { id: { in: selectedIds } }] },
        select: {
          ...discoverySelect,
          Like: { where: { userId: interactionUserId }, select: { id: true }, take: 1 },
          PostFavorite: currentUserId ? { where: { userId: currentUserId }, select: { id: true }, take: 1 } : false,
        },
      }) : [],
      useKeyset || hasMoreActivityPins || !selectedIds.length ? null : prisma.post.findFirst({
        where: { AND: [recommendWhere, { isPinned: false, activityPinned: false, id: { notIn: [...remainingPostIds] } }] },
        select: { id: true },
      }),
    ])
    const byId = new Map(hydrated.map(row => [row.id, row]))
    rows = selectedIds.flatMap(id => {
      const row = byId.get(id)
      return row ? [{ ...row, PostFavorite: row.PostFavorite || [] }] : []
    })
    hasMore = hasMoreActivityPins || (rows.length > 0 && (useKeyset ? keysetMore : Boolean(nextRemaining)))
    if (hasMore) {
      nextCursor = useKeyset
        ? ['r2', feedSeed!.value, startWindow + 1, nextPinOffset, anchor?.date.getTime() ?? '', anchor?.id ?? ''].join('|')
        : buildRecommendationCursor(feedSeed!.value, hasMoreActivityPins ? startWindow : startWindow + 1, nextPinOffset)
    }
  } else if (mode === 'hot') {
    const cursorConditions: Prisma.PostWhereInput[] = hotCursor
      ? [
          ...(hotCursor.isPinned ? [{ isPinned: false }] : []),
          ...(hotCursor.activityPinned ? [{ isPinned: hotCursor.isPinned, activityPinned: false }] : []),
          { isPinned: hotCursor.isPinned, activityPinned: hotCursor.activityPinned, likeCount: { lt: hotCursor.likeCount } },
          { isPinned: hotCursor.isPinned, activityPinned: hotCursor.activityPinned, likeCount: hotCursor.likeCount, replyCount: { lt: hotCursor.replyCount } },
          { isPinned: hotCursor.isPinned, activityPinned: hotCursor.activityPinned, likeCount: hotCursor.likeCount, replyCount: hotCursor.replyCount, createdAt: { lt: hotCursor.date } },
          { isPinned: hotCursor.isPinned, activityPinned: hotCursor.activityPinned, likeCount: hotCursor.likeCount, replyCount: hotCursor.replyCount, createdAt: hotCursor.date, id: { lt: hotCursor.id } },
        ]
      : []
    const hotWhere: Prisma.PostWhereInput = hotCursor
      ? { AND: [where, { OR: cursorConditions }] }
      : where
    const pageRows = await prisma.post.findMany({
      where: hotWhere,
      orderBy: [{ isPinned: 'desc' }, { activityPinned: 'desc' }, { likeCount: 'desc' }, { replyCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        ...discoverySelect,
        Like: { where: { userId: interactionUserId }, select: { id: true }, take: 1 },
        PostFavorite: currentUserId ? { where: { userId: currentUserId }, select: { id: true }, take: 1 } : false,
      },
    })
    hasMore = pageRows.length > limit
    rows = pageRows.slice(0, limit).map((row) => ({ ...row, PostFavorite: row.PostFavorite || [] }))
    const last = rows.at(-1)
    nextCursor = last ? buildHotCursor(last) : null
  } else {
    const pinAwareOrder = !query
    const cursorConditions: Prisma.PostWhereInput[] = cursor && pinAwareOrder && typeof cursor.isPinned === 'boolean'
      ? [
          ...(cursor.isPinned ? [{ isPinned: false }] : []),
          ...(cursor.activityPinned ? [{ isPinned: cursor.isPinned, activityPinned: false }] : []),
          { isPinned: cursor.isPinned, activityPinned: cursor.activityPinned, createdAt: { lt: cursor.date } },
          { isPinned: cursor.isPinned, activityPinned: cursor.activityPinned, createdAt: cursor.date, id: { lt: cursor.id } },
        ]
      : cursor
        ? [
            { createdAt: { lt: cursor.date } },
            { createdAt: cursor.date, id: { lt: cursor.id } },
          ]
        : []
    const latestWhere: Prisma.PostWhereInput = cursor
      ? { AND: [where, { OR: cursorConditions }] }
      : where
    const pageRows = await prisma.post.findMany({
      where: latestWhere,
      orderBy: pinAwareOrder
        ? [{ isPinned: 'desc' }, { activityPinned: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
        : [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        ...discoverySelect,
        Like: { where: { userId: interactionUserId }, select: { id: true }, take: 1 },
        PostFavorite: currentUserId ? { where: { userId: currentUserId }, select: { id: true }, take: 1 } : false,
      },
    })
    hasMore = pageRows.length > limit
    rows = pageRows.slice(0, limit).map((row) => ({ ...row, PostFavorite: row.PostFavorite || [] }))
    const last = rows.at(-1)
    nextCursor = last ? buildCursor(last) : null
  }

  const announcement = selectedBoard?.slug === 'announcements'
  const canCreateAnnouncement = Boolean(user && await hasAdminPermission(user, 'post_manage'))
  const trendingTopics = body.includeTopics === false ? undefined : await getTrendingTopics()
  const posts = await withWebVideoCoverDurations(rows.map(serializePost), ids => prisma.webPostVideoAsset.findMany({
    where: {id: {in: ids}, state: 'READY'},
    select: {id: true, consumedByPostId: true, durationMs: true},
  }))
  return NextResponse.json({
    posts,
    boards: publicBoards.map((board) => ({ ...board, isAnnouncement: board.slug === 'announcements' })),
    selectedBoard: publicSelectedBoard ? { ...publicSelectedBoard, isAnnouncement: announcement } : null,
    nextCursor,
    feedSeed: feedSeed?.value || null,
    hasMore,
    mode,
    ...(trendingTopics === undefined ? {} : { trendingTopics }),
    permissions: {
      canCreatePost: Boolean(user && (!announcement || canCreateAnnouncement)),
      canCreateAnnouncement,
    },
  }, { headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' } })
}
