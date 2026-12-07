import { notFound } from 'next/navigation'
import { ProfilePageSurface } from '@/components/ProfilePageSurface'
import { FriendRemarkEditor } from '@/components/FriendRemarkEditor'
import { getCurrentUser } from '@/lib/auth'
import { getGrowthSummarySafe } from '@/lib/growth'
import { profileImageUrl } from '@/lib/images'
import { getConversationRelation } from '@/lib/relation'
import { prisma } from '@/lib/prisma'
import { parseUidParam } from '@/lib/uid'
import { withDbTimeout } from '@/lib/db-timeout'
import { locationFromProfile } from '@/lib/user-location'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { publicModerationText } from '@/lib/content-moderation'
import { getBadgeProfileSummary, getEquippedBadgesForUser } from '@/lib/badge-service'
import { getProfileConnectionCounts } from '@/lib/profile-connections'
import { canViewSocialConnections, getProfileVisibility } from '@/lib/user-privacy'
import { unstable_noStore as noStore } from 'next/cache'
import { getProfileRecordPreferencesSafe } from '@/lib/profile-record-preferences'
import { getProfileBackgroundLikeSummary } from '@/lib/profile-background-likes'
import { profileBackgroundTransformFromFields } from '@/lib/profile-background'
import { publicProfileIpRegion } from '@/lib/ip-region'

export const dynamic = 'force-dynamic'

