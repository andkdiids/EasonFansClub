import { redirect } from 'next/navigation'
import { ProfilePageSurface } from '@/components/ProfilePageSurface'
import { getCurrentUser } from '@/lib/auth'
import { ensureBirthdayBadge } from '@/lib/birthday'
import { triggerBadgeEvaluation } from '@/lib/badge-rule-engine'
import { getShanghaiDateKey } from '@/lib/checkin'
import { getGrowthSummarySafe } from '@/lib/growth'
import { profileImageUrl } from '@/lib/images'
import { prisma } from '@/lib/prisma'
import { getDefaultAvatarOptions } from '@/lib/default-avatars'
import { locationFromProfile } from '@/lib/user-location'
import { publicProfileIpRegion } from '@/lib/ip-region'
import { getBadgeProfileSummary, getEquippedBadgesForUser } from '@/lib/badge-service'
import { getPublicUserDisplayName } from '@/lib/friend-remarks'
import { getProfileVisibility } from '@/lib/user-privacy'
import { getProfileRecordPreferencesSafe } from '@/lib/profile-record-preferences'
import { getBirthdayEditState } from '@/lib/birthday-immutability'
import { serializeNicknameChange } from '@/lib/nickname-change'
import { getProfileBackgroundLikeSummary } from '@/lib/profile-background-likes'
import { computeNicknameCooldownDays } from '@/lib/nickname-violation'
import { profileBackgroundTransformFromFields } from '@/lib/profile-background'
import { getProfileConnectionCounts } from '@/lib/profile-connections'
import { ProfileEditorDrawer } from './ProfileEditorDrawer'
import './profile-edit-studio.css'

export const dynamic = 'force-dynamic'

export const metadata = { title: '个人主页' }

type ProfilePageProps = {
  searchParams?: Promise<{ edit?: string; backgroundLikes?: string; tab?: string; module?: string; page?: string }>
}

