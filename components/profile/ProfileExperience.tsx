'use client'

import { PROFILE_VIDEO_BATCH_SIZE, type ProfileVideoStatus } from '@/lib/profile-video-status'
import { clearNavigationCache } from '@/lib/clear-navigation-cache'
import { openWebAccountLogoutSelection } from '@/lib/web-account-logout'

import Link from 'next/link'
import { createPortal } from 'react-dom'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ProfileBackgroundImage } from '@/components/ProfileBackgroundImage'
import { PostMediaCoverImage } from '@/components/PostMediaCoverImage'
import { canGoBackFromPostProfile } from '@/lib/post-profile-return'
import { ProfilePostVisibilityControl } from '@/components/profile/ProfilePostVisibilityControl'
import { notifyForumDiscoveryFeedChanged, notifyForumDiscoveryPostDeleted } from '@/lib/forum-discovery-session'
import { ProfilePanelBoundary } from '@/components/profile/ProfilePanelBoundary'
import { ProfileWall } from '@/components/ProfileWall'
import { PublicUserModules } from '@/components/PublicUserModules'
import { ProfilePostBatchBar, ProfilePostCollectionCards } from '@/components/ProfilePostGroups'
import { ProfileCollectionCreateDialog } from '@/components/ProfileCollectionDialog'
import collectionStyles from '@/components/ProfileCollectionDialog.module.css'
import type { ProfilePostGroupView } from '@/lib/profile-post-groups'
import { SafeAvatar } from '@/components/SafeAvatar'
import { ArtisticTextPostCover } from '@/components/ArtisticTextPostCover'
import { UserDisplayName } from '@/components/UserDisplayName'
import { FriendProfileActions } from '@/components/FriendProfileActions'
import { observeQuickRelationshipChanges } from '@/lib/quick-relationship'
import { ProfileBackgroundLikeControl } from '@/components/ProfileBackgroundLikeControl'
import { ConfirmDialog } from '@/components/ConfirmDialog'
import { postDetailHref, postEditHref } from '@/lib/post-navigation'
import { publicImageVariantUrl } from '@/lib/image-variants'
import { consumeDeletedPostId, removePostFromProfileWorksCaches, updatePostInProfileWorksCaches } from '@/lib/profile-works-cache'
import { clearLegacyProfileSnapshots, currentProfilePositionGeneration, MAX_PROFILE_REPLAY_PAGES, readProfilePosition, saveProfilePosition } from '@/lib/profile-position'
import { formatUid } from '@/lib/uid'
import type { EquippedBadgeView } from '@/lib/badge-types'
import type { ProfileBackgroundTransform } from '@/lib/profile-background'
import type { ProfileRecordPreference } from '@/lib/profile-record-sections'
import type { UserPrivacySettings } from '@/lib/user-privacy'
import type { PublicProfileModuleKey } from '@/lib/user-privacy-types'
import type { GrowthSummary } from '@/lib/growth'
import type { ProfileBackgroundLikeSummary } from '@/lib/profile-background-likes'

export type ProfileTabKey = 'works' | 'collection' | 'wall'
export type WorksTabKey = 'posts' | 'salon' | 'music' | 'recent-messages'
export type CollectionTabKey = 'badges' | 'achievements' | 'albums' | 'favorites'

export type ProfileExperienceProfile = {
  id: string
  uid: number
  displayName: string
  bio: string
  avatarUrl: string | null
  backgroundUrl: string | null
  backgroundDesktopTransform?: ProfileBackgroundTransform | null
  backgroundMobileTransform?: ProfileBackgroundTransform | null
  locationLabel: string | null
  ipRegion: string | null
  genderLabel?: string | null
  createdAt: Date
  // 数量对所有访问者始终可见；canViewConnectionLists 仅控制名单入口是否可点击。
  followingCount: number
  followersCount: number
  canViewConnectionLists?: boolean
  wallVisibility: 'PUBLIC' | 'FRIENDS' | 'CLOSED'
  publicLiveCount: number
  equippedBadges?: EquippedBadgeView[]
  equippedBadge: EquippedBadgeView | null
  privacy: UserPrivacySettings
  recordPreferences?: readonly ProfileRecordPreference[]
}

export type ProfileExperienceRelationship = {
  isSelf: boolean
  isFriend: boolean
  isBlocked: boolean
  isFollowed: boolean
  followsViewer?: boolean
  hasViewer: boolean
  viewerId?: string
  friendStatus: 'NONE' | 'PENDING' | 'FRIEND' | 'RECEIVED'
  initialRemark: string | null
}

type PostGroup = ProfilePostGroupView
type PostCard = {
  id: string
  title: string
  content: string
  createdAt: string
  publishedAt?: string | null
  isArtisticTextCover?: boolean
  visibility: 'PUBLIC' | 'PRIVATE'
  isPrivate: boolean
  isProfilePinned: boolean
  mediaCount: number
  hasLivePhoto: boolean
  likeCount?: number
  replyCount?: number
  publicationStatus?: string
  videoProcessingStatus?: ProfileVideoStatus
  userPostGroupId?: string | null
  media: Array<{ id: string; type: string; coverUrl: string; coverCandidates?: string[] }>
}
type ProfilePostWindow = import('@/lib/profile-post-window').ProfilePostWindow
const PROFILE_POST_RANGE_NOTICE: Partial<Record<ProfilePostWindow, string>> = {
  SIX_MONTHS: '该用户仅展示最近半年的帖子',
  THREE_MONTHS: '该用户仅展示最近三个月的帖子',
  ONE_MONTH: '该用户仅展示最近一个月的帖子',
  THREE_DAYS: '该用户仅展示最近三天的帖子',
  ONLY_ME: '该用户的主页帖子仅自己可见',
}

type PostPage = { items: PostCard[]; pagination?: { page: number; totalPages: number; total: number }; groups?: PostGroup[]; profilePostWindow?: ProfilePostWindow | null; profilePostRevision?: string }
type StudioWork = { id: string; title: string; coverUrl: string | null; likeCount: number }
const UNGROUPED = '__ungrouped__'

const TABS: Array<{ key: ProfileTabKey; label: string }> = [
  { key: 'works', label: '作品' },
  { key: 'collection', label: '收藏馆' },
  { key: 'wall', label: '留言墙' },
]

const WORKS_TABS: Array<{ key: WorksTabKey; label: string }> = [
  { key: 'posts', label: '帖子' },
  { key: 'salon', label: '沙龙' },
  { key: 'music', label: '贝多芬与我' },
  { key: 'recent-messages', label: '挂号留言' },
]

const COLLECTION_TABS: Array<{ key: CollectionTabKey; label: string; module: PublicProfileModuleKey }> = [
  { key: 'badges', label: '勋章', module: 'badges' },
  { key: 'achievements', label: '成就', module: 'achievements' },
  { key: 'albums', label: '专辑', module: 'albums' },
  { key: 'favorites', label: '收藏', module: 'favorites' },
]

/** 与 App 一致：作品封面固定 3:4 的竖向画幅。 */
const COVER_RATIO = '3 / 4'

function formatAdmission(createdAt: Date) {
  const dateFmt = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
  const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' })
  const parts = Object.fromEntries(dateFmt.formatToParts(createdAt).map((part) => [part.type, part.value]))
  const today = keyFmt.format(new Date())
  const admission = keyFmt.format(createdAt)
  const days = Math.max(1, Math.floor((Date.parse(`${today}T00:00:00+08:00`) - Date.parse(`${admission}T00:00:00+08:00`)) / 86_400_000) + 1)
  return { date: `${parts.year}/${parts.month}/${parts.day}`, days }
}

function roleLabel(isSelf: boolean) {
  return isSelf ? '我的主页' : '个人主页'
}

