import { NextResponse } from 'next/server'
import { withForumBoardDisplayName } from '@/lib/boards'
import { safeDb } from '@/lib/db-timeout'
import { publicContentImageMarkers, splitContentImages } from '@/lib/content-images'
import { hasEmbeddedTextCoverMedia } from '@/lib/text-post-artistic-cover'
import { publicModerationText } from '@/lib/content-moderation'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { toPublicMediaUrl } from '@/lib/media-url'
import { resolvePostMediaCover } from '@/lib/post-media-cover'
import { getProfileRecordPagination, loadProfileRecentMessagesPage, PROFILE_POST_PAGE_SIZE, PROFILE_RECORD_PAGE_SIZE } from '@/lib/profile-page'
import { getProfileRecordPreferences } from '@/lib/profile-record-preferences'
import { prisma } from '@/lib/prisma'
import { parseUidParam } from '@/lib/uid'
import { hasAdminPermission } from '@/lib/admin-permissions'
import { getEquippedBadgesForUsers } from '@/lib/badge-service'
import { resolveBadgeVisibility } from '@/lib/badge-visibility'
import { getProfileSalonPosts } from '@/lib/salon'
import { buildProfilePostWhere, buildPublicPostWhere as publicPostWhere } from '@/lib/post-moderation'
import { postContentPlainText } from '@/lib/share-metadata'
import { PROFILE_POST_GROUP_UNGROUPED } from '@/lib/profile-post-groups'
import { loadProfilePostGroupViews } from '@/lib/profile-post-group-views'
import { getProfileVisibility, isProfileModuleVisible, PUBLIC_PROFILE_MODULE_KEYS, type PublicProfileModuleKey } from '@/lib/user-privacy'
import { resolveRequestAuth } from '@/lib/security'
import { activeUserBadgeWhere } from '@/lib/badge-validity'

import { resolveProfilePostScope, PROFILE_POST_PRIVATE_HEADERS } from '@/lib/profile-post-access'

import { parseProfileVideoIds, profileVideoStatus } from '@/lib/profile-video-status'

function profilePostCardMedia(row: { id: string; type: string; url: string; thumbnail: string | null; livePhotoId?: string | null }) {
  const cover = resolvePostMediaCover(row)
  return { id: row.id, type: cover.mediaType, coverUrl: cover.coverUrl, coverCandidates: cover.coverCandidates }
}

type RouteContext = { params: Promise<{ userId: string }> }

async function findPublicUserId(uidParam: string) {
  const uid = parseUidParam(uidParam)
  if (uid === null) return null
  return prisma.user.findFirst({
    where: { uid, status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } },
    select: { id: true },
  })
}