export default async function ProfilePage({ searchParams }: ProfilePageProps) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const query = await searchParams
  const profile = await prisma.user.findFirst({
    where: { id: user.id, isDeleted: false, status: 'ACTIVE', Profile: { isNot: null } },
    select: {
      id: true,
      uid: true,
      nickname: true,
      nicknameChangedAt: true,
      nicknameFreeChangeUsedAt: true,
      nicknameViolationCount: true,
      usernameModerationStatus: true,
      nicknameModerationStatus: true,
      nicknameViolationDisplay: true,
      bioModerationStatus: true,
      avatarUrl: true,
      backgroundUrl: true,
      bio: true,
      gender: true,
      customGender: true,
      ipRegion: true,
      email: true,
      phone: true,
      emailVerifiedAt: true,
      phoneVerifiedAt: true,
      birthMonth: true,
      birthDay: true,
      birthdaySetAt: true,
      birthdateSelfEditCount: true,
      birthdayPublic: true,
      showBadgeActivity: true,
      showBadgeProgressNotifications: true,
      experience: true,
      createdAt: true,
      Profile: true,
    },
  })

  if (!profile || !profile.Profile) redirect('/login')
  const birthdayState = getBirthdayEditState(profile)

  const visibility = await getProfileVisibility(profile.id, user.id)

  await ensureBirthdayBadge(user.id).catch((error) => {
    console.error('[profile.ensureBirthdayBadge]', error)
  })
  triggerBadgeEvaluation(user.id, 'USER_ACTIVE', getShanghaiDateKey())

  const displayName = getPublicUserDisplayName(profile)
  const avatar = profileImageUrl(profile.Profile.avatarUrl || profile.avatarUrl)
  const background = profileImageUrl(profile.Profile.backgroundUrl || profile.backgroundUrl)
  const backgroundDesktopTransform = profileBackgroundTransformFromFields(profile.Profile, 'desktop')
  const backgroundMobileTransform = profileBackgroundTransformFromFields(profile.Profile, 'mobile')
  const bio = profile.Profile.bio || profile.bio || ''
  const [growth, connectionCounts, defaultAvatarOptions, equippedBadges, badgeSummary, recordPreferences, backgroundLikeSummary] = await Promise.all([
    getGrowthSummarySafe(profile.experience),
    getProfileConnectionCounts(profile.id),
    getDefaultAvatarOptions(),
    getEquippedBadgesForUser(profile.id, user.id),
    getBadgeProfileSummary(profile.id, user.id),
    getProfileRecordPreferencesSafe(profile.id),
    getProfileBackgroundLikeSummary(profile.id, user.id),
  ])

  const profileEditorInitialProfile = {
    uid: profile.uid,
    nickname: profile.nickname,
    nicknameChange: serializeNicknameChange(
      profile.nicknameChangedAt,
      profile.nicknameFreeChangeUsedAt,
      computeNicknameCooldownDays(profile.nicknameViolationCount ?? 0),
    ),
    nicknameViolation: profile.nicknameModerationStatus === 'VIOLATION' || profile.Profile.displayNameModerationStatus === 'VIOLATION',
    avatarUrl: avatar || '',
    defaultAvatarOptions,
    backgroundUrl: background || '',
    backgroundDesktopTransform,
    backgroundMobileTransform,
    bio,
    gender: profile.gender,
    customGender: profile.customGender || '',
    bioViolation: profile.bioModerationStatus === 'VIOLATION' || profile.Profile.bioModerationStatus === 'VIOLATION',
    location: locationFromProfile(profile.Profile),
    email: profile.email || '',
    phone: profile.phone || '',
    emailVerifiedAt: profile.emailVerifiedAt ? profile.emailVerifiedAt.toISOString() : null,
    phoneVerifiedAt: profile.phoneVerifiedAt ? profile.phoneVerifiedAt.toISOString() : null,
    birthMonth: profile.birthMonth,
    birthDay: profile.birthDay,
    birthdaySetAt: profile.birthdaySetAt ? profile.birthdaySetAt.toISOString() : null,
    birthdateSelfEditCount: profile.birthdateSelfEditCount,
    canEditBirthdate: birthdayState.canEditBirthdate,
    birthdayPublic: profile.birthdayPublic,
    showBadgeActivity: profile.showBadgeActivity,
    showBadgeProgressNotifications: profile.showBadgeProgressNotifications,
    wallVisibility: profile.Profile.wallVisibility || 'PUBLIC',
  }

  return (
    <>
      <ProfileEditorDrawer initialOpen={query?.edit === '1'} initialProfile={profileEditorInitialProfile} hideTrigger />
      <ProfilePageSurface
        profile={{
          id: profile.id,
          uid: profile.uid,
          displayName,
          baseDisplayName: displayName,
          bio,
          gender: profile.gender,
          customGender: profile.customGender,
          location: locationFromProfile(profile.Profile),
          ipRegion: publicProfileIpRegion(profile.ipRegion),
          avatarUrl: avatar,
          backgroundUrl: background,
          backgroundDesktopTransform,
          backgroundMobileTransform,
          createdAt: profile.createdAt,
          wallVisibility: profile.Profile.wallVisibility || 'PUBLIC',
          publicLiveCount: 0,
          equippedBadges,
          equippedBadge: equippedBadges[0] || null,
          badgeSummary,
          privacy: visibility.settings,
          recordPreferences,
        }}
        growth={growth}
        relationship={{
          isSelf: true,
          isFriend: false,
          isBlocked: false,
          isFollowed: false,
          followsViewer: false,
          hasViewer: true,
          friendStatus: 'NONE',
          initialRemark: null,
        }}
        followingCount={connectionCounts.following}
        followersCount={connectionCounts.followers}
        initialTab={query?.tab === 'wall' ? 'wall' : query?.tab === 'collection' ? 'collection' : undefined}
        initialModule={query?.module === 'recent-messages' ? 'recent-messages' : undefined}
        initialPage={query?.module === 'recent-messages' ? Math.max(1, Math.trunc(Number(query.page)) || 1) : undefined}
        backgroundLikeSummary={backgroundLikeSummary}
        initialBackgroundLikeListOpen={query?.backgroundLikes === '1'}
      />
    </>
  )
}