type PageProps = { params: Promise<{ uid: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }

export default async function PublicUserPage({ params, searchParams }: PageProps) {
  // 隐私判定后的数据不得被旧缓存复用。
  noStore()
  const { uid } = await params
  const sp = await searchParams
  const urlModule = typeof sp.module === 'string' ? sp.module : undefined
  const urlPostsPageRaw = typeof sp.postsPage === 'string' ? Number(sp.postsPage) : NaN
  const urlLegacyPageRaw = typeof sp.page === 'string' ? Number(sp.page) : NaN
  const urlPageRaw = urlModule === 'posts'
    ? (Number.isFinite(urlPostsPageRaw) ? urlPostsPageRaw : urlLegacyPageRaw)
    : (urlModule ? urlLegacyPageRaw : (Number.isFinite(urlPostsPageRaw) ? urlPostsPageRaw : urlLegacyPageRaw))
  const urlPage = Number.isFinite(urlPageRaw) && urlPageRaw > 0 ? Math.trunc(urlPageRaw) : undefined
  const initialModule = urlModule || (urlPage !== undefined && Number.isFinite(urlPostsPageRaw) ? 'posts' : undefined)
  const urlGroupId = typeof sp.groupId === 'string' ? sp.groupId : undefined
  const numericUid = parseUidParam(uid)
  if (numericUid === null || numericUid <= 0) notFound()

  const viewer = await getCurrentUser()
  const user = await withDbTimeout('User.findFirst publicUser.profile', prisma.user.findFirst({
    where: {
      uid: numericUid,
      status: 'ACTIVE',
      isDeleted: false,
      Profile: { isNot: null },
    },
    select: {
      id: true,
      uid: true,
      nickname: true,
      usernameModerationStatus: true,
      nicknameModerationStatus: true,
      nicknameViolationDisplay: true,
      bioModerationStatus: true,
      experience: true,
      avatarUrl: true,
      backgroundUrl: true,
      bio: true,
      gender: true,
      customGender: true,
      ipRegion: true,
      createdAt: true,
      Profile: true,
    },
  }), 3500)

  if (!user || !user.Profile) notFound()

  const isSelf = viewer?.id === user.id
  const visibility = await getProfileVisibility(user.id, viewer?.id)
  let isFriend = false
  let isFollowed = false
  let followsViewer = false
  let isBlocked = false
  let pendingRequest: { senderId: string; receiverId: string } | null = null
  let initialRemark: string | null = null

  if (viewer && !isSelf) {
    try {
      // FRIEND_RELATION_V3: 页面只消费统一关系层，不再自行拼 Friendship/Follow/Block。
      const [relation, pendingResult] = await Promise.all([
        withDbTimeout('relation.getConversationRelation publicUser', getConversationRelation(viewer.id, user.id), 2500),
        withDbTimeout('FriendRequest.findFirst publicUser.pendingRequest', prisma.friendRequest.findFirst({
          where: {
            status: 'PENDING',
            OR: [
              { senderId: viewer.id, receiverId: user.id },
              { senderId: user.id, receiverId: viewer.id },
            ],
          },
          select: { senderId: true, receiverId: true },
        }), 2500),
      ])

      isFriend = relation.isMutual
      isFollowed = relation.isFollowing
      followsViewer = relation.isFollowedBy
      isBlocked = relation.isBlocked
      pendingRequest = pendingResult

      if (isFriend && !isBlocked) {
        const remark = await withDbTimeout('FriendRemark.findUnique publicUser.remark', prisma.friendRemark.findUnique({
          where: { ownerId_friendId: { ownerId: viewer.id, friendId: user.id } },
          select: { remark: true },
        }), 2500)
        initialRemark = remark?.remark || null
      }
    } catch (error) {
      console.error('[public-user:ssr] relationship-query:failed', error)
      isFriend = false
      isFollowed = false
      followsViewer = false
      pendingRequest = null
      isBlocked = false
      initialRemark = null
    }
  }

  const name = getPublicUserDisplayName(user)
  const baseDisplayName = name
  const displayName = baseDisplayName
  const avatar = profileImageUrl(user.Profile.avatarUrl || user.avatarUrl)
  const background = profileImageUrl(user.Profile.backgroundUrl || user.backgroundUrl)
  const backgroundDesktopTransform = profileBackgroundTransformFromFields(user.Profile, 'desktop')
  const backgroundMobileTransform = profileBackgroundTransformFromFields(user.Profile, 'mobile')
  const bio = publicModerationText(user.Profile.bio || user.bio || '', user.Profile.bioModerationStatus === 'VIOLATION' || user.bioModerationStatus === 'VIOLATION' ? 'VIOLATION' : 'NORMAL')
  // V1.1：关注/粉丝数量对所有访问者始终可见，隐私只限制「名单」入口与读取权限。
  const canViewConnectionLists = canViewSocialConnections(visibility.settings, visibility.isSelf)
  const [growth, connectionCounts, equippedBadges, badgeSummary, publicLiveCount, recordPreferences, backgroundLikeSummary] = await Promise.all([
    getGrowthSummarySafe(user.experience),
    getProfileConnectionCounts(user.id),
    getEquippedBadgesForUser(user.id, viewer?.id),
    visibility.isSelf || visibility.settings.showBadgeHistory ? getBadgeProfileSummary(user.id, viewer?.id) : Promise.resolve(null),
    visibility.isSelf || visibility.settings.showConcertHistory
      ? prisma.userMusicConcert.count({ where: { userId: user.id, isPublic: true, MusicConcert: { status: 'PUBLISHED', MusicTour: { status: 'PUBLISHED' } } } })
      : Promise.resolve(0),
    getProfileRecordPreferencesSafe(user.id),
    getProfileBackgroundLikeSummary(user.id, viewer?.id),
  ])
  const friendStatus: 'NONE' | 'PENDING' | 'FRIEND' | 'RECEIVED' = isFriend
    ? 'FRIEND'
    : pendingRequest?.senderId === viewer?.id
      ? 'PENDING'
      : pendingRequest
        ? 'RECEIVED'
        : 'NONE'
  const remarkEditor = viewer && isFriend && !isBlocked
    ? <FriendRemarkEditor targetUserId={user.id} initialRemark={initialRemark} baseDisplayName={baseDisplayName} />
    : null

  return (
    <ProfilePageSurface
      profile={{
        id: user.id,
        uid: user.uid,
        displayName,
        baseDisplayName,
        bio,
        gender: user.gender,
        customGender: user.customGender,
        location: locationFromProfile(user.Profile),
        ipRegion: publicProfileIpRegion(user.ipRegion),
        avatarUrl: avatar,
        backgroundUrl: background,
        backgroundDesktopTransform,
        backgroundMobileTransform,
        createdAt: user.createdAt,
        wallVisibility: user.Profile.wallVisibility || 'PUBLIC',
        publicLiveCount,
        equippedBadges,
        equippedBadge: equippedBadges[0] || null,
        badgeSummary,
        privacy: visibility.settings,
        recordPreferences,
      }}
      growth={growth}
      relationship={{
        isSelf,
        isFriend,
        isBlocked,
        isFollowed,
        followsViewer,
        hasViewer: Boolean(viewer),
        viewerId: viewer?.id,
        friendStatus,
        initialRemark,
      }}
      followingCount={connectionCounts.following}
      followersCount={connectionCounts.followers}
      canViewConnectionLists={canViewConnectionLists}
      initialTab={sp.tab === 'wall' ? 'wall' : sp.tab === 'collection' ? 'collection' : undefined}
      initialModule={initialModule}
      initialPage={urlPage}
      initialGroupId={urlGroupId}
      backgroundLikeSummary={backgroundLikeSummary}
      initialBackgroundLikeListOpen={sp.backgroundLikes === '1'}
      remarkEditor={remarkEditor}
    />
  )
}