export async function GET(request: Request, context: RouteContext) {
  const { userId } = await context.params
  const { searchParams } = new URL(request.url)
  const moduleKey = searchParams.get('module') || 'posts'
  const pageParam = moduleKey === 'posts'
    ? searchParams.get('postsPage') || searchParams.get('page') || '1'
    : searchParams.get('page') || '1'
  const page = Math.max(1, Number.parseInt(pageParam, 10) || 1)
  const auth = await resolveRequestAuth(request)
  if (auth.response) return auth.response
  const viewer = auth.user
  const now = new Date()
  const target = await safeDb('userModules.findUser', findPublicUserId(userId), null)

  if (!target) return NextResponse.json({ message: '用户不存在' }, { status: 404, ...(moduleKey === 'recent-messages' ? { headers: PROFILE_POST_PRIVATE_HEADERS } : {}) })

  if (moduleKey === 'recent-messages' && searchParams.has('ownerId') && searchParams.get('ownerId') !== target.id) {
    return NextResponse.json({ message:'用户已变更' },{status:404,headers:PROFILE_POST_PRIVATE_HEADERS})
  }

  if (moduleKey === 'video-status') {
    const headers = PROFILE_POST_PRIVATE_HEADERS
    if (!viewer || viewer.id !== target.id) {
      return NextResponse.json({ message: '模块不存在' }, { status: 404, headers })
    }
    const ids = parseProfileVideoIds(searchParams.get('ids'))
    if (!ids) return NextResponse.json({ message: '作品编号无效' }, { status: 400, headers })
    const rows = await safeDb('userModules.videoStatus', prisma.post.findMany({
      where: {
        AND: [
          buildProfilePostWhere(target.id, true, now),
          { id: { in: ids }, WebVideoSubmission: { isNot: null } },
        ],
      },
      select: {
        id: true, publicationStatus: true, moderationStatus: true, publishedAt: true,
        WebVideoSubmission: { select: { state: true } },
        PostMedia: {
          orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
          take: 4,
          select: { id: true, type: true, url: true, thumbnail: true, livePhotoId: true },
        },
        _count: { select: { PostMedia: true } },
      },
    }), null)
    if (!rows) return NextResponse.json({ message: '暂时无法更新作品状态' }, { status: 503, headers })
    const items = rows.map(({id, publicationStatus, moderationStatus, publishedAt, WebVideoSubmission, PostMedia, _count}) => ({
      id, publicationStatus, publishedAt,
      videoProcessingStatus: profileVideoStatus(WebVideoSubmission?.state, publicationStatus, moderationStatus) ?? null,
      media: PostMedia.map(profilePostCardMedia),
      mediaCount: _count.PostMedia,
      hasLivePhoto: PostMedia.some((row) => row.type === 'LIVE_PHOTO'),
    }))
    return NextResponse.json({ items }, { headers })
  }

  if (!(PUBLIC_PROFILE_MODULE_KEYS as readonly string[]).includes(moduleKey)) return NextResponse.json({ message: '模块不存在' }, { status: 404 })
  const visibility = await getProfileVisibility(target.id, viewer?.id)
  const typedModuleKey = moduleKey as PublicProfileModuleKey
  const paginationFor = (total: number, requestedPage: number) => getProfileRecordPagination(
    total,
    requestedPage,
    typedModuleKey === 'posts' ? PROFILE_POST_PAGE_SIZE : PROFILE_RECORD_PAGE_SIZE,
  )
  if (!isProfileModuleVisible(visibility.settings, typedModuleKey, visibility.isSelf)) {
    const pagination = typedModuleKey === 'posts' || typedModuleKey === 'recent-messages' ? paginationFor(0, page) : undefined
    return NextResponse.json({ items: [], ...(pagination ? { pagination } : {}), visibility: { visible: false } }, { headers: PROFILE_POST_PRIVATE_HEADERS })
  }
  let recordPreferences
  try {
    recordPreferences = await getProfileRecordPreferences(target.id)
  } catch (error) {
    console.error('[userModules.recordPreferences]', { userId: target.id, error })
    return NextResponse.json({ message: '个人记录暂时无法加载，请稍后重试' }, { status: 503, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } })
  }
  if (!visibility.isSelf && recordPreferences.find((preference) => preference.key === typedModuleKey)?.visible === false) {
    const pagination = typedModuleKey === 'posts' || typedModuleKey === 'recent-messages' || typedModuleKey === 'salon' ? paginationFor(0, page) : undefined
    return NextResponse.json({ items: [], ...(pagination ? { pagination } : {}), visibility: { visible: false } }, { headers: PROFILE_POST_PRIVATE_HEADERS })
  }

  if (typedModuleKey === 'posts') {
    const canViewPendingPosts = Boolean(viewer && (viewer.id === target.id || await hasAdminPermission(viewer, 'post_manage')))
    const scope = await resolveProfilePostScope(target.id, viewer?.id, visibility, now)
    if (!scope.allowed) {
      return NextResponse.json({ items: [], pagination: paginationFor(0, page), groups: [], profilePostWindow: scope.window }, { headers: PROFILE_POST_PRIVATE_HEADERS })
    }
    const postWhere = scope.where(buildProfilePostWhere(target.id, canViewPendingPosts, now))
    if (!canViewPendingPosts) Object.assign(postWhere, { status: 'PUBLISHED' as const })
    const requestedGroupId = searchParams.get('groupId')
    const groups = await safeDb(
      'userModules.postGroups',
      loadProfilePostGroupViews({ ownerId: target.id, canViewPendingPosts, isSelf: visibility.isSelf, postWhere }),
      [],
    )
    if (requestedGroupId && requestedGroupId !== PROFILE_POST_GROUP_UNGROUPED && !groups.some((group) => group.id === requestedGroupId)) {
      return NextResponse.json({ items: [], pagination: paginationFor(0, page), groups, profilePostWindow: scope.window, profilePostRevision: scope.revision }, { headers: PROFILE_POST_PRIVATE_HEADERS })
    }
    // 默认列表只显示未归集帖子；归入合集的帖子必须进入对应合集查看。
    if (requestedGroupId && requestedGroupId !== PROFILE_POST_GROUP_UNGROUPED) {
      Object.assign(postWhere, {
        userPostGroupId: requestedGroupId,
        // Check the live relation again in the data query, not just the earlier group list.
        ...(visibility.isSelf ? {} : { UserPostGroup: { is: { visibility: 'PUBLIC' as const } } }),
      })
    } else {
      Object.assign(postWhere, { userPostGroupId: null })
    }
    const total = await safeDb('userModules.posts.count', prisma.post.count({ where: postWhere }), 0)
    const pagination = paginationFor(total, page)
    const posts = await safeDb(
      'userModules.posts',
      prisma.post.findMany({
        where: postWhere,
        orderBy: [{ profilePinnedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip: (pagination.page - 1) * pagination.pageSize,
        take: pagination.pageSize,
        select: {
          id: true,
          title: true,
          content: true,
          richContent: true,
          stickerId: true,
          moderationStatus: true,
          publicationStatus: true,
          WebVideoSubmission: { select: { state: true } },
          scheduledPublishAt: true,
          publishedAt: true,
          rejectionReason: true,
          profilePinnedAt: true,
          visibility: true,
          ipRegion: true,
          replyCount: true,
          likeCount: true,
          viewCount: true,
          createdAt: true,
          expiresAt: true,
          userPostGroupId: true,
          Board: { select: { name: true, slug: true } },
          // 作品网格需要封面与媒体类型，只取前 4 条且不额外查表。
          PostMedia: {
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
            take: 4,
            select: { id: true, type: true, url: true, thumbnail: true, livePhotoId: true },
          },
          _count: { select: { PostMedia: true } },
        },
      }),
      [],
    )
    return NextResponse.json({
      items: posts.map(({ Board, profilePinnedAt, visibility, richContent, stickerId, PostMedia, _count, WebVideoSubmission, ...post }) => {
        const media = (PostMedia || []).map(profilePostCardMedia)
        return {
          ...post,
          title: publicModerationText(post.title, post.moderationStatus),
          content: publicModerationText(postContentPlainText(post.content, richContent), post.moderationStatus),
          board: withForumBoardDisplayName(Board),
          visibility,
          isPrivate: visibility === 'PRIVATE',
          isProfilePinned: Boolean(profilePinnedAt),
          ...(canViewPendingPosts ? {
            videoProcessingStatus: profileVideoStatus(WebVideoSubmission?.state, post.publicationStatus, post.moderationStatus),
          } : {}),
          // 作品网格用的封面字段：没有媒体时前端渲染文字封面。
          media,
          mediaCount: _count?.PostMedia ?? media.length,
          isArtisticTextCover: (_count?.PostMedia ?? media.length) === 0 && !stickerId
            && splitContentImages(post.content).images.length === 0 && !hasEmbeddedTextCoverMedia(post.content, richContent),
          hasLivePhoto: media.some((row) => row.type === 'LIVE_PHOTO'),
        }
      }),
      pagination,
      groups,
      profilePostWindow: scope.window,
      profilePostRevision: scope.revision,
    }, { headers: PROFILE_POST_PRIVATE_HEADERS })
  }

  if (typedModuleKey === 'recent-messages') {
    const result = await safeDb(
      'userModules.recentMessages',
      loadProfileRecentMessagesPage(target.id, viewer?.id, page, PROFILE_RECORD_PAGE_SIZE, now),
      { messages: [], pagination: getProfileRecordPagination(0, page), visible:false },
    )
    return NextResponse.json({ items: result.messages, pagination: result.pagination, visibility:{ visible:result.visible }, ownerId:target.id, viewerId:viewer?.id || null }, { headers: PROFILE_POST_PRIVATE_HEADERS })
  }

  if (typedModuleKey === 'salon') {
    const result = await safeDb(
      'userModules.salon',
      getProfileSalonPosts(target.id, page, viewer?.id),
      { posts: [], pagination: getProfileRecordPagination(0, page) },
    )
    return NextResponse.json({ items: result.posts, pagination: result.pagination })
  }

  if (typedModuleKey === 'replies') {
    const replies = await safeDb(
      'userModules.replies',
      prisma.reply.findMany({
        where: { authorId: target.id, isDeleted: false, Post: { AND: [publicPostWhere()] } },
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { id: true, content: true, moderationStatus: true, createdAt: true, Post: { select: { id: true, title: true, moderationStatus: true } } },
      }),
      [],
    )
    return NextResponse.json({ items: replies.map(({ Post, ...reply }) => ({ ...reply, content: publicModerationText(publicContentImageMarkers(reply.content), reply.moderationStatus), post: { ...Post, title: publicModerationText(Post.title, Post.moderationStatus) } })) })
  }

  if (typedModuleKey === 'achievements') {
    const achievements = await safeDb(
      'userModules.achievements',
      prisma.userAchievement.findMany({
        where: { userId: target.id, unlocked: true, Achievement: { isVisible: true } },
        orderBy: [{ unlockedAt: 'desc' }, { createdAt: 'desc' }],
        take: 12,
        select: {
          id: true,
          unlockedAt: true,
          Achievement: { select: { title: true, icon: true, rarity: true, category: true, description: true } },
        },
      }),
      [],
    )
    return NextResponse.json({ items: achievements.map(({ Achievement, ...item }) => ({ ...item, achievement: Achievement })) })
  }

  if (typedModuleKey === 'badges') {
    const badges = await safeDb(
      'userModules.badges',
      prisma.userBadge.findMany({
        where: {
          userId: target.id,
          ...(visibility.isSelf ? {} : { isHidden: false }),
          ...activeUserBadgeWhere(now),
          ...(visibility.isSelf ? {} : { Badge: { visibility: { not: 'SECRET' as const } } }),
        },
        orderBy: { awardedAt: 'desc' },
        take: 12,
        select: { id: true, isHidden: true, grantedAt: true, Badge: { select: { id: true, name: true, description: true, iconUrl: true, visibility: true } } },
      }),
      [],
    )
    return NextResponse.json({ items: badges.flatMap(({ Badge, isHidden, ...item }) => {
      const decision = resolveBadgeVisibility({
        viewerId: viewer?.id,
        ownerId: target.id,
        badge: Badge,
        userBadge: { isHidden },
        context: 'PROFILE',
      })
      if (!decision.canSeeOwnership || !decision.canSeeMetadata) return []
      const imageUrl = toPublicMediaUrl(Badge.iconUrl)
      return [{ ...item, badge: { ...Badge, iconUrl: imageUrl, imageUrl } }]
    }) })
  }

  if (typedModuleKey === 'albums') {
    const albums = await safeDb(
      'userModules.albums',
      prisma.userAlbumCollection.findMany({
        where: { userId: target.id, owned: true, CultureItem: { isVisible: true, type: 'ALBUM' } },
        take: 12,
        select: { id: true, note: true, CultureItem: { select: { title: true, slug: true } } },
      }),
      [],
    )
    return NextResponse.json({ items: albums.map(({ CultureItem, ...item }) => ({ ...item, album: CultureItem })) })
  }

  if (typedModuleKey === 'favorites') {
    if (!viewer || viewer.id !== target.id) return NextResponse.json({ items: [] })
    const favorites = await safeDb(
      'userModules.favorites',
      prisma.postFavorite.findMany({
        where: {
          userId: target.id,
          Post: { AND: [publicPostWhere(), { User: { status: 'ACTIVE', isDeleted: false, Profile: { isNot: null } } }] },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true,
          createdAt: true,
          Post: {
            select: {
              id: true,
              title: true,
              content: true,
              richContent: true,
              moderationStatus: true,
              User: { select: { id: true, uid: true, nickname: true, usernameModerationStatus: true, nicknameModerationStatus: true, nicknameViolationDisplay: true, Profile: { select: { displayName: true, displayNameModerationStatus: true } } } },
            },
          },
        },
      }),
      [],
    )
    const authorIds = favorites.map((item) => item.Post.User.id)
    const equippedBadges = await getEquippedBadgesForUsers(authorIds, new Date(), viewer?.id)
    return NextResponse.json({
      items: favorites.map(({ Post, ...favorite }) => ({
        ...favorite,
        post: (() => {
          const { richContent, ...post } = Post
          return {
            ...post,
            title: publicModerationText(Post.title, Post.moderationStatus),
            content: publicModerationText(postContentPlainText(Post.content, richContent), Post.moderationStatus),
            author: {
              ...Post.User,
              nickname: getPublicUserDisplayName(Post.User),
              equippedBadges: equippedBadges.get(Post.User.id) || [],
              equippedBadge: equippedBadges.get(Post.User.id)?.[0] || null,
              profile: Post.User.Profile ? {
                ...Post.User.Profile,
                displayName: getPublicUserDisplayName(Post.User),
              } : Post.User.Profile,
            },
          }
        })(),
      })),
    })
  }

  return NextResponse.json({ message: '模块不存在' }, { status: 404 })
}
