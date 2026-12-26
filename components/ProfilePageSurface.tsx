import type { ReactNode } from 'react'
import { getWebAccountAdminConfig } from '@/lib/web-account-admin-config'
import { getWebAccountRequestActor } from '@/lib/web-account-ingress'
import { isWebAccountRuntimeEnabled } from '@/lib/web-account-runtime'
import { ProfileExperience, type ProfileExperienceProfile, type ProfileExperienceRelationship, type ProfileTabKey } from '@/components/profile/ProfileExperience'
import type { GrowthSummary } from '@/lib/growth'
import type { ProfileRecentMessage, ProfileRecordPagination, ProfileWallVisibility } from '@/lib/profile-page'
import { formatUserLocation, type UserLocation } from '@/lib/user-location'
import { getGenderDisplay } from '@/lib/gender'
import type { BadgeCollectionView, EquippedBadgeView } from '@/lib/badge-types'
import type { UserPrivacySettings } from '@/lib/user-privacy'
import type { ProfileRecordPreference } from '@/lib/profile-record-sections'
import type { ProfileBackgroundLikeSummary } from '@/lib/profile-background-likes'
import type { ProfileBackgroundTransform } from '@/lib/profile-background'

type FriendStatus = 'NONE' | 'PENDING' | 'FRIEND' | 'RECEIVED'

export type ProfilePageSurfaceProfile = {
  id: string
  uid: number
  displayName: string
  baseDisplayName: string
  bio: string
  gender?: string | null
  customGender?: string | null
  location: UserLocation | null
  ipRegion: string | null
  genderLabel?: string | null
  avatarUrl: string | null
  backgroundUrl: string | null
  backgroundDesktopTransform?: ProfileBackgroundTransform | null
  backgroundMobileTransform?: ProfileBackgroundTransform | null
  createdAt: Date
  wallVisibility: ProfileWallVisibility
  publicLiveCount: number
  equippedBadges?: EquippedBadgeView[]
  equippedBadge: EquippedBadgeView | null
  badgeSummary?: BadgeCollectionView | null
  privacy: UserPrivacySettings
  recordPreferences?: readonly ProfileRecordPreference[]
}

export type ProfilePageSurfaceRelationship = {
  isSelf: boolean
  isFriend: boolean
  isBlocked: boolean
  isFollowed: boolean
  followsViewer?: boolean
  hasViewer: boolean
  viewerId?: string
  friendStatus: FriendStatus
  initialRemark: string | null
}

/**
 * 个人主页（自己 / 他人共用）。
 *
 * 版式与 App 对齐：整幅背景 + 沉浸式资料区 + 三个一级板块（作品 / 收藏馆 / 留言墙）。
 * 数据仍由各自页面注入，组件本身不发服务端请求；各板块内部按需加载。
 */
export async function ProfilePageSurface({
  profile,
  growth,
  relationship,
  initialModule,
  initialPage,
  initialGroupId,
  initialTab,
  wallFocusId,
  followingCount = null,
  followersCount = null,
  canViewConnectionLists = true,
  backgroundLikeSummary,
  initialBackgroundLikeListOpen = false,
  remarkEditor,
}: {
  profile: ProfilePageSurfaceProfile
  growth: GrowthSummary
  relationship: ProfilePageSurfaceRelationship
  recentMessages?: ProfileRecentMessage[]
  recentMessagesPagination?: ProfileRecordPagination
  initialModule?: string
  initialPage?: number
  initialGroupId?: string
  initialTab?: ProfileTabKey
  wallFocusId?: string
  followingCount?: number | null
  followersCount?: number | null
  /** 是否可进入关注/粉丝名单；隐私开启时数量仍展示，但入口不可点击。 */
  canViewConnectionLists?: boolean
  backgroundLikeSummary: ProfileBackgroundLikeSummary
  initialBackgroundLikeListOpen?: boolean
  remarkEditor?: ReactNode
}) {
  // 兼容旧链接：`?module=badges&page=2` 这种入口仍然落到对应板块与分类。
  const collectionModules: Record<string, 'badges' | 'achievements' | 'albums' | 'favorites'> = {
    badges: 'badges', achievements: 'achievements', albums: 'albums', favorites: 'favorites',
  }
  const derivedTab: ProfileTabKey = initialTab
    || (initialModule && collectionModules[initialModule] ? 'collection' : 'works')
  const derivedWorksTab = initialModule === 'salon' ? 'salon' as const : initialModule === 'recent-messages' ? 'recent-messages' as const : 'posts' as const
  const derivedCollectionTab = initialModule ? collectionModules[initialModule] : undefined

  const experienceProfile: ProfileExperienceProfile = {
    id: profile.id,
    uid: profile.uid,
    displayName: profile.displayName,
    bio: profile.bio,
    avatarUrl: profile.avatarUrl,
    backgroundUrl: profile.backgroundUrl,
    backgroundDesktopTransform: profile.backgroundDesktopTransform,
    backgroundMobileTransform: profile.backgroundMobileTransform,
    locationLabel: formatUserLocation(profile.location) || null,
    genderLabel: getGenderDisplay(profile),
    ipRegion: profile.ipRegion,
    createdAt: profile.createdAt,
    followingCount: followingCount ?? 0,
    followersCount: followersCount ?? 0,
    canViewConnectionLists,
    wallVisibility: profile.wallVisibility,
    publicLiveCount: profile.publicLiveCount,
    equippedBadges: profile.equippedBadges,
    equippedBadge: profile.equippedBadge,
    privacy: profile.privacy,
    recordPreferences: profile.recordPreferences,
  }
  const experienceRelationship: ProfileExperienceRelationship = {
    isSelf: relationship.isSelf,
    isFriend: relationship.isFriend,
    isBlocked: relationship.isBlocked,
    isFollowed: relationship.isFollowed,
    followsViewer: relationship.followsViewer ?? false,
    hasViewer: relationship.hasViewer,
    viewerId: relationship.viewerId,
    friendStatus: relationship.friendStatus,
    initialRemark: relationship.initialRemark,
  }

  return (
    <ProfileExperience
      profile={experienceProfile}
      growth={growth}
      relationship={experienceRelationship}
      initialTab={derivedTab}
      initialWorksTab={derivedWorksTab}
      initialCollectionTab={derivedCollectionTab}
      initialPostsPage={Math.max(1, Math.trunc(initialPage || 1) || 1)}
      initialGroupId={initialGroupId}
      wallFocusId={wallFocusId}
      backgroundLikeSummary={backgroundLikeSummary}
      initialBackgroundLikeListOpen={initialBackgroundLikeListOpen}
      remarkEditor={remarkEditor}
      canEditProfile={relationship.isSelf}
      webAccountSettingsEnabled={relationship.isSelf && (Boolean(getWebAccountRequestActor())||(isWebAccountRuntimeEnabled()&&(await getWebAccountAdminConfig().catch(()=>null))?.config.enabled===true))}
    />
  )
}

export type { FriendStatus }