export function ProfileExperience({
  profile,
  growth,
  relationship,
  initialTab,
  initialWorksTab = 'posts',
  initialCollectionTab = 'badges',
  initialPostsPage = 1,
  initialGroupId = '',
  wallFocusId,
  backgroundLikeSummary,
  initialBackgroundLikeListOpen = false,
  remarkEditor,
  canEditProfile,
  webAccountSettingsEnabled = false,
}: {
  profile: ProfileExperienceProfile
  growth: GrowthSummary
  relationship: ProfileExperienceRelationship
  initialTab?: ProfileTabKey
  initialWorksTab?: WorksTabKey
  initialCollectionTab?: CollectionTabKey
  initialPostsPage?: number
  initialGroupId?: string
  wallFocusId?: string
  backgroundLikeSummary: ProfileBackgroundLikeSummary
  initialBackgroundLikeListOpen?: boolean
  remarkEditor?: ReactNode
  canEditProfile: boolean
  webAccountSettingsEnabled?: boolean
}) {
  const { isSelf, isFriend, isBlocked, hasViewer, friendStatus } = relationship
  // 双向关注：followsViewer = 对方已关注我（用于「回关」按钮态）。
  const admission = formatAdmission(profile.createdAt)
  // 隐私开启只关闭「名单」入口；关注/粉丝数字继续展示给所有访问者。
  const canViewConnectionLists = profile.canViewConnectionLists !== false
  const [counts, setCounts] = useState({ following: profile.followingCount, followers: profile.followersCount })
  useEffect(() => {
    setCounts({ following: profile.followingCount, followers: profile.followersCount })
    if (!relationship.viewerId) return
    return observeQuickRelationshipChanges(change => {
      if (change.viewerId !== relationship.viewerId || !change.followDelta) return
      const delta = change.followDelta
      setCounts(current => ({
        following: profile.id === change.viewerId ? Math.max(0, current.following + delta) : current.following,
        followers: profile.id === change.targetId ? Math.max(0, current.followers + delta) : current.followers,
      }))
    })
  }, [profile.id, profile.followingCount, profile.followersCount, relationship.viewerId])
  const [tab, setTab] = useState<ProfileTabKey>(initialTab || 'works')
  const [worksTab, setWorksTab] = useState<WorksTabKey>(initialWorksTab)
  const [recentMessagesPage, setRecentMessagesPage] = useState(initialWorksTab === 'recent-messages' ? initialPostsPage : 1)
  const recentScope = useMemo(()=>({ownerId:profile.id,viewerId:relationship.viewerId || (isSelf ? profile.id : null)}),[profile.id,relationship.viewerId,isSelf])
  const canViewRecentMessages = isSelf || (!isBlocked && profile.privacy.showCheckInMessages !== false && profile.privacy.profileCheckInMessageWindow !== 'ONLY_ME'
    && profile.recordPreferences?.find(item=>item.key==='recent-messages')?.visible !== false)
  function selectWorksTab(next:WorksTabKey) {
    if (next===worksTab) return
    setWorksTab(next)
    try {
      const url=new URL(window.location.href)
      if(next==='recent-messages') {
        setRecentMessagesPage(1)
        url.searchParams.set('module','recent-messages')
        url.searchParams.delete('page')
      } else if(url.searchParams.get('module')==='recent-messages') {
        url.searchParams.delete('module')
        url.searchParams.delete('page')
      }
      window.history.replaceState(window.history.state,'',url.pathname+url.search+url.hash)
    } catch { /* state remains usable */ }
  }
  const [postToolbar, setPostToolbar] = useState<HTMLDivElement | null>(null)
  const [collectionTab, setCollectionTab] = useState<CollectionTabKey>(initialCollectionTab)
  const [visited, setVisited] = useState<ProfileTabKey[]>([initialTab || 'works'])
  const [avatarMenuOpen, setAvatarMenuOpen] = useState(false)
  const [avatarPreviewOpen, setAvatarPreviewOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const [headerStuck, setHeaderStuck] = useState(false)
  const wallAutoFocus = Boolean(wallFocusId)
  const rootRef = useRef<HTMLDivElement>(null)
  const pagerRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<HTMLDivElement>(null)
  const scrollMemory = useRef<Record<string, number>>({})
  const tabRef = useRef<ProfileTabKey>(tab)
  tabRef.current = tab

  // Keep the immersive transparent title only while the cover is still under
  // the sticky bar. Once the cover leaves, the bar must become fully opaque so
  // grid images can never show through the title or the section tabs.
  useEffect(() => {
    const update = () => {
      const root = rootRef.current
      if (!root) return
      const cover = root.querySelector<HTMLElement>('.profile-v2-cover')
      const topbar = root.querySelector<HTMLElement>('.profile-v2-topbar')
      const threshold = Math.max(8, (cover?.offsetHeight ?? 0) - (topbar?.offsetHeight ?? 52))
      const next = window.scrollY >= threshold
      // 状态未变化时不触发 React 更新，滚动回调保持同步以避免遮挡闪烁。
      setHeaderStuck((previous) => previous === next ? previous : next)
    }
    update()
    window.addEventListener('scroll', update, { passive: true })
    window.addEventListener('resize', update)
    return () => {
      window.removeEventListener('scroll', update)
      window.removeEventListener('resize', update)
    }
  }, [])

  // 留言墙可见性 = wallVisibility（PUBLIC/FRIENDS/CLOSED）+ 打卡消息隐私开关；
  // 服务端在 /api/profile-wall 上有同样的门控，这里只决定是否先渲染关闭态。
  const canViewWall = isSelf
    || (profile.wallVisibility === 'PUBLIC' && profile.privacy.showCheckInMessages !== false)
    || (profile.wallVisibility === 'FRIENDS' && isFriend && !isBlocked && profile.privacy.showCheckInMessages !== false)
  const publicAvatar = publicImageVariantUrl(profile.avatarUrl, 'avatar-md') || profile.avatarUrl
  const publicCover = publicImageVariantUrl(profile.backgroundUrl, 'large') || profile.backgroundUrl
  const joined = `${admission.date} 入院 · ${admission.days} 天`

  const selectTab = useCallback((next: ProfileTabKey, options: { scroll?: boolean } = {}) => {
    if (next === tabRef.current) return
    scrollMemory.current[tabRef.current] = window.scrollY
    setTab(next)
    setVisited((current) => (current.includes(next) ? current : [...current, next]))
    try {
      const url = new URL(window.location.href)
      if (next === 'works') url.searchParams.delete('tab')
      else url.searchParams.set('tab', next)
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    } catch { /* 历史记录不可写时不影响切换 */ }
    if (options.scroll === false) return
    window.requestAnimationFrame(() => {
      const remembered = scrollMemory.current[next]
      const barTop = tabsRef.current?.getBoundingClientRect().top ?? 0
      const headerOffset = (tabsRef.current?.offsetTop ?? 0) - 8
      if (remembered !== undefined && barTop < 80) window.scrollTo({ top: remembered, behavior: 'auto' })
      else if (barTop < 80) window.scrollTo({ top: Math.max(0, headerOffset), behavior: 'auto' })
    })
  }, [])

  // 横滑切换：只在明确横向且超过阈值时吞掉手势，纵向滚动完全不受影响。
  useEffect(() => {
    const node = pagerRef.current
    if (!node || typeof window === 'undefined') return undefined
    let tracking = false
    let locked: 'h' | 'v' | null = null
    let startX = 0
    let startY = 0
    let deltaX = 0
    const reset = () => {
      tracking = false
      locked = null
      deltaX = 0
      node.style.removeProperty('--profile-drag')
      node.removeAttribute('data-dragging')
    }
    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return reset()
      const target = event.target as HTMLElement | null
      // 轮播、勋章墙、图片预览、输入框等自身横向交互优先。
      if (target?.closest('[data-no-swipe],input,textarea,select,[contenteditable="true"],dialog')) return reset()
      tracking = true
      locked = null
      deltaX = 0
      startX = event.touches[0].clientX
      startY = event.touches[0].clientY
    }
    const onMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) return
      const dx = event.touches[0].clientX - startX
      const dy = event.touches[0].clientY - startY
      if (!locked) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return
        // 方向锁：横向明显大于纵向才归为横滑，斜向/纵向一律交给页面滚动。
        locked = Math.abs(dx) > Math.abs(dy) * 1.25 ? 'h' : 'v'
      }
      if (locked !== 'h') return
      if (Math.sign(dx) !== Math.sign(deltaX) && deltaX !== 0) {
        // 中途反向：重新以当前点为起点，避免累计出错误方向。
        startX = event.touches[0].clientX
        deltaX = 0
        return
      }
      deltaX = dx
      const atEdge = (dx > 0 && tabRef.current === TABS[0].key) || (dx < 0 && tabRef.current === TABS[TABS.length - 1].key)
      const applied = Math.max(-96, Math.min(96, dx * (atEdge ? 0.25 : 0.55)))
      node.style.setProperty('--profile-drag', `${applied}px`)
      node.setAttribute('data-dragging', 'true')
      if (event.cancelable) event.preventDefault()
    }
    const onEnd = () => {
      if (locked === 'h') {
        const index = TABS.findIndex((item) => item.key === tabRef.current)
        if (deltaX <= -60 && index < TABS.length - 1) selectTab(TABS[index + 1].key)
        else if (deltaX >= 60 && index > 0) selectTab(TABS[index - 1].key)
      }
      reset()
    }
    node.addEventListener('touchstart', onStart, { passive: true })
    node.addEventListener('touchmove', onMove, { passive: false })
    node.addEventListener('touchend', onEnd)
    node.addEventListener('touchcancel', onEnd)
    return () => {
      node.removeEventListener('touchstart', onStart)
      node.removeEventListener('touchmove', onMove)
      node.removeEventListener('touchend', onEnd)
      node.removeEventListener('touchcancel', onEnd)
    }
  }, [selectTab])

  useEffect(() => {
    if (!avatarMenuOpen && !moreOpen) return undefined
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setAvatarMenuOpen(false)
      setMoreOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [avatarMenuOpen, moreOpen])

  const openEditor = useCallback((section?: 'avatar') => {
    setAvatarMenuOpen(false)
    if (canEditProfile) {
      window.dispatchEvent(new CustomEvent('ecfc-open-profile-editor', { detail: { section } }))
      return
    }
    window.location.assign('/profile?edit=1')
  }, [canEditProfile])

  const onAvatarClick = () => {
    if (isSelf) setAvatarMenuOpen(true)
    else if (publicAvatar) setAvatarPreviewOpen(true)
  }

  const tabIndex = TABS.findIndex((item) => item.key === tab)
  const collectionModule = COLLECTION_TABS.find((item) => item.key === collectionTab)?.module || 'badges'

  return (
    <div className="profile-v2" ref={rootRef} data-own-profile={isSelf ? 'true' : 'false'} data-header-stuck={headerStuck ? 'true' : 'false'}>
      <div className="profile-v2-topbar">
        <Link href="/forum" className="profile-v2-topbar-button" aria-label="返回" scroll={false} onClick={event=>{if(event.button===0&&!event.metaKey&&!event.ctrlKey&&!event.altKey&&!event.shiftKey&&canGoBackFromPostProfile()){event.preventDefault();window.history.back()}}}>‹</Link>
        <span className="profile-v2-topbar-title">{roleLabel(isSelf)}</span>
        <div className="profile-v2-topbar-actions">
          <button type="button" className="profile-v2-topbar-button" aria-label="更多操作" aria-expanded={moreOpen} onClick={() => setMoreOpen((value) => !value)}>···</button>
        </div>
      </div>

      <header className={`profile-v2-cover${publicCover ? '' : ' is-default'}`}>
        {publicCover ? (
          <ProfileBackgroundImage
            sourceUrl={publicCover}
            desktopTransform={profile.backgroundDesktopTransform}
            mobileTransform={profile.backgroundMobileTransform}
          />
        ) : null}
        <div className="profile-v2-cover-shade" aria-hidden />
        {publicCover && backgroundLikeSummary ? (
          <div className="profile-v2-cover-like">
            <ProfileBackgroundLikeControl
              profileOwnerId={profile.id}
              isSelf={isSelf}
              hasViewer={hasViewer}
              canInteract={!isBlocked}
              initialSummary={backgroundLikeSummary}
              initialListOpen={initialBackgroundLikeListOpen}
            />
          </div>
        ) : null}

        <div className="profile-v2-identity">
          <button
            type="button"
            className="profile-v2-avatar"
            onClick={onAvatarClick}
            aria-label={isSelf ? '头像操作' : '查看头像'}
            aria-haspopup={isSelf ? 'menu' : 'dialog'}
          >
            <SafeAvatar src={publicAvatar} name={profile.displayName} uid={profile.uid} className="profile-v2-avatar-image" scene="profile" />
          </button>

          <div className="profile-v2-name-row">
            <h1 className="profile-v2-name">
              <UserDisplayName name={profile.displayName} uid={profile.uid} badges={profile.equippedBadges} badge={profile.equippedBadge} maxDisplay={7} showBadgeName={false} badgeInteraction={isSelf ? 'static' : 'interactive'} compact />
            </h1>
          </div>

          <div className="profile-v2-meta">
            <span className="profile-v2-uid">UID {formatUid(profile.uid)}</span>
            <span className="profile-v2-level">{growth.levelName}</span>
            {profile.genderLabel ? <span className="profile-v2-meta-item" data-profile-gender>性别 {profile.genderLabel}</span> : null}
            {profile.locationLabel ? <span className="profile-v2-meta-item" data-profile-region>{profile.locationLabel}</span> : null}
            {profile.ipRegion ? <span className="profile-v2-meta-item" data-profile-ip>IP {profile.ipRegion}</span> : null}
            <span className="profile-v2-meta-item">{joined}</span>
          </div>

          <div className="profile-v2-stats">
            {canViewConnectionLists ? (
              <>
                <Link className="profile-v2-stat" href={`/user/${formatUid(profile.uid)}/connections?tab=following`}>
                  <strong>{counts.following}</strong><span>关注</span>
                </Link>
                <Link className="profile-v2-stat" href={`/user/${formatUid(profile.uid)}/connections?tab=followers`}>
                  <strong>{counts.followers}</strong><span>粉丝</span>
                </Link>
              </>
            ) : (
              <>
                <span className="profile-v2-stat profile-v2-stat-private" title="该用户已隐藏关注与粉丝名单" aria-label={`关注 ${counts.following}，名单已隐藏`}>
                  <strong>{counts.following}</strong><span>关注</span>
                </span>
                <span className="profile-v2-stat profile-v2-stat-private" title="该用户已隐藏关注与粉丝名单" aria-label={`粉丝 ${counts.followers}，名单已隐藏`}>
                  <strong>{counts.followers}</strong><span>粉丝</span>
                </span>
              </>
            )}
          </div>

          {profile.bio.trim() ? <p className="profile-v2-bio">{profile.bio}</p> : null}

          {isSelf ? (
            <div className="profile-v2-actions" data-profile-avatar-frame-entry="true">
              <Link className="profile-v2-action" href="/profile/avatar-frames">我的头像框</Link>
            </div>
          ) : null}

          <div className="profile-v2-growth">
            <div className="profile-v2-growth-label">
              <span>成长经验</span>
              <span>{growth.experience} / {growth.nextRequiredExp ?? growth.experience} EXP</span>
            </div>
            <div className="profile-v2-growth-track">
              <i style={{ width: `${Math.max(0, Math.min(100, growth.progressPercent))}%` }} />
            </div>
          </div>

          {/* 自己的主页不再显示独立「编辑资料」按钮：入口在头像菜单与右上角更多菜单。 */}
          {!isSelf ? (
          <div className="profile-v2-actions">
<FriendProfileActions
                targetUserId={profile.id}
                viewerId={relationship.viewerId}
                targetUid={profile.uid}
                publicLiveCount={profile.publicLiveCount}
                hasViewer={hasViewer}
                initialIsBlocked={isBlocked}
                initialIsFollowed={relationship.isFollowed}
                followsViewer={relationship.followsViewer ?? false}
                targetName={profile.displayName}
                targetAvatarUrl={profile.avatarUrl}
                remarkEditor={remarkEditor && isFriend && !isBlocked ? remarkEditor : null}
              />
          </div>
          ) : null}
        </div>
      </header>

      <div className="profile-v2-tabs" ref={tabsRef} role="tablist" aria-label="个人主页板块">
        {TABS.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={tab === item.key}
            className={`profile-v2-tab${tab === item.key ? ' is-active' : ''}`}
            onClick={() => selectTab(item.key)}
          >
            {item.label}
          </button>
        ))}
        <span className="profile-v2-tabs-indicator" style={{ transform: `translateX(${tabIndex * 100}%)` }} aria-hidden />
      </div>

      <div
        className="profile-v2-pager"
        ref={pagerRef}
        style={{ ['--profile-panel-index' as string]: String(tabIndex) }}
      >
        {visited.includes('works') ? (
          <section className="profile-v2-panel" data-panel="works" hidden={tab !== 'works'} aria-hidden={tab !== 'works'}>
            <div className="profile-v2-works-header" data-no-swipe>
              <div className="profile-v2-subtabs" role="tablist" aria-label="作品分类">
                {WORKS_TABS.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={worksTab === item.key}
                    className={`profile-v2-subtab${worksTab === item.key ? ' is-active' : ''}`}
                    onClick={() => selectWorksTab(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {isSelf && worksTab === 'posts' ? <div className="profile-v2-post-toolbar" ref={setPostToolbar} /> : null}
            </div>
            {worksTab === 'posts' ? (
              <ProfilePanelBoundary label="帖子">
                <PostsGrid uid={formatUid(profile.uid)} isSelf={isSelf} initialPage={initialPostsPage} initialGroupId={initialGroupId} toolbar={postToolbar} />
              </ProfilePanelBoundary>
            ) : worksTab === 'salon' ? (
              <ProfilePanelBoundary label="沙龙">
                <div data-no-swipe>
                  <PublicUserModules uid={formatUid(profile.uid)} isSelf={isSelf} visibleModules={['salon']} initialModule="salon" hideTabBar />
                </div>
              </ProfilePanelBoundary>
            ) : worksTab === 'recent-messages' ? (
              tab === 'works' ? <ProfilePanelBoundary label="挂号留言">
                <div data-no-swipe className="min-w-0">
                  {isSelf ? <div className="profile-v2-more justify-end"><Link href="/settings/privacy" className="text-sm font-semibold text-[var(--primary)]">设置挂号留言可见范围</Link></div> : null}
                  {canViewRecentMessages ? <PublicUserModules
                    key={JSON.stringify([recentScope.ownerId,recentScope.viewerId,profile.uid,profile.privacy.profileCheckInMessageWindow])}
                    uid={formatUid(profile.uid)} isSelf={isSelf}
                    visibleModules={['recent-messages']} recordPreferences={profile.recordPreferences}
                    initialModule="recent-messages" initialPage={recentMessagesPage} hideTabBar embeddedRecentScope={recentScope}
                    onRecentPageChange={setRecentMessagesPage} />
                    : <p className="profile-v2-placeholder">该用户暂未公开挂号留言。</p>}
                </div>
              </ProfilePanelBoundary> : null
            ) : (
              <ProfilePanelBoundary label="贝多芬与我">
                <StudioWorks uid={formatUid(profile.uid)} />
              </ProfilePanelBoundary>
            )}
          </section>
        ) : null}

        {visited.includes('collection') ? (
          <section className="profile-v2-panel" data-panel="collection" hidden={tab !== 'collection'} aria-hidden={tab !== 'collection'}>
            <div className="profile-v2-subtabs" role="tablist" aria-label="收藏馆分类">
              {COLLECTION_TABS.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="tab"
                  aria-selected={collectionTab === item.key}
                  className={`profile-v2-subtab${collectionTab === item.key ? ' is-active' : ''}`}
                  onClick={() => setCollectionTab(item.key)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div data-no-swipe>
              <PublicUserModules
                key={collectionTab}
                uid={formatUid(profile.uid)}
                isSelf={isSelf}
                visibleModules={[collectionModule]}
                initialModule={COLLECTION_TABS.find((item) => item.key === collectionTab)!.module}
                hideTabBar
              />
            </div>
          </section>
        ) : null}

        {/* 留言墙保留旧锚点 id：好友操作条与外部链接仍可通过 #profile-wall 定位。 */}
        {visited.includes('wall') ? (
          <section id="profile-wall" className="profile-v2-panel min-w-0 scroll-mt-24" data-panel="wall" hidden={tab !== 'wall'} aria-hidden={tab !== 'wall'}>
            {canViewWall ? (
              <ProfileWall receiverUid={profile.uid} isOwner={isSelf} focusId={wallFocusId} compact focusComposer={wallAutoFocus} />
            ) : (
              <p className="profile-v2-wall-closed">
                {profile.wallVisibility === 'FRIENDS' ? '该成员的留言墙仅对好友展示。' : '该成员暂未开放留言墙展示。'}
              </p>
            )}
          </section>
        ) : null}
      </div>

      {avatarMenuOpen ? (
        <AvatarActionSheet
          isSelf={isSelf}
          canChangeAvatar={canEditProfile}
          onClose={() => setAvatarMenuOpen(false)}
          onEdit={() => openEditor()}
          onChangeAvatar={() => openEditor('avatar')}
        />
      ) : null}

      {avatarPreviewOpen && publicAvatar ? (
        <div className="profile-v2-preview" role="dialog" aria-modal="true" aria-label="头像预览" onClick={() => setAvatarPreviewOpen(false)}>
          <img src={publicAvatar} alt={profile.displayName} />
          <button type="button" onClick={() => setAvatarPreviewOpen(false)} aria-label="关闭头像预览">×</button>
        </div>
      ) : null}

      {moreOpen ? (
        <MoreMenu
          isSelf={isSelf}
          uid={formatUid(profile.uid)}
          userId={profile.id}
          webAccountSettingsEnabled={webAccountSettingsEnabled}
          onClose={() => setMoreOpen(false)}
        />
      ) : null}
    </div>
  )
}

function AvatarActionSheet({ isSelf, canChangeAvatar, onClose, onEdit, onChangeAvatar }: {
  isSelf: boolean
  canChangeAvatar: boolean
  onClose: () => void
  onEdit: () => void
  onChangeAvatar: () => void
}) {
  return (
    <div className="profile-v2-sheet-layer" role="dialog" aria-modal="true" aria-label="头像操作" onClick={onClose}>
      <div className="profile-v2-sheet" onClick={(event) => event.stopPropagation()}>
        <p className="profile-v2-sheet-title">头像</p>
        {isSelf && canChangeAvatar ? (
          <>
            <button type="button" onClick={onEdit}>编辑资料</button>
            <button type="button" onClick={onChangeAvatar}>更换头像</button>
          </>
        ) : null}
        <button type="button" className="is-cancel" onClick={onClose}>取消</button>
      </div>
    </div>
  )
}

function MoreMenu({ isSelf, uid, userId, onClose, webAccountSettingsEnabled }: {
  isSelf: boolean
  uid: string
  userId: string
  onClose: () => void
  webAccountSettingsEnabled: boolean
}) {
  const [copied, setCopied] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutFailed, setLogoutFailed] = useState(false)
  const logoutPending = useRef(false)
  async function logout() {
    if (openWebAccountLogoutSelection()) return
    if (!isSelf || logoutPending.current) return
    logoutPending.current = true
    setLoggingOut(true)
    setLogoutFailed(false)
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', cache: 'no-store' })
      if (!response.ok) throw new Error('Logout request failed')
    } catch {
      logoutPending.current = false
      setLoggingOut(false)
      setLogoutFailed(true)
      return
    }
    // The session is already cleared. A browser cache or sync failure must not block leaving.
    try { await clearNavigationCache() } catch { /* Best effort. */ }
    try {
      if ('BroadcastChannel' in window) {
        const channel = new BroadcastChannel('eason-private-sync:' + userId)
        channel.postMessage({ type: 'logout', userId })
        channel.close()
      }
    } catch { /* Best effort. */ }
    window.location.replace('/login')
  }
  const share = async () => {
    const url = `${window.location.origin}/user/${uid}`
    try {
      if (navigator.share) await navigator.share({ title: '私家E院 个人主页', url })
      else {
        await navigator.clipboard.writeText(url)
        setCopied(true)
      }
    } catch { /* 用户取消分享 */ }
  }
  return (
    <div className="profile-v2-menu-layer" role="dialog" aria-modal="true" aria-label="更多操作" onClick={onClose}>
      <div className="profile-v2-menu" onClick={(event) => event.stopPropagation()}>
        <button type="button" onClick={() => { void share() }}>{copied ? '链接已复制' : '分享主页'}</button>
        {isSelf ? <Link href={`/user/${uid}`} onClick={onClose}>查看公开主页</Link> : null}
        {isSelf ? <Link href="/profile?edit=1" onClick={onClose}>编辑资料</Link> : null}
        {isSelf ? <Link href="/me/history" onClick={onClose}>最近足迹</Link> : null}
        {isSelf ? <Link href="/profile/stickers" onClick={onClose}>我的表情包</Link> : null}
        {isSelf ? <Link href="/music/live/me" onClick={onClose}>我的现场</Link> : null}
        {isSelf ? <Link href="/settings/privacy" onClick={onClose}>隐私设置</Link> : null}
        {isSelf && webAccountSettingsEnabled ? <a href="/settings/accounts" onClick={onClose}>切换账号</a> : null}
        {isSelf ? (
          <>
            <button type="button" className="is-logout" disabled={loggingOut} onClick={() => { void logout() }}>
              {loggingOut ? "退出中…" : "退出登录"}
            </button>
            {logoutFailed ? <p className="profile-v2-logout-error" role="alert">退出登录失败，请重试。</p> : null}
          </>
        ) : <button type="button" className="is-cancel" onClick={onClose}>取消</button>}
      </div>
    </div>
  )
}

function PostsGrid({ uid, isSelf, initialPage = 1, initialGroupId = '', toolbar }: { uid: string; isSelf: boolean; initialPage?: number; initialGroupId?: string; toolbar: HTMLDivElement | null }) {
  const [state, setState] = useState<{ loading: boolean; failed: boolean; items: PostCard[]; pagination?: PostPage['pagination']; groups: PostGroup[]; profilePostWindow?: ProfilePostWindow | null }>({
    loading: true, failed: false, items: [], groups: [],
  })
  const defaultGroupId = initialGroupId || UNGROUPED
  const [groupId, setGroupId] = useState(defaultGroupId)
  const [page, setPage] = useState(initialPage)
  const [hasMore, setHasMore] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const sentinelRef = useRef<HTMLDivElement | null>(null)
  const requestId = useRef(0)
  const nextPageRequested = useRef(false)
  const restoreScroll = useRef<number | undefined>(undefined)
  const positionGeneration = useRef(currentProfilePositionGeneration())
  const checkedPosition = useRef(false)
  const activeRequest = useRef<AbortController | null>(null)
  const activePostRevision = useRef<string | undefined>(undefined)
  const visitorWorkContainer = useRef<HTMLDivElement | null>(null)
  const deletedPosts = useRef(new Set<string>())
  const visibilityEpoch = useRef(0)
  const visibilityEdits = useRef(new Map<string, { epoch: number; visibility: PostCard['visibility'] }>())
  const [visibilityStatus, setVisibilityStatus] = useState('')
  useEffect(() => {
    if (!visibilityStatus) return
    const timer = window.setTimeout(() => setVisibilityStatus(''), 3500)
    return () => window.clearTimeout(timer)
  }, [visibilityStatus])

  const watchedVideoKey = isSelf ? state.items.filter((item) =>
    item.videoProcessingStatus === 'PROCESSING' || item.videoProcessingStatus === 'WAITING_REVIEW',
  ).map(({ id }) => id).join(',') : ''

  useEffect(() => {
    if (!watchedVideoKey) return
    const ids = watchedVideoKey.split(',')
    let offset = 0
    let timer: number | undefined
    let inFlight: AbortController | undefined
    let disposed = false
    const clear = () => {
      window.clearTimeout(timer)
      inFlight?.abort()
      inFlight = undefined
    }
    const schedule = (delay: number) => {
      window.clearTimeout(timer)
      if (!disposed && document.visibilityState === 'visible') timer = window.setTimeout(() => void update(), delay)
    }
    const update = async () => {
      if (disposed || inFlight || document.visibilityState !== 'visible') return
      const controller = new AbortController()
      inFlight = controller
      const limit = window.setTimeout(() => controller.abort(), 8000)
      const batch = ids.slice(offset, offset + PROFILE_VIDEO_BATCH_SIZE)
      offset = offset + PROFILE_VIDEO_BATCH_SIZE < ids.length ? offset + PROFILE_VIDEO_BATCH_SIZE : 0
      try {
        const query = new URLSearchParams({module: 'video-status', ids: batch.join(',')})
        const response = await fetch(`/api/users/${uid}/public-modules?${query}`, {
          cache: 'no-store', signal: controller.signal,
        })
        if (!response.ok) return
        const data = await response.json() as {items: Array<Pick<PostCard,
          'id' | 'publicationStatus' | 'publishedAt' | 'media' | 'mediaCount' | 'hasLivePhoto'
        > & {videoProcessingStatus: ProfileVideoStatus | null}>}
        if (disposed || controller.signal.aborted) return
        const snapshots = new Map(data.items.map((item) => [item.id, item]))
        setState((previous) => {
          let changed = false
          const items = previous.items.map((item) => {
            const snapshot = snapshots.get(item.id)
            if (!snapshot || (item.videoProcessingStatus !== 'PROCESSING' && item.videoProcessingStatus !== 'WAITING_REVIEW')) return item
            const status = snapshot.videoProcessingStatus ?? undefined
            if (status === item.videoProcessingStatus && snapshot.publicationStatus === item.publicationStatus
              && snapshot.mediaCount === item.mediaCount && snapshot.media[0]?.coverUrl === item.media[0]?.coverUrl) return item
            changed = true
            return { ...item, ...snapshot, videoProcessingStatus: status,
              isArtisticTextCover: snapshot.mediaCount ? false : item.isArtisticTextCover }
          })
          return changed ? { ...previous, items } : previous
        })
      } catch {
        // Keep the last real state; retry at the normal cadence.
      } finally {
        window.clearTimeout(limit)
        if (inFlight === controller) {
          inFlight = undefined
          schedule(20_000)
        }
      }
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') schedule(0)
      else clear()
    }
    schedule(20_000)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      disposed = true
      clear()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [uid, watchedVideoKey])

  const rememberPosition = useCallback(() => {
    if (!isSelf || positionGeneration.current !== currentProfilePositionGeneration() ||
      state.loading || state.failed || loadingMore || !state.pagination) return
    saveProfilePosition(uid, groupId, state.pagination.page, window.scrollY)
  }, [isSelf, state.loading, state.failed, state.pagination, loadingMore, uid, groupId])

  useEffect(() => {
    window.addEventListener('pagehide', rememberPosition)
    return () => window.removeEventListener('pagehide', rememberPosition)
  }, [rememberPosition])

  useEffect(() => {
    if (restoreScroll.current === undefined || loadingMore || state.loading || state.failed) return
    const scrollY = restoreScroll.current
    const frame = window.requestAnimationFrame(() => {
      restoreScroll.current = undefined
      window.scrollTo({ top: scrollY, behavior: 'auto' })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [loadingMore, state.loading, state.failed])

  const loadPage = useCallback((targetPage: number, targetGroupId: string, append: boolean, replayFrom?: number, retainVisible = false) => {
    activeRequest.current?.abort()
    const controller = new AbortController()
    activeRequest.current = controller
    nextPageRequested.current = true
    const current = ++requestId.current
    const requestVisibilityEpoch = visibilityEpoch.current
    setLoadingMore(true)
    if (!append && !retainVisible) {
      activePostRevision.current = undefined
      setState((previous) => ({ ...previous, items: [], groups: isSelf ? previous.groups : [], profilePostWindow: undefined, loading: true, failed: false }))
    }
    const fetchPage = async (pageNumber: number) => {
      const query = new URLSearchParams({ module: 'posts', postsPage: String(pageNumber) })
      if (targetGroupId) query.set('groupId', targetGroupId)
      const response = await fetch(`/api/users/${uid}/public-modules?${query.toString()}`, {
        cache: 'no-store', signal: controller.signal,
      })
      if (!response.ok) throw new Error('load failed')
      return await response.json() as PostPage
    }
    const fetchCurrent = async () => {
      if (replayFrom === undefined || replayFrom >= targetPage) return fetchPage(targetPage)
      const first = await fetchPage(replayFrom)
      const last = Math.min(targetPage, first.pagination?.totalPages ?? replayFrom)
      const numbers = Array.from({ length: Math.max(0, last - replayFrom) }, (_, index) => replayFrom + index + 1)
      const pages = [first]
      for (let index = 0; index < numbers.length; index += 3) {
        pages.push(...await Promise.all(numbers.slice(index, index + 3).map(fetchPage)))
      }
      const unique = new Map(pages.flatMap((entry) => entry.items || []).map((item) => [item.id, item]))
      return { ...first, items: [...unique.values()], pagination: pages.at(-1)?.pagination ?? first.pagination }
    }
    void fetchCurrent().then((data) => {
      if (controller.signal.aborted || current !== requestId.current) return
      const revision = data.profilePostRevision
      const sameRevision = revision !== undefined && activePostRevision.current === revision
      if (!isSelf && append && activePostRevision.current !== undefined && revision !== undefined && !sameRevision) {
        setState({ loading: true, failed: false, items: [], groups: [] })
        activePostRevision.current = undefined
        nextPageRequested.current = false
        setLoadingMore(false)
        setPage(1)
        return
      }
      activePostRevision.current = revision
      if (visitorWorkContainer.current) visitorWorkContainer.current.style.visibility = ''
      const fresh = (data.items || []).filter((item) => !deletedPosts.current.has(item.id)).map((item) => {
        const edit = visibilityEdits.current.get(item.id)
        return edit && edit.epoch > requestVisibilityEpoch
          ? { ...item, visibility: edit.visibility, isPrivate: edit.visibility === 'PRIVATE' }
          : item
      })
      setState((previous) => ({
        loading: false, failed: false, pagination: data.pagination, groups: data.groups || [], profilePostWindow: data.profilePostWindow,
        items: append && (isSelf || sameRevision) ? [...previous.items, ...fresh.filter((item) => !previous.items.some((existing) => existing.id === item.id))] : fresh,
      }))
      const loadedPage = data.pagination?.page ?? targetPage
      setHasMore(Boolean(data.pagination && loadedPage < data.pagination.totalPages))
      nextPageRequested.current = false
      setLoadingMore(false)
    }).catch(() => {
      if (controller.signal.aborted || current !== requestId.current) return
      if (!append) {
        if (visitorWorkContainer.current) visitorWorkContainer.current.style.visibility = ''
        setState((previous) => ({ ...previous, loading: false, failed: true }))
      }
      nextPageRequested.current = false
      setLoadingMore(false)
      if (append) setHasMore(false)
    })
  }, [uid, isSelf])

  useEffect(() => {
    if (isSelf) return
    const suspend = () => {
      requestId.current += 1
      activeRequest.current?.abort()
      if (visitorWorkContainer.current) visitorWorkContainer.current.style.visibility = 'hidden'
    }
    const revalidate = () => {
      if (document.visibilityState === 'hidden') { suspend(); return }
      if (page === 1) loadPage(1, groupId, false)
      else setPage(1)
    }
    document.addEventListener('visibilitychange', revalidate)
    const onPageShow = (event: PageTransitionEvent) => { if (event.persisted) revalidate() }
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('pagehide', suspend)
    return () => {
      document.removeEventListener('visibilitychange', revalidate)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('pagehide', suspend)
    }
  }, [groupId, isSelf, loadPage, page])

  useEffect(() => {
    let replayTo = page
    let replayFrom: number | undefined
    if (!checkedPosition.current) {
      // Persist only view coordinates for the confirmed owner, never post payloads.
      clearLegacyProfileSnapshots()
      const previouslyDeleted = consumeDeletedPostId()
      if (previouslyDeleted) deletedPosts.current.add(previouslyDeleted)
      checkedPosition.current = true
      const saved = isSelf ? readProfilePosition(uid, groupId) : undefined
      if (saved && page === initialPage) {
        replayTo = Math.min(saved.page, initialPage + MAX_PROFILE_REPLAY_PAGES - 1)
        if (replayTo >= page) {
          replayFrom = initialPage
          restoreScroll.current = saved.scrollY
        }
      }
    }
    loadPage(replayFrom === undefined ? page : replayTo, groupId, replayFrom === undefined && page > initialPage, replayFrom)
    return () => {
      requestId.current += 1
      activeRequest.current?.abort()
      // StrictMode's first setup/cleanup has not completed the initial restore.
      if (restoreScroll.current !== undefined) checkedPosition.current = false
    }
  }, [groupId, page, loadPage, initialPage, isSelf, uid])

  // The observer and short-page timer can fire in the same React batch. Reserve
  // the next page synchronously so two callbacks cannot skip a page.
  const requestNextPage = useCallback(() => {
    if (nextPageRequested.current || loadingMore || !hasMore || state.loading || state.failed) return
    nextPageRequested.current = true
    setPage(value => state.pagination?.page === undefined ? value + 1 : state.pagination.page + 1)
  }, [loadingMore, hasMore, state.loading, state.failed, state.pagination?.page])

  // 无限滚动：接近底部自动加载下一批；首屏不足时继续补齐。
  useEffect(() => {
    const node = sentinelRef.current
    if (!node || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[0]
      if (entry?.isIntersecting) requestNextPage()
    }, { rootMargin: '600px 0px' })
    observer.observe(node)
    return () => observer.disconnect()
  // Fast responses can batch loading=true/false into one render. Reobserve
  // after appended rows even when the loading flag never visibly changes.
  }, [requestNextPage, state.items.length, state.pagination?.page])

  // 首批内容填不满视口且还有更多时自动继续，避免出现半屏空白网格。
  useEffect(() => {
    if (state.loading || state.failed || loadingMore || !hasMore) return
    if (document.documentElement.scrollHeight < window.innerHeight * 1.5) {
      const timer = window.setTimeout(requestNextPage, 120)
      return () => window.clearTimeout(timer)
    }
  }, [state.items, state.loading, state.failed, loadingMore, hasMore, requestNextPage])

  const groups = useMemo(() => state.groups || [], [state.groups])
  const [batchMode, setBatchMode] = useState(false)
  const batchExitAnchor = useRef<{ grid: HTMLElement; top: number } | null>(null)
  const [collectionCreateOpen, setCollectionCreateOpen] = useState(false)
  const collectionMetadataEpoch = useRef(0)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [deleteIds, setDeleteIds] = useState<string[]>([])
  const [deleting, setDeleting] = useState(false)
  const deletePending = useRef(false)
  const [deleteNotice, setDeleteNotice] = useState('')
  const [deleteError, setDeleteError] = useState('')
  const visibleIds = state.items.slice(0, 100).map((post) => post.id)
  const selectedPost = selectedIds.length === 1 ? state.items.find((post) => post.id === selectedIds[0] && post.publicationStatus !== 'CANCELLED') : undefined
  const allVisibleSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id))

  function rememberNewGroup(group: ProfilePostGroupView) {
    collectionMetadataEpoch.current += 1
    setState(previous => ({ ...previous, groups: [...previous.groups.filter(item => item.id !== group.id), { ...group, postCount: 0 }] }))
  }

  function applyGroupChange(result: { mode: 'add'|'remove'; target: string; ids: string[]; moved: number; skipped: number }) {
    if (!result.moved) return
    const epoch = ++collectionMetadataEpoch.current
    // Reconcile server-chosen covers and counts without replacing loaded cards or pagination.
    const query = new URLSearchParams({module:'posts',postsPage:'1',groupId:UNGROUPED})
    void fetch('/api/users/' + encodeURIComponent(uid) + '/public-modules?' + query.toString(), {cache:'no-store'})
      .then(response => response.ok ? response.json() as Promise<PostPage> : null)
      .then(payload => {
        if (epoch !== collectionMetadataEpoch.current || !payload?.groups) return
        setState(previous=>({...previous,groups:payload.groups ?? previous.groups}))
      }).catch(()=>{})
    if (result.skipped) return
    const wanted = new Set(result.ids)
    const target = result.mode === 'add' ? result.target : null
    setState(previous => {
      const changes = previous.items.filter(post => wanted.has(post.id) && (
        result.mode === 'add' ? post.userPostGroupId !== target : post.userPostGroupId === result.target
      ))
      if (changes.length !== result.moved) return previous
      const byGroup = new Map<string,number>()
      for (const post of changes) {
        if (post.userPostGroupId) byGroup.set(post.userPostGroupId, (byGroup.get(post.userPostGroupId) ?? 0) - 1)
      }
      if (target) byGroup.set(target, (byGroup.get(target) ?? 0) + result.moved)
      const changedIds = new Set(changes.map(post => post.id))
      const firstCover = changes.find(post=>post.visibility==='PUBLIC' && post.media.some(image=>image.coverUrl))?.media.find(image=>image.coverUrl)?.coverUrl
      const stays = (groupId === UNGROUPED ? null : groupId) === target
      return {
        ...previous,
        items: stays ? previous.items.map(post=>changedIds.has(post.id)?{...post,userPostGroupId:target}:post)
          : previous.items.filter(post=>!changedIds.has(post.id)),
        groups: previous.groups.map(group=>{
          const delta = byGroup.get(group.id)
          if (!delta) return group
          const postCount = Math.max(0,(group.postCount ?? 0)+delta)
          return {...group,postCount,coverUrl:postCount===0?null:group.coverUrl || (group.id===target ? firstCover : null)}
        }),
      }
    })
  }

  function openDelete(ids: string[]) {
    if (!isSelf || deletePending.current || !ids.length) return
    setDeleteNotice('')
    setDeleteError('')
    setDeleteIds(ids)
  }

  async function confirmDelete() {
    if (!isSelf || deletePending.current || !deleteIds.length) return
    deletePending.current = true
    setDeleting(true)
    setDeleteError('')
    try {
      const response = await fetch('/api/users/me/posts/bulk-delete', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ postIds: deleteIds }),
      })
      const result = await response.json() as { message?: string; deletedIds?: string[]; alreadyDeletedIds?: string[] }
      if (!response.ok) throw new Error(result.message || '删除失败，请重试')
      const confirmed = new Set([...(result.deletedIds || []), ...(result.alreadyDeletedIds || [])].filter((id) => deleteIds.includes(id)))
      if (!confirmed.size) throw new Error(result.message || '未能删除所选帖子，请重试')
      confirmed.forEach((id) => {
        deletedPosts.current.add(id)
        try { removePostFromProfileWorksCaches(id) } catch { /* Storage can be disabled. */ }
        notifyForumDiscoveryPostDeleted(id)
      })
      setSelectedIds((previous) => previous.filter((id) => !confirmed.has(id)))
      setState((previous) => ({ ...previous, items: previous.items.filter((post) => !confirmed.has(post.id)) }))
      setDeleteIds([])
      const failed = deleteIds.length - confirmed.size
      const count = (result.deletedIds || []).filter((id) => confirmed.has(id)).length
      setDeleteNotice(count ? `已删除 ${count} 篇帖子` : `${confirmed.size} 篇帖子已删除`)
      if (failed) setDeleteError(`${failed} 篇帖子未删除，请重试`)
      loadPage(state.pagination?.page ?? page, groupId, false, initialPage, true)
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : '删除未确认，请重试')
    } finally {
      deletePending.current = false
      setDeleting(false)
    }
  }

  function finishBatch() {
    const root = visitorWorkContainer.current
    const grid = root?.querySelector<HTMLElement>('.profile-v2-grid')
    const toolbar = root?.querySelector<HTMLElement>('[data-profile-batch-toolbar]')
    if (grid && toolbar) {
      const top = grid.getBoundingClientRect().top
      if (top < toolbar.getBoundingClientRect().bottom) batchExitAnchor.current = { grid, top }
    }
    setBatchMode(false)
    setSelectedIds([])
  }

  useLayoutEffect(() => {
    if (batchMode) return
    const anchor = batchExitAnchor.current
    batchExitAnchor.current = null
    if (!anchor?.grid.isConnected) return
    const delta = anchor.grid.getBoundingClientRect().top - anchor.top
    if (Math.abs(delta) > 1) window.scrollBy({ top: delta, behavior: 'instant' })
  }, [batchMode])

  function profilePostReturnTo() {
    const path = typeof window !== 'undefined' && window.location.pathname === '/profile' ? '/profile' : `/user/${uid}`
    const query = new URLSearchParams()
    if (groupId !== UNGROUPED) query.set('groupId', groupId)
    if (initialPage > 1) query.set('postsPage', String(initialPage))
    return path + (query.size ? `?${query}` : '')
  }

  const selectGroup = useCallback((target: string) => {
    if (deletePending.current) return
    setPage(1); setHasMore(true); setGroupId(target)
    setSelectedIds([]); setBatchMode(false)
  }, [])

  const toggleSelected = useCallback((postId: string) => {
    setSelectedIds((previous) => previous.includes(postId) ? previous.filter((id) => id !== postId) : previous.length < 100 ? [...previous, postId] : previous)
  }, [])

  return (
    <div ref={visitorWorkContainer} className="profile-v2-works" data-profile-batch-active={batchMode && isSelf ? true : undefined}>
      {isSelf && toolbar ? createPortal(<>
        <button type="button" aria-label="新建合集" aria-haspopup="dialog"
          title="新建合集" aria-expanded={collectionCreateOpen} disabled={deleting}
          onClick={() => setCollectionCreateOpen(true)}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3 8V6a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v6m-3-3h6" /></svg>
        </button>
        <button type="button" aria-label="管理帖子"
          title="管理帖子" aria-pressed={batchMode} disabled={deleting || batchMode}
          onClick={() => { setBatchMode(true); setSelectedIds([]) }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 6 2 2 3-4m3 3h10M3 13h4m4 0h10M3 19h4m4 0h10" /></svg>
        </button>
      </>, toolbar) : null}
      {isSelf ? <ProfileCollectionCreateDialog open={collectionCreateOpen} onClose={() => setCollectionCreateOpen(false)}
        onCreated={rememberNewGroup} /> : null}
      {isSelf && batchMode ? (
        <ProfilePostBatchBar
          groupId={groupId === UNGROUPED ? '' : groupId}
          selectedIds={selectedIds}
          groups={groups}
          deleting={deleting}
          selectionControls={<div className={collectionStyles.batchSelectionControls}>
            <label>
              <input type="checkbox" checked={allVisibleSelected} disabled={deleting || !visibleIds.length}
                onChange={() => setSelectedIds(allVisibleSelected ? [] : visibleIds)} /> {state.items.length > 100 ? '选择前 100 篇' : '全选已载入'}
            </label>
            {selectedPost && !deleting ? <Link href={postEditHref(selectedPost.id, profilePostReturnTo())} onClick={rememberPosition}>编辑帖子</Link> : null}
          </div>}
          onClear={() => setSelectedIds([])}
          onDone={applyGroupChange}
          onCreated={rememberNewGroup}
          onDelete={() => openDelete(selectedIds)}
          onExit={finishBatch}
        />
      ) : null}
      <ProfilePostCollectionCards
        groups={groups}
        activeGroupId={groupId}
        isSelf={isSelf}
        uid={uid}
        onSelect={selectGroup}
        onChanged={() => loadPage(1, groupId, false)}
        manageOpen={groups.length ? undefined : false}
      />
      {groups.length ? (
        <div className="profile-v2-chips" data-no-swipe>
          <button type="button" className={groupId === UNGROUPED ? 'is-active' : ''} onClick={() => selectGroup(UNGROUPED)}>未分组</button>
          {groups.map((group) => (
            <button key={group.id} type="button" className={groupId === group.id ? 'is-active' : ''} onClick={() => selectGroup(group.id)}>{group.name}</button>
          ))}
        </div>
      ) : null}
      {state.loading && !state.items.length ? <p className="profile-v2-placeholder">正在加载作品…</p> : null}
      {state.failed && !state.items.length ? (
        <>
          <p className="profile-v2-placeholder">作品加载失败，请稍后重试。</p>
          <div className="profile-v2-more"><button type="button" onClick={() => loadPage(page, groupId, false)}>重试</button></div>
        </>
      ) : null}
      {!state.loading && !state.failed && !state.items.length && state.profilePostWindow !== 'ONLY_ME' ? <p className="profile-v2-placeholder">{state.profilePostWindow && state.profilePostWindow !== 'ALL' ? '这个范围内暂无可展示的帖子' : '还没有发布作品'}</p> : null}

      {deleteNotice ? <p role="status" className="profile-v2-hint">{deleteNotice}</p> : null}
      {deleteError && !deleteIds.length ? <p role="alert" className="profile-post-batch-error">{deleteError}</p> : null}
      {deleteIds.length > 0 ? createPortal(<ConfirmDialog open title="删除帖子"
        description={`确定删除这 ${deleteIds.length} 篇帖子？删除后无法恢复。`}
        confirmLabel="确认删除" loading={deleting} error={deleteError}
        onConfirm={() => void confirmDelete()} onCancel={() => { if (!deletePending.current) { setDeleteIds([]); setDeleteError('') } }} />, document.body) : null}
      {visibilityStatus && <p role="status" className="profile-v2-private-status">{visibilityStatus}</p>}
      <div className="profile-v2-grid">
        {state.items.map((post) => {
          const coverCandidates = post.media.flatMap(row => row.coverCandidates?.length ? row.coverCandidates : [row.coverUrl]).filter(Boolean)
          const cover = coverCandidates[0]
          const multi = post.mediaCount > 1
          const caption = post.title.trim() || post.content.trim().slice(0, 60)
          const art = !cover && post.isArtisticTextCover
          const cardClassName = art ? 'profile-v2-cell profile-v2-cell--art' : 'profile-v2-cell'
          const cardBody = <>
                {post.videoProcessingStatus && <span className="absolute left-2 top-2 z-10 rounded bg-slate-900 px-2 py-1 text-xs text-white">{post.videoProcessingStatus === 'FAILED' ? '视频处理失败' : post.videoProcessingStatus === 'WAITING_REVIEW' ? '待审核' : '视频处理中'}</span>}
                {cover ? (
                  <PostMediaCoverImage candidates={coverCandidates} alt="" className="profile-v2-cell-image" loading="lazy" style={{ aspectRatio: COVER_RATIO }}
                    fallback={<span className="profile-v2-cell-text" style={{ aspectRatio: COVER_RATIO }} aria-label="媒体封面暂不可用"><span>{post.media.some(row => row.type === 'VIDEO') ? '视频' : post.hasLivePhoto ? 'LIVE' : caption}</span></span>} />
                ) : art ? (
                  <ArtisticTextPostCover postId={post.id} title={post.title} publishedAt={post.publishedAt} />
                ) : (
                  <span className="profile-v2-cell-text" style={{ aspectRatio: COVER_RATIO }}>
                    <span>{post.title || post.content.slice(0, 60) || '无标题作品'}</span>
                  </span>
                )}
                {art ? <span className="profile-v2-cell-art-meta">
                  <span className="profile-v2-cell-badges">
                    {post.isProfilePinned ? <i className="is-pin">置顶</i> : null}
                  </span>
                  <span className="profile-v2-cell-info-stats">
                    <span className="profile-v2-cell-info-stat" aria-label={`点赞 ${post.likeCount ?? 0}`}>♡ {post.likeCount ?? 0}</span>
                    <span className="profile-v2-cell-info-stat" aria-label={`评论 ${post.replyCount ?? 0}`}>▤ {post.replyCount ?? 0}</span>
                  </span>
                </span> : <>
                {post.isProfilePinned ? <i className="profile-v2-cell-pin" title="置顶">置顶</i> : null}
                <span className="profile-v2-cell-badges">
                  {post.hasLivePhoto ? <i className="is-live">LIVE</i> : null}
                  {post.media.some(row => row.type === 'VIDEO') ? <i aria-label="视频">▶</i> : null}
                  {multi ? <i className="is-multi" aria-label={`${post.mediaCount} 张图片`}>⧉</i> : null}
                </span>
                {caption ? (
                  <span className="profile-v2-cell-info" aria-hidden="true">
                    <span className="profile-v2-cell-info-title">{caption}</span>
                    <span className="profile-v2-cell-info-stats">
                      <span className="profile-v2-cell-info-stat">
                        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 13.6 2.4 8.2a3.2 3.2 0 0 1 4.5-4.5l1.1 1.1 1.1-1.1a3.2 3.2 0 1 1 4.5 4.5L8 13.6Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg>
                        <span>{post.likeCount ?? 0}</span>
                      </span>
                      <span className="profile-v2-cell-info-stat">
                        <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M2.5 3.2h11v7.4H7.8l-3.1 2.4v-2.4H2.5z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" /></svg>
                        <span>{post.replyCount ?? 0}</span>
                      </span>
                    </span>
                  </span>
                ) : null}
                </>}
          </>
          return (
            <div key={post.id} className="profile-v2-cell-wrap">
              {batchMode && isSelf ? (
                <label className={cardClassName} data-no-swipe>
                  {cardBody}
                  <span className="profile-v2-cell-select">
                    <input type="checkbox" checked={selectedIds.includes(post.id)}
                      disabled={deleting || (selectedIds.length >= 100 && !selectedIds.includes(post.id))}
                      onChange={() => toggleSelected(post.id)} aria-label={`选择作品 ${post.title || post.id}`} />
                  </span>
                </label>
              ) : (
                <Link href={postDetailHref(post.id, profilePostReturnTo())} className={cardClassName} onClick={rememberPosition} aria-label={post.title || '文字作品'}>{cardBody}</Link>
              )}
              {isSelf && post.isPrivate && !batchMode ? (
                <ProfilePostVisibilityControl postId={post.id} pinned={post.isProfilePinned} artwork={Boolean(art)}
                  onApplied={(visibility, moderation) => {
                    visibilityEdits.current.set(post.id, { epoch: ++visibilityEpoch.current, visibility })
                    const patch = { visibility, isPrivate: visibility === 'PRIVATE' }
                    setState(previous => ({
                      ...previous, items: previous.items.map(item => item.id === post.id ? { ...item, ...patch } : item),
                    }))
                    try { updatePostInProfileWorksCaches(post.id, patch) } catch { /* Storage can be disabled. */ }
                    notifyForumDiscoveryFeedChanged({ postId: post.id, allBoards: true })
                    setVisibilityStatus(moderation === 'PENDING' ? '已提交公开审核。' : '已恢复公开可见。')
                  }} />
              ) : null}

            </div>
          )
        })}
      </div>

      {/* 追加失败时的局部重试；成功加载中给出行内反馈。 */}
      {state.failed && state.items.length ? (
        <div className="profile-v2-more">
          <span>加载失败</span>
          <button type="button" onClick={() => { setHasMore(true); setPage((value) => value + 1) }}>重试</button>
        </div>
      ) : null}
      {loadingMore && state.items.length ? <p className="profile-v2-hint" aria-live="polite">正在加载更多…</p> : null}
      {!hasMore && state.items.length ? <p className="profile-v2-hint">已经到底啦</p> : null}
      {!isSelf && !state.loading && !state.failed && !hasMore && state.profilePostWindow && PROFILE_POST_RANGE_NOTICE[state.profilePostWindow] ? (
        <p className="profile-v2-hint">{PROFILE_POST_RANGE_NOTICE[state.profilePostWindow]}</p>
      ) : null}
      <div ref={sentinelRef} aria-hidden="true" />
      {isSelf && groups.length ? <p className="profile-v2-hint">归入合集的帖子只在对应合集内展示；删除合集不会删除原帖子。</p> : null}
    </div>
  )
}

/**
 * 「贝多芬与我」只展示用户在本模块发布并通过审核的 Studio 作品。
 * 数据源 /api/users/[uid]/studio-works 与「我的现场」观演记录完全隔离；
 * 没有作品时显示正确空状态，绝不回退到现场数据。
 */
function StudioWorks({ uid }: { uid: string }) {
  const [state, setState] = useState<{ loading: boolean; failed: boolean; items: StudioWork[]; page: number; totalPages: number }>({
    loading: true, failed: false, items: [], page: 1, totalPages: 1,
  })
  const [reloadKey, setReloadKey] = useState(0)
  const requestId = useRef(0)

  const load = useCallback((targetPage: number, append: boolean) => {
    const current = ++requestId.current
    setState((previous) => ({ ...previous, loading: append ? previous.loading : true, failed: false }))
    fetch(`/api/users/${uid}/studio-works?page=${targetPage}`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error('load failed')
        return await response.json() as { items?: StudioWork[]; pagination?: { page: number; totalPages: number } }
      })
      .then((data) => {
        if (current !== requestId.current) return
        const fresh = data.items || []
        setState((previous) => ({
          loading: false,
          failed: false,
          items: append
            ? [...previous.items, ...fresh.filter((item) => !previous.items.some((existing) => existing.id === item.id))]
            : fresh,
          page: data.pagination?.page || targetPage,
          totalPages: data.pagination?.totalPages || 1,
        }))
      })
      .catch(() => { if (current === requestId.current) setState((previous) => ({ ...previous, loading: false, failed: true })) })
  }, [uid])

  useEffect(() => { load(1, false) }, [load, reloadKey])

  if (state.loading && !state.items.length) return <p className="profile-v2-placeholder">正在加载作品…</p>
  if (state.failed && !state.items.length) {
    return (
      <div className="profile-v2-more">
        <span>作品暂不可见</span>
        <button type="button" onClick={() => setReloadKey((value) => value + 1)}>重试</button>
      </div>
    )
  }
  if (!state.items.length) return <p className="profile-v2-placeholder">还没有发布贝多芬与我作品</p>
  return (
    <div className="profile-v2-works">
      <div className="profile-v2-grid is-studio">
        {state.items.map((row) => (
          <Link key={row.id} href={`/studio/project/${row.id}`} className="profile-v2-cell" aria-label={row.title || '贝多芬与我作品'}>
            {row.coverUrl
              ? <img src={row.coverUrl} alt="" className="profile-v2-cell-image" loading="lazy" style={{ aspectRatio: COVER_RATIO }} />
              : <span className="profile-v2-cell-text" style={{ aspectRatio: COVER_RATIO }}><span>{row.title}</span></span>}
            <span className="profile-v2-cell-caption">{row.title}</span>
          </Link>
        ))}
      </div>
      {state.page < state.totalPages ? (
        <div className="profile-v2-more">
          <button type="button" onClick={() => load(state.page + 1, true)}>加载更多</button>
        </div>
      ) : <p className="profile-v2-hint">已经到底啦</p>}
    </div>
  )
}
